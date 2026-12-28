import { readFileSync } from 'node:fs';
import { chmod } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, onTestFinished, test } from 'vitest';

import { temporaryFolder } from '../../../core/tests/support/temporary-folder.js';
import { AuthError, type FlowEnvironment, type StoredToken } from '../../src/auth/device-flow.js';
import {
  NotSignedInError,
  repottedGitHubApp,
  resolveToken,
  startSignIn,
  type TokenSources,
  type TokenStore,
  tokenOrSignIn,
} from '../../src/auth/sign-in.js';

const hour = 60 * 60 * 1000;

class BrokenKeychain implements TokenStore {
  read(): Promise<StoredToken | undefined> {
    return Promise.reject(new Error('no Secret Service'));
  }

  write(): Promise<void> {
    return Promise.reject(new Error('no Secret Service'));
  }

  clear(): Promise<boolean> {
    return Promise.reject(new Error('no Secret Service'));
  }
}

class MemoryStore implements TokenStore {
  token: StoredToken | undefined;

  constructor(token?: StoredToken) {
    this.token = token;
  }

  read(): Promise<StoredToken | undefined> {
    return Promise.resolve(this.token);
  }

  write(token: StoredToken): Promise<void> {
    this.token = token;
    return Promise.resolve();
  }

  clear(): Promise<boolean> {
    const had = this.token !== undefined;
    this.token = undefined;
    return Promise.resolve(had);
  }
}

class FakeGitHubLogin implements FlowEnvironment {
  clock = 1_000_000;
  readonly sleeps: number[] = [];
  readonly requests: { url: string; fields: Record<string, string> }[] = [];
  readonly tokenAnswers: unknown[];

  constructor(tokenAnswers: unknown[]) {
    this.tokenAnswers = tokenAnswers;
  }

  readonly now = (): number => this.clock;

  readonly sleep = (milliseconds: number): Promise<void> => {
    this.sleeps.push(milliseconds);
    this.clock += milliseconds;
    return Promise.resolve();
  };

  readonly fetch = (url: string, init: RequestInit): Promise<Response> => {
    const fields = Object.fromEntries(new URLSearchParams(typeof init.body === 'string' ? init.body : ''));
    this.requests.push({ url, fields });
    const body =
      url === 'https://github.com/login/device/code'
        ? {
            device_code: 'device-1',
            user_code: 'ABCD-1234',
            verification_uri: 'https://github.com/login/device',
            interval: 5,
            expires_in: 900,
          }
        : (this.tokenAnswers.shift() ?? { error: 'authorization_pending' });
    return Promise.resolve(Response.json(body));
  };
}

function answering(login: FakeGitHubLogin, fetch: FlowEnvironment['fetch']): FlowEnvironment {
  return { now: login.now, sleep: login.sleep, fetch };
}

function answerReadsFrom(store: MemoryStore, nth: number, answer: TokenStore['read']): void {
  const read = store.read.bind(store);
  let reads = 0;
  store.read = () => {
    reads += 1;
    return reads < nth ? read() : answer();
  };
}

const issued = {
  access_token: 'ghu_new',
  expires_in: 28_800,
  refresh_token: 'ghr_new',
  refresh_token_expires_in: 15_897_600,
};

function sources(store: TokenStore, environment: FlowEnvironment, extra: Partial<TokenSources> = {}): TokenSources {
  return {
    env: { REPOTTED_GITHUB_CLIENT_ID: 'Iv1.test' },
    store,
    environment,
    readGitHubCliToken: () => Promise.reject(new Error('gh is not installed')),
    ...extra,
  };
}

