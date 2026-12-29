import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { requestOverTls } from '../src/request-over-tls.js';
import worker from '../src/worker.js';

const origin = 'https://repotted.dev';
const env = {
  REPOTTED_APP_CLIENT_ID: 'Iv1.client',
  REPOTTED_APP_CLIENT_SECRET: 'client-secret',
};

const refreshKept = '__Host-repotted-refresh=ghr_refresh; Path=/; Max-Age=15811200; Secure; HttpOnly; SameSite=Strict';

const tokens = {
  access_token: 'ghu_access',
  expires_in: 28_800,
  refresh_token: 'ghr_refresh',
  refresh_token_expires_in: 15_811_200,
  token_type: 'bearer',
};

const github = vi.hoisted(() => vi.fn<typeof requestOverTls>());

vi.mock('../src/request-over-tls.js', () => ({ requestOverTls: github }));
const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
const logged = vi.spyOn(console, 'log').mockImplementation(() => undefined);
const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

beforeEach(() => {
  github.mockReset();
  waitUntil.mockReset();
  logged.mockClear();
  warned.mockClear();
});

function call(path: string, init: RequestInit = {}): Promise<Response> {
  return worker.fetch(new Request(`${origin}${path}`, init), env, { waitUntil });
}

function cookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

function bodyThatFailsAfterHeaders(error: unknown): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      controller.error(error);
    },
  });
}

function everythingLogged(): string {
  return JSON.stringify([...logged.mock.calls, ...warned.mock.calls]);
}

function sentGrant(): URLSearchParams {
  expect(github).toHaveBeenCalledTimes(1);
  const [url, init] = github.mock.calls[0] ?? [];
  expect(url).toBe('https://github.com/login/oauth/access_token');
  return new URLSearchParams(init?.body);
}

async function startedSignIn(): Promise<{
  state: string;
  verifier: string;
  cookie: string;
}> {
  const response = await call('/api/auth/sign-in');
  const [cookie = ''] = cookies(response)[0]?.split(';') ?? [];
  const [state = '', verifier = ''] = cookie.split('=')[1]?.split('.') ?? [];
  return { state, verifier, cookie };
}

describe('sign-in', () => {
  test('sends the browser to GitHub with a state and an S256 challenge of the kept verifier', async () => {
    const response = await call('/api/auth/sign-in');

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe(env.REPOTTED_APP_CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(`${origin}/api/auth/callback`);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');

    const [cookie = ''] = cookies(response);
    const kept =
      /^__Host-repotted-sign-in=([\w-]+)\.([\w-]+); Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/u.exec(
        cookie,
      );
    expect(kept).not.toBeNull();
    const [, state = '', verifier = ''] = kept ?? [];
    expect(location.searchParams.get('state')).toBe(state);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...digest))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/u, '');
    expect(location.searchParams.get('code_challenge')).toBe(challenge);
  });

  test('starts each sign-in with its own state and verifier', async () => {
    const first = await startedSignIn();
    const second = await startedSignIn();

    expect(second.state).not.toBe(first.state);
    expect(second.verifier).not.toBe(first.verifier);
  });
});

