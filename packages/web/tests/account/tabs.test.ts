// Two tabs' sessions against the real Worker, sharing one browser's cookies and
// lock, with a stand-in GitHub that, like the real one, revokes the old access
// token whenever its refresh token is used.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod/mini';

import { Account } from '../../src/app/account/account.js';
import { Session } from '../../src/app/account/session.js';
import { SerialQueue } from '../../src/app/storage/serial-queue.js';
import { sessionGitHub } from '../../src/engine/github.js';
import type { requestOverTls } from '../../src/request-over-tls.js';
import worker from '../../src/worker.js';

const tokenRequest = vi.hoisted(() => vi.fn<typeof requestOverTls>());

vi.mock('../../src/request-over-tls.js', () => ({ requestOverTls: tokenRequest }));

const origin = 'https://repotted.dev';
const env = {
  REPOTTED_APP_CLIENT_ID: 'Iv1.client',
  REPOTTED_APP_CLIENT_SECRET: 'client-secret',
};

interface Browser {
  refreshes: () => number;
  revokeAccess: () => void;
  /** GitHub renews the sign-in, and its answer stays on the way until the function this gives is called. */
  holdNextRenewal: () => () => void;
  /** Leaves the open pages, whose requests end with them unless they are kept alive, and opens a new one. */
  reload: () => void;
}

function setup(): Browser {
  const jar = new Map<string, string>([['__Host-repotted-refresh', 'ghr_0']]);
  const gitHub = { generation: 0, refusedOnce: false, revoked: '', renewalOnItsWay: Promise.resolve() };
  let pagesOpened = 1;

  const callWorker = async (path: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);
    const page = pagesOpened;
    headers.set('Origin', origin);
    headers.set('Cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await worker.fetch(new Request(`${origin}${path}`, { ...init, headers }), env, {
      waitUntil: () => undefined,
    });
    if (page !== pagesOpened && init.keepalive !== true) {
      return new Promise(() => undefined);
    }
    for (const set of response.headers.getSetCookie()) {
      const [pair = ''] = set.split(';');
      const [name = '', value = ''] = pair.split('=');
      if (value === '') {
        jar.delete(name);
      } else {
        jar.set(name, value);
      }
    }
    return response;
  };

  const tokenEndpoint = (body: URLSearchParams): Response => {
    if (body.get('refresh_token') !== `ghr_${gitHub.generation}`) {
      return Response.json({ error: 'bad_refresh_token' });
    }
    gitHub.generation += 1;
    return Response.json({
      access_token: `ghu_${gitHub.generation}`,
      expires_in: 28_800,
      refresh_token: `ghr_${gitHub.generation}`,
      refresh_token_expires_in: 15_811_200,
    });
  };

  const api = (headers: Headers): Response => {
    const token = headers.get('Authorization');
    const current = token === `Bearer ghu_${gitHub.generation}` && token !== `Bearer ${gitHub.revoked}`;
    if (!current || gitHub.refusedOnce) {
      gitHub.refusedOnce = false;
      return new Response(null, { status: 401 });
    }
    return Response.json({ login: 'octocat' });
  };

  tokenRequest.mockImplementation(async (_url, init) => {
    if (init.method === 'DELETE') {
      gitHub.revoked = z.object({ access_token: z.string() }).parse(JSON.parse(init.body)).access_token;
      return new Response(null, { status: 204 });
    }
    const answer = tokenEndpoint(new URLSearchParams(init.body));
    const { renewalOnItsWay } = gitHub;
    gitHub.renewalOnItsWay = Promise.resolve();
    await renewalOnItsWay;
    return answer;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init: RequestInit = {}): Promise<Response> =>
      input.startsWith('/') ? callWorker(input, init) : Promise.resolve(api(new Headers(init.headers))),
    ),
  );

  let turns = new SerialQueue();
  vi.stubGlobal('navigator', { locks: { request: (_name: string, work: () => Promise<unknown>) => turns.run(work) } });

  return {
    refreshes: () => gitHub.generation,
    revokeAccess: () => {
      gitHub.refusedOnce = true;
    },
    holdNextRenewal: () => {
      const arrival = Promise.withResolvers<undefined>();
      gitHub.renewalOnItsWay = arrival.promise;
      return () => {
        arrival.resolve(undefined);
      };
    },
    reload: () => {
      pagesOpened += 1;
      turns = new SerialQueue();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  tokenRequest.mockReset();
});

test('a second tab uses the first tab’s access token instead of revoking it', async () => {
  const browser = setup();
  const first = new Session();
  const second = new Session();

  expect((await first.fetchGitHub('/user'))?.status).toBe(200);
  expect((await second.fetchGitHub('/user'))?.status).toBe(200);
  expect((await first.fetchGitHub('/user'))?.status).toBe(200);
  expect(browser.refreshes()).toBe(1);
});

test('tabs near expiry refresh once between them', async () => {
  const browser = setup();
  const first = new Session();
  const second = new Session();
  await first.fetchGitHub('/user');

  vi.setSystemTime(1_000_000 + 28_800_000 - 4 * 60 * 1000);

  expect((await second.fetchGitHub('/user'))?.status).toBe(200);
  expect((await first.fetchGitHub('/user'))?.status).toBe(200);
  expect(browser.refreshes()).toBe(2);
});

test('a tab whose token GitHub refused picks up the token another tab already replaced it with', async () => {
  const browser = setup();
  const first = new Session();
  const second = new Session();
  await first.fetchGitHub('/user');
  await second.fetchGitHub('/user');

  browser.revokeAccess();
  expect((await first.fetchGitHub('/user'))?.status).toBe(200);
  expect(browser.refreshes()).toBe(2);

  // The second tab still holds the revoked token; the Worker hands it the new one.
  expect((await second.fetchGitHub('/user'))?.status).toBe(200);
  expect(browser.refreshes()).toBe(2);
});

test('after sign-out, no tab gets a token', async () => {
  setup();
  const first = new Session();
  const second = new Session();
  await first.fetchGitHub('/user');

  await first.signOut();

  expect(await first.accessToken()).toBeUndefined();
  expect(await second.accessToken()).toBeUndefined();
});

test('a tab that holds an access token is signed out at its next request after a sign-out in another', async () => {
  setup();
  const first = new Session();
  const second = new Session();
  const firstAccount = new Account(first, sessionGitHub(first));
  const secondGitHub = sessionGitHub(second);
  await firstAccount.load();
  await secondGitHub.request('GET', '/user');

  await firstAccount.signOut();
  const requestsBefore = vi.mocked(fetch).mock.calls.length;
  await expect(secondGitHub.request('GET', '/user')).rejects.toMatchObject({ status: 401 });

  // One to GitHub with the revoked token, and one to the Worker, which has no other.
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requestsBefore + 2);
  expect(firstAccount.state.value).toEqual({ status: 'signed-out', message: 'Signed out.' });
});

test('a page reloaded while the sign-in renews is still signed in', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
  const browser = setup();
  const letAnswerArrive = browser.holdNextRenewal();
  new Session().accessToken().catch(() => undefined);
  await vi.waitFor(() => {
    expect(browser.refreshes()).toBe(1);
  });

  browser.reload();
  const afterReload = new Session().fetchGitHub('/user');
  await vi.waitFor(() => {
    expect(tokenRequest).toHaveBeenCalledTimes(2);
  });
  letAnswerArrive();
  await vi.advanceTimersByTimeAsync(1000);

  expect((await afterReload)?.status).toBe(200);
  expect(browser.refreshes()).toBe(1);
});