describe('resolveToken', () => {
  test('takes GITHUB_TOKEN over the signed-in token, so CI can override', async () => {
    const login = new FakeGitHubLogin([]);
    const store = new MemoryStore({ access_token: 'ghu_stored' });

    expect(await resolveToken(sources(store, login, { env: { GITHUB_TOKEN: 'ghp_env' } }))).toBe('ghp_env');
    expect(await resolveToken(sources(store, login))).toBe('ghu_stored');
  });

  test.each(['ghp_one\nghp_two', 'ghp_one two', 'ghp_oné'])(
    'refuses a token no request can hold, and names only where it is: %j',
    async (token) => {
      const login = new FakeGitHubLogin([]);
      const refused = 'holds a space, a line break or another character that no token has. Set it again.';
      const from = (extra: Partial<TokenSources>): Promise<string> =>
        resolveToken(sources(new MemoryStore(), login, extra));

      await expect(from({ env: { GITHUB_TOKEN: token } })).rejects.toThrow(new AuthError(`GITHUB_TOKEN ${refused}`));
      await expect(from({ env: { GH_TOKEN: token } })).rejects.toThrow(new AuthError(`GH_TOKEN ${refused}`));
      await expect(from({ readGitHubCliToken: () => Promise.resolve(token) })).rejects.toThrow(
        new AuthError(`The answer of gh auth token ${refused}`),
      );
      expect(await from({ env: { GITHUB_TOKEN: ' ghp_env\n' } })).toBe('ghp_env');
    },
  );

  test('refreshes a token that is about to expire and stores the new one', async () => {
    const login = new FakeGitHubLogin([issued]);
    const store = new MemoryStore({
      access_token: 'ghu_old',
      expires_at: login.clock + 60_000,
      refresh_token: 'ghr_old',
      refresh_expires_at: login.clock + hour,
    });

    expect(await resolveToken(sources(store, login))).toBe('ghu_new');
    expect(login.requests[0]?.fields).toEqual({
      client_id: 'Iv1.test',
      grant_type: 'refresh_token',
      refresh_token: 'ghr_old',
    });
    expect(store.token).toEqual({
      access_token: 'ghu_new',
      expires_at: login.clock + 28_800_000,
      refresh_token: 'ghr_new',
      refresh_expires_at: login.clock + 15_897_600_000,
    });
  });

  test('takes the token another run stored when its own refresh is refused', async () => {
    const login = new FakeGitHubLogin([{ error: 'bad_refresh_token' }]);
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    // The second read sees what a concurrent run wrote after refreshing first.
    answerReadsFrom(store, 2, () => Promise.resolve({ access_token: 'ghu_other' }));

    expect(await resolveToken(sources(store, login))).toBe('ghu_other');
    expect(login.sleeps).toEqual([]);
  });

  test('waits a moment for a concurrent run that refreshed first to store its token', async () => {
    const login = new FakeGitHubLogin([{ error: 'bad_refresh_token' }]);
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    // The other run stores its token only after this one's first look.
    answerReadsFrom(store, 3, () => Promise.resolve({ access_token: 'ghu_other' }));

    expect(await resolveToken(sources(store, login))).toBe('ghu_other');
    expect(login.sleeps).toEqual([1000]);
  });

  test('counts a refresh token as spent when the keychain refuses the token it bought', async () => {
    const login = new FakeGitHubLogin([issued]);
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    store.write = () => Promise.reject(new Error('the keychain is locked'));

    const resolving = resolveToken(sources(store, login));
    await expect(resolving).rejects.toBeInstanceOf(NotSignedInError);
    await expect(resolving).rejects.toMatchObject({ lost: true });
    // Nothing else could have stored a token, so there is nothing to wait for.
    expect(login.sleeps).toEqual([]);
  });

  test('counts a refused refresh as lost, also when GitHub answers with an error status', async () => {
    const login = new FakeGitHubLogin([]);
    const refusing = answering(login, () =>
      Promise.resolve(Response.json({ error: 'bad_refresh_token' }, { status: 400 })),
    );
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    // The keychain opens for the sign-in, then not again.
    answerReadsFrom(store, 2, () => Promise.reject(new Error('unlock dismissed')));

    const resolving = resolveToken(sources(store, refusing));
    await expect(resolving).rejects.toBeInstanceOf(NotSignedInError);
    await expect(resolving).rejects.toMatchObject({ lost: true });
    await expect(resolving).rejects.toThrow('could not be refreshed: GitHub sign-in failed: bad_refresh_token');
  });

  test('says the sign-in expired, after the GitHub CLI has no token either', async () => {
    const login = new FakeGitHubLogin([]);
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0 });

    const resolving = resolveToken(sources(store, login));
    await expect(resolving).rejects.toBeInstanceOf(NotSignedInError);
    await expect(resolving).rejects.toThrow(
      'The Repotted sign-in expired. Not signed in to GitHub. Run repotted login',
    );
    await expect(resolving).rejects.toMatchObject({
      signInProblems: [expect.stringContaining('The Repotted sign-in expired.')],
      lost: true,
    });
    expect(await resolveToken(sources(store, login, { readGitHubCliToken: () => Promise.resolve('gho_cli') }))).toBe(
      'gho_cli',
    );
  });

  test.skipIf(process.platform === 'win32')('reads the token of the GitHub CLI on PATH', async () => {
    const { directory, write } = await temporaryFolder(onTestFinished);
    const { readGitHubCliToken: _none, ...signedOut } = sources(new MemoryStore(), new FakeGitHubLogin([]));
    const withPath = (folder: string): TokenSources => ({ ...signedOut, env: { ...signedOut.env, PATH: folder } });
    await chmod(
      await write('bin/gh', '#!/bin/sh\n[ "$*" = "auth token --hostname github.com" ] && echo ghu_from_gh\n'),
      0o755,
    );

    expect(await resolveToken(withPath(path.join(directory, 'bin')))).toBe('ghu_from_gh');
    await expect(resolveToken(withPath(directory))).rejects.toBeInstanceOf(NotSignedInError);
  });

  test('counts the sign-in lost only when GitHub refuses it', async () => {
    const expiring = (): MemoryStore =>
      new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    const lost = { name: 'NotSignedInError', lost: true };
    const mayWorkLater = { name: 'NotSignedInError', lost: false };
    const login = new FakeGitHubLogin([]);

    await expect(
      resolveToken(sources(expiring(), new FakeGitHubLogin([{ error: 'bad_refresh_token' }]))),
    ).rejects.toMatchObject(lost);
    const offline = answering(login, () => Promise.reject(new TypeError('fetch failed')));
    await expect(resolveToken(sources(expiring(), offline))).rejects.toMatchObject(mayWorkLater);
    const failing = answering(login, () => Promise.resolve(new Response('', { status: 502 })));
    await expect(resolveToken(sources(expiring(), failing))).rejects.toMatchObject(mayWorkLater);
    await expect(resolveToken(sources(new BrokenKeychain(), login))).rejects.toMatchObject(mayWorkLater);
    await expect(resolveToken(sources(new MemoryStore(), login))).rejects.toMatchObject(lost);
  });
});