describe('callback', () => {
  test('trades the code with the verifier and secret, keeps both tokens, and spends the sign-in', async () => {
    const { state, verifier, cookie } = await startedSignIn();
    github.mockImplementation(() => Promise.resolve(Response.json(tokens)));
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });

    const response = await call(`/api/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: cookie } });
    vi.useRealTimers();

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/');
    expect(Object.fromEntries(sentGrant())).toEqual({
      client_id: env.REPOTTED_APP_CLIENT_ID,
      client_secret: env.REPOTTED_APP_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: `${origin}/api/auth/callback`,
      code_verifier: verifier,
    });
    expect(cookies(response)).toEqual([
      '__Host-repotted-sign-in=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax',
      refreshKept,
      '__Host-repotted-access=29800000.ghu_access; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Strict',
    ]);
  });

  test.each([
    ['a state that differs from the started one', 'code=the-code&state=other', true],
    ['no started sign-in', 'code=the-code&state=STATE', false],
    ['no code', 'state=STATE', true],
    ['a code with a space', 'code=the%20code&state=STATE', true],
    ['a code over 4096 characters', `code=${'c'.repeat(4097)}&state=STATE`, true],
  ])('refuses a callback with %s without calling GitHub', async (_name, query, withCookie) => {
    const { state, cookie } = await startedSignIn();
    const response = await call(`/api/auth/callback?${query.replace('STATE', state)}`, {
      headers: withCookie ? { Cookie: cookie } : {},
    });

    expect(response.headers.get('Location')).toBe('/?sign-in=expired');
    expect(github).not.toHaveBeenCalled();
    expect(cookies(response)).toEqual(['__Host-repotted-sign-in=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax']);
  });

  test('reports a sign-in cancelled on GitHub', async () => {
    const response = await call('/api/auth/callback?error=access_denied&state=x');

    expect(response.headers.get('Location')).toBe('/?sign-in=denied');
    expect(github).not.toHaveBeenCalled();
  });

  test('reports any other error from GitHub as a failed sign-in, not an expired one', async () => {
    const { state, cookie } = await startedSignIn();
    const response = await call(`/api/auth/callback?error=redirect_uri_mismatch&state=${state}`, {
      headers: { Cookie: cookie },
    });

    expect(response.headers.get('Location')).toBe('/?sign-in=failed&github-error=redirect_uri_mismatch');
    expect(github).not.toHaveBeenCalled();
  });

  test.each([
    [
      'refuses the code',
      () => Promise.resolve(Response.json({ error: 'bad_verification_code' })),
      '/?sign-in=failed&github-error=bad_verification_code',
    ],
    [
      'issues a token that never expires',
      () => Promise.resolve(Response.json({ access_token: 'ghu_x' })),
      '/?sign-in=failed',
    ],
    [
      'fails on its side',
      () => Promise.resolve(new Response('', { status: 525 })),
      '/?sign-in=failed&github-status=525',
    ],
    ['is out of reach', () => Promise.reject(new TypeError('network')), '/?sign-in=failed'],
  ])('fails the sign-in and keeps no token when GitHub %s', async (_name, answer, location) => {
    const { state, cookie } = await startedSignIn();
    github.mockImplementation(answer);

    const response = await call(`/api/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: cookie } });

    expect(response.headers.get('Location')).toBe(location);
    expect(cookies(response)).toEqual(['__Host-repotted-sign-in=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax']);
  });

  test('sends back only a well-formed error code from GitHub', async () => {
    const response = await call('/api/auth/callback?error=%3Cscript%3E&state=x');

    expect(response.headers.get('Location')).toBe('/?sign-in=failed');
  });
});

