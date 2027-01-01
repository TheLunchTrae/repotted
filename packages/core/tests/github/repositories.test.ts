import { describe, expect, test } from 'vitest';

import { type GitHub, GitHubError, responseError } from '../../src/github/client.js';
import {
  currentUser,
  listRepositories,
  readAccess,
  readInstallationSettingsUrl,
} from '../../src/github/repositories.js';
import { everyPermission, FakeGitHub, type FakeRepository } from '../support/fake-github.js';

function repositories(prefix: string, count: number, extra: Partial<FakeRepository> = {}): FakeRepository[] {
  return Array.from({ length: count }, (_, index) => ({
    full_name: `${prefix}/repo-${String(index).padStart(3, '0')}`,
    private: false,
    permissions: { admin: true },
    ...extra,
  }));
}

describe('listRepositories', () => {
  test('lists every repository the App is installed on, across installations and pages', async () => {
    const github = new FakeGitHub({
      account: {
        login: 'lunch',
        name: null,
        installations: [
          { id: 1, repositories: repositories('lunch', 101) },
          {
            id: 2,
            repositories: [
              {
                full_name: 'acme/site',
                private: true,
                archived: true,
                owner: { type: 'Organization' },
                topics: ['repotted-config'],
                pushed_at: '2026-11-15T12:00:00Z',
                permissions: { admin: true },
              },
              { full_name: 'acme/read-only', private: false, permissions: { admin: false } },
            ],
          },
        ],
        repositories: [],
      },
    });

    const list = await listRepositories(github);

    expect(list.source).toBe('installations');
    expect(list.repositories).toHaveLength(102);
    expect(list.repositories[0]).toEqual({
      full_name: 'acme/site',
      private: true,
      archived: true,
      owner_type: 'organization',
      topics: ['repotted-config'],
      pushed_at: '2026-11-15T12:00:00Z',
    });
    expect(list.repositories.at(-1)?.full_name).toBe('lunch/repo-100');
  });

  test('falls back, past the first page, when GitHub refuses the installation list', async () => {
    const github = new FakeGitHub({
      account: { login: 'lunch', name: null, repositories: repositories('lunch', 150) },
    });

    const list = await listRepositories(github);

    expect(list.source).toBe('admin');
    expect(list.repositories).toHaveLength(150);
  });

  test('fails rather than switch source on any other error, a rate limit included', async () => {
    for (const error of [
      new GitHubError(401, 'Bad credentials'),
      responseError(403, { message: 'API rate limit exceeded for user ID 7.' }, { 'x-ratelimit-remaining': '0' }),
      responseError(403, { message: 'You have exceeded a secondary rate limit.' }, { 'retry-after': '60' }),
      new GitHubError(500, 'Server Error'),
    ]) {
      const github = new FakeGitHub().fail('GET /user/installations', error);

      const caught = await listRepositories(github).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(caught).toBe(error);
      expect(github.calls.some((call) => call.path.startsWith('/user/repos'))).toBe(false);
    }
  });

  test('falls back to the repositories a token administers when GitHub refuses the installation list', async () => {
    const github = new FakeGitHub({
      account: {
        login: 'lunch',
        name: null,
        repositories: [
          { full_name: 'lunch/b', private: false, pushed_at: '2026-11-14T09:30:00Z', permissions: { admin: true } },
          { full_name: 'lunch/a', private: true, permissions: { admin: true } },
          { full_name: 'other/c', private: false, permissions: { admin: false } },
        ],
      },
    });

    expect(await listRepositories(github)).toEqual({
      source: 'admin',
      repositories: [
        { full_name: 'lunch/a', private: true, archived: false, owner_type: null, topics: [], pushed_at: null },
        {
          full_name: 'lunch/b',
          private: false,
          archived: false,
          owner_type: null,
          topics: [],
          pushed_at: '2026-11-14T09:30:00Z',
        },
      ],
      missing_permissions: [],
      refused_installations: [],
    });
  });

  describe('when GitHub refuses the repositories of one installation', () => {
    const twoInstallations = (acmeRepositories: number): FakeGitHub => {
      const installations = [
        { id: 1, repositories: repositories('lunch', 1), permissions: everyPermission },
        { id: 2, repositories: repositories('acme', acmeRepositories), permissions: everyPermission },
      ];
      return new FakeGitHub({ account: { login: 'lunch', name: null, installations, repositories: [] } });
    };

    test.each([
      { status: 403, message: 'This installation has been suspended', refusedPage: 1 },
      { status: 404, message: 'Not Found', refusedPage: 1 },
      { status: 403, message: 'This installation has been suspended', refusedPage: 3 },
    ])('leaves out only that one, and says why: $status on page $refusedPage', async (refusal) => {
      const { status, message, refusedPage } = refusal;
      const github = twoInstallations(450).fail(
        new RegExp(`installations/2/repositories.*&page=${refusedPage}$`, 'u'),
        responseError(status, { message }),
      );
      const list = await listRepositories(github);
      expect(list.repositories.map((entry) => entry.full_name)).toEqual(['lunch/repo-000']);
      expect(list.missing_permissions).toEqual([]);
      expect(list.refused_installations).toEqual([
        { owner: 'acme', reason: message, settings_url: 'https://github.com/settings/installations/2' },
      ]);
    });

    test.each([
      ['a rate limit', responseError(403, { message: 'API rate limit exceeded for user ID 7.' })],
      ['a refused sign-in', responseError(401, { message: 'Bad credentials' })],
      ["a failure on GitHub's side", responseError(502, { message: 'Bad Gateway' })],
    ])('still fails as a whole at %s', async (_name, failure) => {
      const github = twoInstallations(1).fail(/installations\/2\/repositories/u, failure);
      await expect(listRepositories(github)).rejects.toBe(failure);
    });
  });
});

