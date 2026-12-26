import { afterEach, describe, expect, test, vi } from 'vitest';

import { Session, SessionUnavailableError } from '../../src/app/account/session.js';
import { SerialQueue } from '../../src/app/storage/serial-queue.js';

function setup(): ReturnType<typeof vi.fn<typeof fetch>> {
  const worker = vi.fn<typeof fetch>();
  const turns = new SerialQueue();
  vi.stubGlobal('fetch', worker);
  vi.stubGlobal('navigator', { locks: { request: (_name: string, work: () => Promise<unknown>) => turns.run(work) } });
  return worker;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('refreshes once for calls made together, then reuses the token until it nears expiry', async () => {
  const worker = setup();
  const session = new Session();
  worker.mockImplementation(() => Promise.resolve(Response.json({ accessToken: 'ghu_one', expiresIn: 8 * 3600 })));

  const tokens = await Promise.all([session.accessToken(), session.accessToken()]);

  expect(tokens).toEqual(['ghu_one', 'ghu_one']);
  expect(worker).toHaveBeenCalledTimes(1);
  expect(await session.accessToken()).toBe('ghu_one');
  expect(worker).toHaveBeenCalledTimes(1);
});

test('asks the Worker once for calls made together while it is out of reach, and again for a later one', async () => {
  const worker = setup();
  const session = new Session();
  worker.mockRejectedValueOnce(new TypeError('network'));
  const calls = await Promise.allSettled([session.accessToken(), session.accessToken(), session.accessToken()]);
  expect(calls.map((call) => call.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(worker).toHaveBeenCalledTimes(1);

  worker.mockResolvedValueOnce(Response.json({ accessToken: 'ghu_one', expiresIn: 3600 }));
  expect(await session.accessToken()).toBe('ghu_one');
});

test('replaces a refused token once for the calls GitHub refused together', async () => {
  const worker = setup();
  const session = new Session();
  let issued = 0;
  worker.mockImplementation((input, init) => {
    if (input === '/api/auth/token') {
      issued += 1;
      return Promise.resolve(Response.json({ accessToken: `ghu_${issued}`, expiresIn: 3600 }));
    }
    const accepted = new Headers(init?.headers).get('Authorization') === 'Bearer ghu_2';
    return Promise.resolve(new Response(null, { status: accepted ? 200 : 401 }));
  });
  const responses = await Promise.all(['/a', '/b', '/c'].map((path) => session.fetchGitHub(path)));
  expect(responses.map((response) => response?.status)).toEqual([200, 200, 200]);
  expect(issued).toBe(2);
});

test('refreshes a token within five minutes of expiry', async () => {
  const worker = setup();
  const session = new Session();
  worker
    .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_old', expiresIn: 4 * 60 }))
    .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_new', expiresIn: 8 * 3600 }));

  expect(await session.accessToken()).toBe('ghu_old');
  expect(await session.accessToken()).toBe('ghu_new');
});

test('reads as signed out when the Worker answers 401, and throws when it is unavailable', async () => {
  const worker = setup();
  const session = new Session();
  worker.mockResolvedValueOnce(Response.json({ error: 'signed_out' }, { status: 401 }));
  expect(await session.accessToken()).toBeUndefined();

  worker.mockResolvedValueOnce(Response.json({ error: 'unavailable', gitHubAnswer: 'status 503' }, { status: 502 }));
  await expect(session.accessToken()).rejects.toMatchObject({
    reason: { kind: 'github-sign-in-renewal-unavailable', gitHubAnswer: 'status 503' },
  });

  worker.mockResolvedValueOnce(Response.json({ error: 'forbidden' }, { status: 403 }));
  await expect(session.accessToken()).rejects.toMatchObject({
    reason: { kind: 'sign-in-service-failed', status: 403 },
  });
});

test('asks once more a moment after GitHub refuses the refresh token, then reads as signed out', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const worker = setup();
  worker.mockImplementation(() =>
    Promise.resolve(Response.json({ error: 'signed_out', gitHubAnswer: 'bad_refresh_token' }, { status: 401 })),
  );

  const token = new Session().accessToken();
  await vi.advanceTimersByTimeAsync(999);
  expect(worker).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);

  expect(await token).toBeUndefined();
  expect(worker).toHaveBeenCalledTimes(2);
});

test.each([
  ['the Worker is out of reach', () => Promise.reject(new TypeError('network'))],
  ['the Worker is too slow', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
  ['the answer has no token', () => Promise.resolve(Response.json({ accessToken: '' }))],
  ['the answer is not JSON', () => Promise.resolve(new Response('<html>'))],
])('throws SessionUnavailableError when %s', async (_name, answer) => {
  const worker = setup();
  worker.mockImplementation(answer);

  await expect(new Session().accessToken()).rejects.toBeInstanceOf(SessionUnavailableError);
});

describe('fetchGitHub', () => {
  const user = (): Response => Response.json({ login: 'octocat' });
  const refused = (): Response => new Response(null, { status: 401 });

  test('calls GitHub with the token, and answers undefined when signed out', async () => {
    const worker = setup();
    const session = new Session();
    worker.mockResolvedValueOnce(Response.json({ accessToken: 'ghu_one', expiresIn: 3600 }));
    worker.mockResolvedValueOnce(user());

    const response = await session.fetchGitHub('/user');

    expect(response?.status).toBe(200);
    const [url, init] = worker.mock.calls[1] ?? [];
    expect(url).toBe('https://api.github.com/user');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ghu_one');

    worker.mockReset();
    worker.mockResolvedValueOnce(Response.json({ error: 'signed_out' }, { status: 401 }));
    expect(await new Session().fetchGitHub('/user')).toBeUndefined();
  });

  test('asks the Worker to replace a token GitHub refuses, then tries once more', async () => {
    const worker = setup();
    const session = new Session();
    worker
      .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_one', expiresIn: 3600 }))
      .mockResolvedValueOnce(refused())
      .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_two', expiresIn: 3600 }))
      .mockResolvedValueOnce(user());

    const response = await session.fetchGitHub('/user');

    expect(response?.status).toBe(200);
    const replacing = worker.mock.calls[2]?.[1];
    expect(replacing?.body).toBe(JSON.stringify({ replace: 'ghu_one' }));
    expect(new Headers(worker.mock.calls[3]?.[1]?.headers).get('Authorization')).toBe('Bearer ghu_two');
  });

  test('returns a second refusal as GitHub answered it', async () => {
    const worker = setup();
    worker
      .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_one', expiresIn: 3600 }))
      .mockResolvedValueOnce(refused())
      .mockResolvedValueOnce(Response.json({ accessToken: 'ghu_two', expiresIn: 3600 }))
      .mockResolvedValueOnce(refused());

    const response = await new Session().fetchGitHub('/user');

    expect(response?.status).toBe(401);
    expect(worker).toHaveBeenCalledTimes(4);
  });
});

test('signs out under the lock a refresh holds, and forgets the token', async () => {
  const worker = setup();
  const session = new Session();
  const refresh = Promise.withResolvers<Response>();
  worker.mockReturnValueOnce(refresh.promise);
  worker.mockResolvedValueOnce(new Response(null, { status: 204 }));
  worker.mockResolvedValueOnce(Response.json({ error: 'signed_out' }, { status: 401 }));

  const refreshing = session.accessToken();
  const signingOut = session.signOut();
  await vi.waitFor(() => expect(worker).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  expect(worker).toHaveBeenCalledTimes(1);
  refresh.resolve(Response.json({ accessToken: 'ghu_one', expiresIn: 8 * 3600 }));
  await Promise.all([refreshing, signingOut]);

  expect(worker.mock.calls.map(([url]) => url)).toEqual(['/api/auth/token', '/api/auth/sign-out']);
  expect(await session.accessToken()).toBeUndefined();
});