describe('device flow', () => {
  test('polls at the pace GitHub asks for and stores the token', async () => {
    const login = new FakeGitHubLogin([{ error: 'authorization_pending' }, { error: 'slow_down' }, issued]);
    const store = new MemoryStore();

    const signIn = await startSignIn(sources(store, login));
    expect(signIn.code.userCode).toBe('ABCD-1234');
    await signIn.finished;

    expect(login.sleeps).toEqual([5000, 5000, 10_000]);
    expect(login.requests.at(-1)?.fields).toEqual({
      client_id: 'Iv1.test',
      device_code: 'device-1',
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    expect(store.token?.access_token).toBe('ghu_new');
  });

  test('stops when the code expires before the user enters it', async () => {
    const login = new FakeGitHubLogin([]);
    const store = new MemoryStore();

    const signIn = await startSignIn(sources(store, login));
    await expect(signIn.finished).rejects.toThrow('The sign-in code expired');
    expect(store.token).toBeUndefined();
  });

  test('goes on waiting, more slowly, when GitHub drops a poll or answers it with a server error', async () => {
    const login = new FakeGitHubLogin([{ error: 'authorization_pending' }, issued]);
    const failures = [
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.resolve(new Response('Bad gateway', { status: 502 })),
    ];
    const flaky = answering(login, (url, init) =>
      login.requests.length === 2 && failures.length > 0
        ? (failures.shift()?.() ?? login.fetch(url, init))
        : login.fetch(url, init),
    );
    const store = new MemoryStore();

    await (
      await startSignIn(sources(store, flaky))
    ).finished;

    expect(login.sleeps).toEqual([5000, 5000, 10_000, 15_000]);
    expect(store.token?.access_token).toBe('ghu_new');
  });

  test('says that GitHub could not be reached when the code expires while it cannot', async () => {
    const login = new FakeGitHubLogin([]);
    const offline = answering(login, (url, init) =>
      url.endsWith('/device/code') ? login.fetch(url, init) : Promise.reject(new TypeError('fetch failed')),
    );

    const signIn = await startSignIn(sources(new MemoryStore(), offline));

    await expect(signIn.finished).rejects.toThrow(
      'The sign-in code expired while GitHub could not be reached: fetch failed. Sign in again.',
    );
  });

  test("passes on GitHub's reason when it refuses the request", async () => {
    const login = new FakeGitHubLogin([]);
    const refusing = answering(login, () =>
      Promise.resolve(
        Response.json(
          { error: 'device_flow_disabled', error_description: 'Device Flow must be explicitly enabled' },
          { status: 400 },
        ),
      ),
    );

    await expect(startSignIn(sources(new MemoryStore(), refusing))).rejects.toThrow(
      'GitHub sign-in failed: Device Flow must be explicitly enabled',
    );
  });

  test('asks for no code when the keychain could not keep the token', async () => {
    const login = new FakeGitHubLogin([]);
    const token = tokenOrSignIn(sources(new BrokenKeychain(), login));

    const first = await token().catch(String);
    expect(first).toContain('The OS keychain is not available');
    expect(await token().catch(String)).toBe(first);
    expect(login.requests).toEqual([]);
  });

  test('asks the MCP server to call again, not for a code, when a refresh fails that may work later', async () => {
    const login = new FakeGitHubLogin([issued]);
    const failures = [new Response('Bad gateway', { status: 502 })];
    const flaky = answering(login, (url, init) => {
      const failure = failures.shift();
      return failure === undefined ? login.fetch(url, init) : Promise.resolve(failure);
    });
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    const token = tokenOrSignIn(sources(store, flaky));

    await expect(token()).rejects.toThrow(
      /^The Repotted sign-in could not be refreshed: GitHub sign-in failed: HTTP 502\. Call this tool again\./u,
    );
    expect(await token()).toBe('ghu_new');
    expect(login.requests.filter((request) => request.url.endsWith('/device/code'))).toEqual([]);
  });

  test('asks the MCP server to call again when the keychain opens only on a second look', async () => {
    const login = new FakeGitHubLogin([]);
    const store = new MemoryStore({ access_token: 'ghu_stored' });
    const read = store.read.bind(store);
    const refusals = [new Error('unlock dismissed')];
    store.read = () => {
      const refusal = refusals.shift();
      return refusal === undefined ? read() : Promise.reject(refusal);
    };
    const token = tokenOrSignIn(sources(store, login));

    await expect(token()).rejects.toThrow('Could not read the OS keychain: unlock dismissed. Call this tool again.');
    expect(await token()).toBe('ghu_stored');
    expect(login.requests).toEqual([]);
  });

  test('tells the MCP server why the last sign-in is gone, with a code for a new one', async () => {
    const login = new FakeGitHubLogin([]);
    const environment: FlowEnvironment = {
      ...answering(login, login.fetch),
      sleep: () => Promise.withResolvers<undefined>().promise,
    };
    const token = tokenOrSignIn(sources(new MemoryStore({ access_token: 'ghu_old', expires_at: 0 }), environment));

    await expect(token()).rejects.toThrow(
      /^The Repotted sign-in expired\. Not signed in to GitHub\. Ask the user to open/u,
    );
  });

  test('gives the MCP server the code on first use and the token once the user enters it', async () => {
    const login = new FakeGitHubLogin([issued]);
    const store = new MemoryStore();
    const entered = Promise.withResolvers<undefined>();
    // The poll waits until the user has entered the code.
    const environment: FlowEnvironment = { fetch: login.fetch, now: login.now, sleep: () => entered.promise };
    const token = tokenOrSignIn(sources(store, environment));

    const first = await token().catch(String);
    expect(first).toContain('Ask the user to open https://github.com/login/device and enter the code ABCD-1234');
    expect(await token().catch(String)).toBe(first);
    expect(login.requests.filter((request) => request.url.endsWith('/device/code'))).toHaveLength(1);

    entered.resolve(undefined);
    await sleep(0);
    expect(await token()).toBe('ghu_new');
  });

  test('tells the MCP server why a sign-in failed, with a new code', async () => {
    const login = new FakeGitHubLogin([{ error: 'access_denied', error_description: 'The user denied the request' }]);
    const answered = Promise.withResolvers<undefined>();
    // Polls wait until the user has answered, and then move the clock, so the
    // second sign-in's code runs out instead of polling forever.
    const environment: FlowEnvironment = {
      fetch: login.fetch,
      now: login.now,
      sleep: async (milliseconds) => {
        await answered.promise;
        await login.sleep(milliseconds);
      },
    };
    const token = tokenOrSignIn(sources(new MemoryStore(), environment));

    await expect(token()).rejects.toThrow();
    answered.resolve(undefined);
    await sleep(0);

    await expect(token()).rejects.toThrow(
      'GitHub sign-in failed: The user denied the request. Not signed in to GitHub. Ask the user',
    );
    expect(login.requests.filter((request) => request.url.endsWith('/device/code'))).toHaveLength(2);
  });

  test('refreshes once when the MCP server makes two calls at the same time', async () => {
    const login = new FakeGitHubLogin([issued, { error: 'bad_refresh_token' }]);
    const store = new MemoryStore({ access_token: 'ghu_old', expires_at: 0, refresh_token: 'ghr_old' });
    const write = store.write.bind(store);
    // A slow keychain, so the second call would read before the first writes.
    store.write = async (stored) => {
      await sleep(5);
      await write(stored);
    };
    const token = tokenOrSignIn(sources(store, login));

    expect(await Promise.all([token(), token()])).toEqual(['ghu_new', 'ghu_new']);
    expect(login.requests).toHaveLength(1);
  });

  test('stops asking for codes once the keychain has lost a sign-in', async () => {
    const login = new FakeGitHubLogin([issued]);
    const store = new MemoryStore();
    store.write = () => Promise.reject(new Error('the keychain is locked'));
    const entered = Promise.withResolvers<undefined>();
    // Polls move the clock, so a second sign-in runs out rather than polling forever.
    const environment: FlowEnvironment = {
      fetch: login.fetch,
      now: login.now,
      sleep: async (milliseconds) => {
        await entered.promise;
        await login.sleep(milliseconds);
      },
    };
    const token = tokenOrSignIn(sources(store, environment));

    await expect(token()).rejects.toThrow();
    entered.resolve(undefined);
    await sleep(0);

    await expect(token()).rejects.toThrow('Signed in, but the OS keychain could not store the token');
    await expect(token()).rejects.toThrow('Signed in, but the OS keychain could not store the token');
    expect(login.requests.filter((request) => request.url.endsWith('/device/code'))).toHaveLength(1);
  });

  test('gives the MCP server the refreshed token once the old one expires', async () => {
    const login = new FakeGitHubLogin([issued]);
    const store = new MemoryStore({
      access_token: 'ghu_old',
      expires_at: login.clock + hour,
      refresh_token: 'ghr_old',
      refresh_expires_at: login.clock + 2 * hour,
    });
    const token = tokenOrSignIn(sources(store, login));

    expect(await token()).toBe('ghu_old');
    login.clock += hour;
    expect(await token()).toBe('ghu_new');
  });
});

describe('release', () => {
  // The web app's Worker, and its Previews, sign in with the same App.
  test('gives the web app the same client ID', () => {
    const config = readFileSync(path.join(import.meta.dirname, '../../../web/wrangler.jsonc'), 'utf8');
    const ids = [...config.matchAll(/"REPOTTED_APP_CLIENT_ID": "([^"]*)"/g)].map((match) => match[1]);
    expect(ids).toStrictEqual([repottedGitHubApp.clientId, repottedGitHubApp.clientId]);
  });
});