describe('a repository list of many pages', () => {
  const pagePath = (id: number, page: number): string =>
    `/user/installations/${id}/repositories?per_page=100&page=${page}`;

  function account(...counts: number[]): FakeGitHub {
    return new FakeGitHub({
      account: {
        login: 'lunch',
        name: null,
        installations: counts.map((count, index) => ({
          id: index + 1,
          account: 'lunch',
          repositories: repositories(`owner-${index + 1}`, count),
        })),
        repositories: [],
      },
    });
  }

  /** Answers every open request together, so `rounds` is how many waits follow each other. */
  function answeredInRounds(github: GitHub) {
    let waiting: (() => void)[] = [];
    const seen = { rounds: 0, mostOpen: 0, paths: [] as string[] };
    const answerRound = (): void => {
      const round = waiting;
      waiting = [];
      seen.rounds += 1;
      seen.mostOpen = Math.max(seen.mostOpen, round.length);
      for (const answer of round) {
        answer();
      }
    };
    const timed: GitHub = {
      async request(method, path, body) {
        seen.paths.push(path);
        await new Promise<void>((resolve) => {
          if (waiting.push(resolve) === 1) {
            setTimeout(answerRound);
          }
        });
        return github.request(method, path, body);
      },
    };
    return { github: timed, seen };
  }

  test('is read eight pages at a time, over every installation together', async () => {
    const one = answeredInRounds(account(5000));
    expect((await listRepositories(one.github)).repositories).toHaveLength(5000);
    expect(one.seen).toMatchObject({ rounds: 9, mostOpen: 8 });
    expect(one.seen.paths).toHaveLength(51);

    const many = answeredInRounds(account(...Array.from({ length: 21 }, () => 238)));
    expect((await listRepositories(many.github)).repositories).toHaveLength(21 * 238);
    expect(many.seen).toMatchObject({ rounds: 10, mostOpen: 8 });
    expect(many.seen.paths).toHaveLength(64);
  });

  test('is read page by page when only the access to one repository is asked for', async () => {
    const { github, seen } = answeredInRounds(account(500));
    await readAccess(github, { owner: 'lunch', name: 'app' });
    expect(seen).toMatchObject({ rounds: 7, mostOpen: 1 });
  });

  test('stops at the first failure and passes it on', async () => {
    const failure = responseError(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
    const { github, seen } = answeredInRounds(account(5000).fail(/repositories\?per_page=100&page=17$/u, failure));

    await expect(listRepositories(github)).rejects.toBe(failure);
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(seen.paths).not.toContain(pagePath(1, 26));
  });

  test('keeps every repository when one is added between pages answered out of order', async () => {
    const fake = account(450);
    const otherPagesAnswered = Promise.withResolvers<undefined>();
    let secondPageAsked = false;
    const github: GitHub = {
      async request(method, path, body) {
        if (path === pagePath(1, 2) && !secondPageAsked) {
          secondPageAsked = true;
          await otherPagesAnswered.promise;
          fake.state.account.installations?.[0]?.repositories.unshift(...repositories('added', 1));
        }
        const answer = await fake.request(method, path, body);
        if (path === pagePath(1, 5)) {
          otherPagesAnswered.resolve(undefined);
        }
        return answer;
      },
    };

    const listed = (await listRepositories(github)).repositories.map((repository) => repository.full_name);
    const { full_name: added } = repositories('added', 1)[0] ?? {};
    expect(listed).toEqual([added, ...repositories('owner-1', 450).map((repository) => repository.full_name)]);
  });

  test('is refused when a page comes short of the total', async () => {
    const fake = account(450);
    const github: GitHub = {
      async request(method, path, body) {
        const answer = await fake.request(method, path, body);
        return path === pagePath(1, 3) ? { total_count: 450, repositories: repositories('owner-1', 20) } : answer;
      },
    };
    await expect(listRepositories(github)).rejects.toThrow(
      'GitHub listed only 220 of 450 entries for /user/installations/1/repositories',
    );
  });
});

describe('the permissions an installation has not accepted', () => {
  test('are named for each owner whose listed repositories they hold back', async () => {
    const { pages: _pages, ...withoutPages } = everyPermission;
    const github = new FakeGitHub({
      account: {
        login: 'lunch',
        name: null,
        installations: [
          { id: 1, permissions: withoutPages, repositories: repositories('lunch', 1) },
          {
            id: 2,
            permissions: { ...everyPermission, actions: 'read', issues: 'read' },
            repositories: repositories('acme', 1),
          },
          { id: 3, permissions: everyPermission, repositories: repositories('done', 1) },
          // Nothing it holds is listed, so nothing it lacks keeps a listed setting off.
          { id: 4, permissions: {}, repositories: repositories('quiet', 1, { permissions: { admin: false } }) },
        ],
        repositories: [],
      },
    });

    expect((await listRepositories(github)).missing_permissions).toEqual([
      {
        owner: 'acme',
        permissions: ['Actions', 'Issues'],
        settings_url: 'https://github.com/settings/installations/2',
      },
      { owner: 'lunch', permissions: ['Pages'], settings_url: 'https://github.com/settings/installations/1' },
    ]);
    expect(await readInstallationSettingsUrl(github, 'ACME')).toBe('https://github.com/settings/installations/2');
    expect(await readInstallationSettingsUrl(github, 'nobody')).toBeNull();
  });
});

test('currentUser reads the signed-in account', async () => {
  const github = new FakeGitHub({ account: { login: 'lunch', name: 'Lunch', repositories: [] } });

  expect(await currentUser(github)).toEqual({ login: 'lunch', name: 'Lunch' });
});
