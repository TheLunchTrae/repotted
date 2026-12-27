import { type GitHub, GitHubError } from '@repotted/core';
import { expect, test } from 'vitest';

import { responseError } from '../../../core/src/github/client.js';
import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { FakeFleet, record } from '../../../core/tests/support/fake-github.js';
import { SessionUnavailableError } from '../../src/app/account/session.js';
import { ConfigCreation } from '../../src/app/profiles/config-creation.js';
import { configTopic, markerFile } from '../../src/app/profiles/config-marker.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { memory } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';
import { writeFiles } from '../support/profile-files.js';

const base = 'repository:\n  has_wiki: false\n';

/** An account that can create repositories, each of which the App may not reach until `reachable` is set. */
class FakeOwnAccount implements GitHub {
  readonly repositories: FakeGitRepository[] = [];
  readonly created: unknown[] = [];
  reachable = true;
  refusal: Error | undefined;
  loseNextAnswer = false;

  async request(...[method, path, body]: Parameters<GitHub['request']>): Promise<unknown> {
    if (path !== '/user/repos') {
      if (!this.reachable) {
        throw new GitHubError(404, 'Not Found');
      }
      return new FakeFleet(this.repositories).request(method, path, body);
    }
    if (this.refusal !== undefined) {
      throw this.refusal;
    }
    const fullName = `trae/${String(record(body)['name'])}`;
    if (this.repositories.some((repository) => repository.fullName === fullName)) {
      throw responseError(422, {
        message: 'Repository creation failed.',
        errors: [
          { resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' },
        ],
      });
    }
    this.repositories.push(new FakeGitRepository(fullName));
    this.created.push(body);
    if (this.loseNextAnswer) {
      this.loseNextAnswer = false;
      throw new GitHubError(500, 'Failed to fetch', { receivedResponse: false });
    }
    return { full_name: fullName, private: record(body)['private'] };
  }
}

function createAsking(
  creation: ConfigCreation,
  changes: Parameters<ConfigCreation['ask']>[0],
): Promise<string | undefined> {
  creation.ask(changes);
  return creation.create();
}

async function setUp(files: Record<string, string> = { 'base.yaml': base }): Promise<{
  readonly account: FakeOwnAccount;
  readonly profiles: Profiles;
  readonly creation: ConfigCreation;
  readonly heard: { signedOut: number; created: number };
}> {
  await writeFiles(files);
  const account = new FakeOwnAccount();
  const heard = { signedOut: 0, created: 0 };
  const onSignedOut = (): void => {
    heard.signedOut += 1;
  };
  const profiles = new Profiles(account, memory(), onSignedOut);
  await profiles.refresh();
  const creation = new ConfigCreation(account, 'trae', profiles, onSignedOut, () => {
    heard.created += 1;
  });
  return { account, profiles, creation, heard };
}

test.each([
  ['private', true],
  ['public', false],
] as const)(
  'creates a %s repository and keeps the profiles there, marked as the config repository',
  async (visibility, isPrivate) => {
    const { account, profiles, creation, heard } = await setUp();

    expect(await createAsking(creation, { name: ' repotted-config ', visibility })).toBe('trae/repotted-config');

    expect(account.created).toEqual([{ name: 'repotted-config', private: isPrivate }]);
    expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'trae/repotted-config', path: '' });
    const [repository] = account.repositories;
    expect(Object.keys(repository?.files() ?? {}).sort()).toEqual([markerFile, 'base.yaml']);
    expect(repository?.topics).toEqual([configTopic]);
    expect(creation.unfinished.value).toBe(false);
    expect(heard.created).toBe(1);
  },
);

test('leaves the profiles kept now out when asked to', async () => {
  const { account, profiles, creation } = await setUp();

  await createAsking(creation, { addProfiles: false });

  expect(Object.keys(account.repositories[0]?.files() ?? {})).toEqual([markerFile]);
  expect(profiles.listings.value).toEqual([]);
});

test('a repository that is created but out of reach is connected by the next try, with no second one', async () => {
  const { account, profiles, creation, heard } = await setUp();
  account.reachable = false;

  expect(await createAsking(creation, { visibility: 'public' })).toBeUndefined();

  expect(creation.created.value).toEqual({ repository: 'trae/repotted-config', visibility: 'public' });
  expect(creation.problem.value).toMatchObject({ kind: 'failed' });
  expect(creation.unfinished.value).toBe(true);
  expect(profiles.source.value).toEqual({ kind: 'browser' });
  expect(heard.created).toBe(1);

  account.reachable = true;
  expect(await createAsking(creation, { name: 'another-name' })).toBe('trae/repotted-config');

  expect(account.created).toHaveLength(1);
  expect(account.repositories[0]?.files()).toHaveProperty(['base.yaml']);
  expect(creation.unfinished.value).toBe(false);
  expect(creation.problem.value).toBeUndefined();
  expect(heard.created).toBe(1);
});

