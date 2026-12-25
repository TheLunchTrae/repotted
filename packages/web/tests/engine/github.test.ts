import { currentUser, GitHubError } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { Session } from '../../src/app/account/session.js';
import { sessionGitHub } from '../../src/engine/github.js';

const session = (fetchGitHub: Session['fetchGitHub']): Session => Object.assign(new Session(), { fetchGitHub });

test('sends each request through the session by its path and query, with the body', async () => {
  const fetchGitHub = vi.fn<Session['fetchGitHub']>(() => Promise.resolve(Response.json({ id: 7 })));
  const github = sessionGitHub(session(fetchGitHub));

  expect(await github.request('PATCH', '/repos/lunch/app?page=2', { has_wiki: false })).toEqual({ id: 7 });

  const [path, init] = fetchGitHub.mock.calls[0] ?? [];
  expect(path).toBe('/repos/lunch/app?page=2');
  expect(init?.method).toBe('PATCH');
  expect(init?.body).toBe(JSON.stringify({ has_wiki: false }));
  expect(new Headers(init?.headers).get('x-github-api-version')).toBe('2022-11-28');
});

test('a browser that is not signed in gets the 401 a refused token gets', async () => {
  const github = sessionGitHub(session(() => Promise.resolve(undefined)));

  const error: unknown = await currentUser(github).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(GitHubError);
  expect(error).toMatchObject({ status: 401, message: 'Not signed in' });
});