describe('logs', () => {
  test('logs what a sign-in, a refresh and a sign-out did, with no token, code, verifier, cookie or secret', async () => {
    const { state, verifier, cookie } = await startedSignIn();
    github.mockImplementation(() => Promise.resolve(Response.json(tokens)));
    await call(`/api/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: cookie } });
    await call('/api/auth/token', {
      method: 'POST',
      headers: { Origin: origin, Cookie: '__Host-repotted-refresh=ghr_refresh' },
    });
    await call('/api/auth/sign-out', { method: 'POST', headers: { Origin: origin } });

    expect(logged.mock.calls.map((loggedArguments): unknown => loggedArguments[0])).toEqual([
      expect.objectContaining({ route: 'sign-in', outcome: 'sent to GitHub' }),
      expect.objectContaining({ route: 'callback', outcome: 'signed in' }),
      expect.objectContaining({ route: 'token', outcome: 'refreshed' }),
      expect.objectContaining({ route: 'sign-out', outcome: 'signed out' }),
    ]);
    const everything = everythingLogged();
    for (const secret of ['ghu_access', 'ghr_refresh', 'the-code', state, verifier, env.REPOTTED_APP_CLIENT_SECRET]) {
      expect(everything).not.toContain(secret);
    }
  });

  test('logs a failed code exchange with what GitHub sent', async () => {
    const { state, cookie } = await startedSignIn();
    github.mockResolvedValue(Response.json({ error: 'incorrect_client_credentials' }));

    await call(`/api/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: cookie } });

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({
        route: 'callback',
        outcome: 'failed',
        gitHubOAuthError: 'incorrect_client_credentials',
        gitHubAnswer: 'status 200, incorrect_client_credentials',
      }),
    );
  });

  test("logs a status Cloudflare sends for its own failed connection as Cloudflare's, not GitHub's", async () => {
    const { state, cookie } = await startedSignIn();
    github.mockResolvedValue(new Response('', { status: 525 }));

    await call(`/api/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: cookie } });

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({
        route: 'callback',
        gitHubStatus: 525,
        gitHubAnswer: "Cloudflare couldn't connect to GitHub, status 525",
      }),
    );
  });

  test('logs only a well-formed error code GitHub sent back with the browser', async () => {
    await call('/api/auth/callback?error=%3Cscript%3Eghr_leak&state=x');

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({
        route: 'callback',
        outcome: 'failed',
        gitHubOAuthError: undefined,
        gitHubAnswer: 'sent back an error',
      }),
    );
    expect(everythingLogged()).not.toContain('ghr_leak');
  });
});

describe('token', () => {
  const now = 1_000_000;
  const hour = 60 * 60 * 1000;
  const fromSite = {
    Origin: origin,
    Cookie: 'other=1; __Host-repotted-refresh=ghr_old',
  };
  const withAccess = (expiresAt: number): Record<string, string> => ({
    Origin: origin,
    Cookie: `__Host-repotted-refresh=ghr_old; __Host-repotted-access=${expiresAt}.ghu_kept`,
  });
  const askFor = (headers: Record<string, string>, body?: string): Promise<Response> =>
    call('/api/auth/token', {
      method: 'POST',
      headers,
      ...(body === undefined ? {} : { body }),
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('refreshes, returns the access token with its time left, and keeps both new tokens', async () => {
    github.mockResolvedValue(Response.json(tokens));

    const response = await askFor(fromSite);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      accessToken: 'ghu_access',
      expiresIn: 28_800,
    });
    expect(Object.fromEntries(sentGrant())).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'ghr_old',
      client_secret: env.REPOTTED_APP_CLIENT_SECRET,
    });
    expect(cookies(response)).toEqual([
      refreshKept,
      `__Host-repotted-access=${now + 28_800_000}.ghu_access; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Strict`,
    ]);
  });

  test('hands out the kept access token while it has over five minutes left, without refreshing', async () => {
    const response = await askFor(withAccess(now + hour));

    expect(await response.json()).toEqual({
      accessToken: 'ghu_kept',
      expiresIn: 3600,
    });
    expect(github).not.toHaveBeenCalled();
    expect(cookies(response)).toEqual([]);
  });

  test('refreshes when the kept access token has five minutes or less left', async () => {
    github.mockResolvedValue(Response.json(tokens));

    const response = await askFor(withAccess(now + 5 * 60 * 1000));

    expect(await response.json()).toEqual({
      accessToken: 'ghu_access',
      expiresIn: 28_800,
    });
    expect(github).toHaveBeenCalledTimes(1);
  });

  test('refreshes when the page names the kept access token as refused', async () => {
    github.mockResolvedValue(Response.json(tokens));

    const response = await askFor(withAccess(now + hour), JSON.stringify({ replace: 'ghu_kept' }));

    expect(await response.json()).toEqual({
      accessToken: 'ghu_access',
      expiresIn: 28_800,
    });
    expect(github).toHaveBeenCalledTimes(1);
  });

  test('hands out the kept access token when the page names an older one, since another tab replaced it', async () => {
    const response = await askFor(withAccess(now + hour), JSON.stringify({ replace: 'ghu_older' }));

    expect(await response.json()).toEqual({
      accessToken: 'ghu_kept',
      expiresIn: 3600,
    });
    expect(github).not.toHaveBeenCalled();
  });

  test.each([
    ['is not JSON', 'replace'],
    ['names no string', '{"replace":1}'],
  ])('refuses a body that %s', async (_name, body) => {
    const response = await askFor(fromSite, body);

    expect(response.status).toBe(400);
    expect(github).not.toHaveBeenCalled();
  });

  test("answers signed out with GitHub's error, and leaves the cookies, when GitHub refuses the refresh token", async () => {
    github.mockResolvedValue(Response.json({ error: 'bad_refresh_token' }));

    const response = await askFor(fromSite);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'signed_out', gitHubAnswer: 'status 200, bad_refresh_token' });
    expect(cookies(response)).toEqual([]);
  });

  test.each([
    ['fails on its side', () => Promise.resolve(new Response('oops', { status: 503 })), 'status 503'],
    [
      'sends a page instead of JSON',
      () =>
        Promise.resolve(
          new Response('<html>Forbidden</html>', {
            status: 403,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
        ),
      'status 403, text/html, not JSON',
    ],
    [
      'answers a rate limit as JSON',
      () => Promise.resolve(Response.json({ message: 'API rate limit exceeded' }, { status: 429 })),
      'status 429, an answer without the expected tokens',
    ],
    ['is too slow', () => Promise.reject(new DOMException('timed out', 'TimeoutError')), 'no answer within 10 seconds'],
    ['gives no answer', () => Promise.reject(new TypeError('network connection lost')), 'no answer'],
    [
      'breaks off its answer',
      () => Promise.resolve(new Response(bodyThatFailsAfterHeaders(new Error('Network connection lost.')))),
      'status 200, the answer broke off',
    ],
    [
      'is too slow to finish its answer',
      () => Promise.resolve(new Response(bodyThatFailsAfterHeaders(new DOMException('timed out', 'TimeoutError')))),
      'status 200, the rest of the answer took over 10 seconds',
    ],
    [
      'sends no content type',
      () => Promise.resolve(new Response(new TextEncoder().encode('nope'), { status: 403 })),
      'status 403, no content type, not JSON',
    ],
    [
      'sends an unusual content type',
      () =>
        Promise.resolve(
          new Response('nope', { status: 403, headers: { 'Content-Type': 'text/html<img src=x>ghr_leak' } }),
        ),
      'status 403, an unusual content type, not JSON',
    ],
  ])(
    'answers unavailable with what GitHub sent, and leaves the cookies, when GitHub %s',
    async (_name, answer, gitHubAnswer) => {
      github.mockImplementation(answer);

      const response = await askFor(fromSite);

      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'unavailable', gitHubAnswer });
      expect(cookies(response)).toEqual([]);
    },
  );

  test('passes on no free text when GitHub refuses with an error description that has a token in it', async () => {
    github.mockResolvedValue(Response.json({ error: 'ghr_leak ghr_leak', error_description: 'ghr_leak' }));

    const response = await askFor(fromSite);

    expect(await response.json()).toEqual({
      error: 'signed_out',
      gitHubAnswer: 'status 200, an answer without the expected tokens',
    });
    expect(everythingLogged()).not.toContain('ghr_leak');
  });

  test('logs a failed refresh with what GitHub sent', async () => {
    github.mockResolvedValue(
      new Response('<html>Forbidden</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }),
    );

    await askFor(fromSite);

    expect(warned).toHaveBeenCalledWith({
      message: 'auth token: refresh failed',
      route: 'token',
      outcome: 'refresh failed',
      gitHubStatus: 403,
      gitHubOAuthError: undefined,
      gitHubAnswer: 'status 403, text/html, not JSON',
    });
  });

  test("logs a refused refresh with GitHub's error code", async () => {
    github.mockResolvedValue(Response.json({ error: 'bad_refresh_token' }));

    await askFor(fromSite);

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'refresh refused', gitHubStatus: 200, gitHubOAuthError: 'bad_refresh_token' }),
    );
  });

  test('names itself to GitHub', async () => {
    github.mockResolvedValue(Response.json(tokens));

    await askFor(fromSite);

    expect(new Headers(github.mock.calls[0]?.[1]?.headers).get('User-Agent')).toBe('repotted');
  });

  test('refuses a body over 8 KB, whether or not the request gives its length', async () => {
    const long = JSON.stringify({ replace: 'x'.repeat(8 * 1024) });
    const chunk = new TextEncoder().encode('x'.repeat(1024));
    let chunksRead = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksRead += 1;
        controller.enqueue(chunk);
      },
    });

    const withLength = await askFor({ ...withAccess(now + hour), 'Content-Length': String(long.length) }, long);
    // Node takes a stream for a body only with `duplex`, which the types here leave out.
    const streamed = { method: 'POST', headers: withAccess(now + hour), body: endless, duplex: 'half' };
    const withoutLength = await call('/api/auth/token', streamed);

    for (const response of [withLength, withoutLength]) {
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: 'too_large' });
    }
    expect(chunksRead).toBeLessThan(20);
    expect(github).not.toHaveBeenCalled();
  });

  test('reads no body when neither cookie holds a token', async () => {
    const response = await askFor({ Origin: origin }, 'not JSON');

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'signed_out' });
  });

  test.each([
    ['a space', 'ghr old'],
    ['a quote', 'ghr"old'],
    ['more than 4096 characters', 'g'.repeat(4097)],
  ])('answers signed out for a refresh token with %s, without asking GitHub', async (_name, refreshToken) => {
    const response = await askFor({ Origin: origin, Cookie: `__Host-repotted-refresh=${refreshToken}` });

    expect(response.status).toBe(401);
    expect(github).not.toHaveBeenCalled();
  });

  test('takes a refresh token in a form that GitHub has not used yet', async () => {
    github.mockResolvedValue(Response.json(tokens));
    const refreshToken = `new-format.${'aB3_~+/'.repeat(100)}==`;

    const response = await askFor({ Origin: origin, Cookie: `__Host-repotted-refresh=${refreshToken}` });

    expect(response.status).toBe(200);
    expect(sentGrant().get('refresh_token')).toBe(refreshToken);
  });

  test('answers signed out without a refresh cookie', async () => {
    const response = await askFor({ Origin: origin });

    expect(response.status).toBe(401);
    expect(github).not.toHaveBeenCalled();
  });

  test.each([
    ['another site', { Origin: 'https://evil.example', Cookie: fromSite.Cookie }],
    ['no origin', { Cookie: fromSite.Cookie }],
  ])('refuses a request from %s', async (_name, headers) => {
    const response = await askFor(headers);

    expect(response.status).toBe(403);
    expect(github).not.toHaveBeenCalled();
  });
});

describe('sign-out', () => {
  const now = 1_000_000;
  const signOut = (access: string): Promise<Response> =>
    call('/api/auth/sign-out', {
      method: 'POST',
      headers: { Origin: origin, Cookie: `__Host-repotted-refresh=ghr_old; __Host-repotted-access=${access}` },
    });
  const signedOut = [
    '__Host-repotted-refresh=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict',
    '__Host-repotted-access=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict',
  ];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("revokes this browser's access token alone at GitHub", async () => {
    github.mockResolvedValue(new Response(null, { status: 204 }));

    const response = await signOut(`${now + 1000}.ghu_kept`);
    await waitUntil.mock.calls[0]?.[0];

    expect(response.status).toBe(204);
    expect(cookies(response)).toEqual(signedOut);
    expect(github).toHaveBeenCalledTimes(1);
    const [url, init] = github.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.github.com/applications/${env.REPOTTED_APP_CLIENT_ID}/token`);
    expect(init).toMatchObject({ method: 'DELETE', body: '{"access_token":"ghu_kept"}' });
    expect(init?.headers['Authorization']).toBe(
      `Basic ${btoa(`${env.REPOTTED_APP_CLIENT_ID}:${env.REPOTTED_APP_CLIENT_SECRET}`)}`,
    );
    expect(logged).toHaveBeenLastCalledWith(
      expect.objectContaining({ route: 'sign-out', outcome: 'revoked the access token' }),
    );
    expect(everythingLogged()).not.toMatch(/ghu_kept|client-secret/u);
  });

  test('answers before GitHub does', async () => {
    github.mockReturnValue(new Promise(() => undefined));

    const response = await signOut(`${now + 1000}.ghu_kept`);

    expect(response.status).toBe(204);
    expect(cookies(response)).toEqual(signedOut);
  });

  test.each([
    ['refuses', () => Promise.resolve(new Response('ghu_kept', { status: 422 })), 422, 'status 422'],
    ['is out of reach', () => Promise.reject(new TypeError('ghu_kept')), undefined, 'no answer'],
  ])('still signs out, and logs why, when GitHub %s', async (_name, answer, gitHubStatus, gitHubAnswer) => {
    github.mockImplementation(answer);

    const response = await signOut(`${now + 1000}.ghu_kept`);
    await waitUntil.mock.calls[0]?.[0];

    expect(response.status).toBe(204);
    expect(cookies(response)).toEqual(signedOut);
    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "couldn't revoke the access token", gitHubStatus, gitHubAnswer }),
    );
    expect(everythingLogged()).not.toContain('ghu_kept');
  });

  test.each([
    ['has expired', `${now}.ghu_kept`],
    ['has a space', `${now + 1000}.ghu kept`],
    ['has no expiry', 'ghu_kept'],
  ])('asks GitHub nothing about an access token that %s', async (_name, access) => {
    expect((await signOut(access)).status).toBe(204);
    expect(github).not.toHaveBeenCalled();
  });

  test('clears both token cookies', async () => {
    const response = await call('/api/auth/sign-out', {
      method: 'POST',
      headers: { Origin: origin },
    });

    expect(response.status).toBe(204);
    expect(cookies(response)).toEqual(signedOut);
    expect(github).not.toHaveBeenCalled();
  });

  test('refuses a request from another site', async () => {
    const response = await call('/api/auth/sign-out', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', Cookie: `__Host-repotted-access=${now + 1000}.ghu_kept` },
    });

    expect(response.status).toBe(403);
    expect(cookies(response)).toEqual([]);
    expect(github).not.toHaveBeenCalled();
  });
});

describe('routing', () => {
  test('answers 404 for an unknown API path and 405 for a wrong method', async () => {
    expect((await call('/api/nothing')).status).toBe(404);
    const wrong = await call('/api/auth/token');
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('Allow')).toBe('POST');
  });
});