test('putting off a repository that is created leaves it and starts over', async () => {
  const { account, creation } = await setUp();
  account.reachable = false;
  await createAsking(creation, { name: 'my-config' });

  creation.forget();

  expect(creation.unfinished.value).toBe(false);
  expect(creation.asked.value.name).toBe('repotted-config');
  expect(account.repositories).toHaveLength(1);
});

test('a name the account already has creates nothing and names the repository', async () => {
  const { account, profiles, creation } = await setUp();
  account.repositories.push(new FakeGitRepository('trae/repotted-config'));

  expect(await creation.create()).toBeUndefined();

  expect(creation.problem.value).toEqual({
    kind: 'name taken',
    repository: 'trae/repotted-config',
    maybeByLastTry: false,
  });
  expect(creation.unfinished.value).toBe(true);
  expect(account.created).toEqual([]);
  expect(profiles.source.value).toEqual({ kind: 'browser' });
});

test('when the answer is lost, it says the repository may be there, and the same name creates no second', async () => {
  const { account, creation, heard } = await setUp();
  account.loseNextAnswer = true;

  await creation.create();

  expect(creation.problem.value).toMatchObject({
    kind: 'failed',
    message: expect.stringContaining(
      'trae/repotted-config may have been created. Try again with the same name',
    ) as unknown,
  });

  await creation.create();

  expect(creation.problem.value).toEqual({
    kind: 'name taken',
    repository: 'trae/repotted-config',
    maybeByLastTry: true,
  });
  expect(account.created).toHaveLength(1);
  expect(heard.created).toBe(1);
});

test('a profile made before the next try goes into the repository too', async () => {
  const { account, profiles, creation } = await setUp({});
  account.reachable = false;
  await creation.create();
  await writeFiles({ 'base.yaml': base });
  await profiles.refresh();

  account.reachable = true;
  await creation.create();

  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['base']);
});

test('without a sign-in to use, it says that nothing was created', async () => {
  const { account, creation } = await setUp();
  const unavailable = new SessionUnavailableError({ kind: 'sign-in-service-failed', status: 503 }, 'Not now.');
  account.refusal = new GitHubError(500, 'Not now.', { receivedResponse: false }, { cause: unavailable });

  await creation.create();

  expect(creation.problem.value).toMatchObject({
    message: expect.stringMatching(/^Nothing was created: /u) as unknown,
  });
});

test('says when GitHub does not let the App create repositories, apart from a rate limit', async () => {
  const { account, creation } = await setUp();
  account.refusal = new GitHubError(403, 'Resource not accessible by integration');
  await creation.create();
  expect(creation.problem.value).toEqual({ kind: 'not allowed', message: 'Resource not accessible by integration' });

  account.refusal = new GitHubError(403, 'You have exceeded a secondary rate limit', { rateLimited: true });
  await creation.create();
  expect(creation.problem.value).toEqual({
    kind: 'failed',
    message: 'Nothing was created: You have exceeded a secondary rate limit',
  });
});

test('a sign-in GitHub refuses goes to the sign-in page', async () => {
  const { account, creation, heard } = await setUp();
  account.refusal = new GitHubError(401, 'Bad credentials');

  await creation.create();

  expect(heard.signedOut).toBe(1);
});

test.each(['', 'my config', 'trae/config', '..', 'config.git', 'x'.repeat(101)])(
  'creates nothing under the name "%s", which GitHub would refuse or change',
  async (name) => {
    const { account, creation } = await setUp();

    await createAsking(creation, { name });

    expect(creation.problem.value).toMatchObject({ kind: 'failed' });
    expect(account.created).toEqual([]);
  },
);

test('creates nothing while a profile has unsaved changes, which would keep the profiles from moving', async () => {
  const { account, profiles, creation } = await setUp();
  await profiles.select(profiles.listings.value[0]);
  await profiles.editor.value?.set(field('repository.has_wiki'), true);
  expect(profiles.unsaved.value.size).toBe(1);

  await creation.create();

  expect(creation.problem.value).toEqual({ kind: 'failed', message: 'Save or reset your unsaved changes first.' });
  expect(account.created).toEqual([]);
});

test('a second press while the first is under way creates nothing more', async () => {
  const { account, creation } = await setUp();

  const [first, second] = await Promise.all([creation.create(), createAsking(creation, { name: 'another' })]);

  expect([first, second]).toEqual(['trae/repotted-config', undefined]);
  expect(account.created).toHaveLength(1);
});
