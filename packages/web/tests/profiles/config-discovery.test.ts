import { type GitHub, GitHubError } from '@repotted/core';
import { expect, test } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { FakeFleet } from '../../../core/tests/support/fake-github.js';
import { holdRequests } from '../../../core/tests/support/hold-requests.js';
import type { Preferences } from '../../src/app/preferences/preferences.js';
import { ConfigDiscovery } from '../../src/app/profiles/config-discovery.js';
import { configTopic, markerFile, readMarkedFolder } from '../../src/app/profiles/config-marker.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import type { Repository } from '../../src/app/repositories/repositories.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const base = 'repository:\n  has_wiki: false\n';

function configRepository(name: string, files: Record<string, string>, topics = [configTopic]): FakeGitRepository {
  const repository = new FakeGitRepository(name);
  repository.write(files);
  repository.topics = [...topics];
  return repository;
}

function listed(...repositories: FakeGitRepository[]): Repository[] {
  return repositories.map((repository) => ({
    full_name: repository.fullName,
    private: true,
    archived: false,
    owner_type: null,
    topics: repository.topics,
    pushed_at: null,
  }));
}

function setUp(
  github: GitHub,
  preferences: Preferences = memory(),
  login = 'trae',
): { readonly profiles: Profiles; readonly discovery: ConfigDiscovery; readonly usedStraightAway: readonly string[] } {
  const profiles = new Profiles(github, preferences, () => undefined);
  const usedStraightAway: string[] = [];
  const discovery = new ConfigDiscovery(
    github,
    login,
    profiles,
    () => undefined,
    (repository) => usedStraightAway.push(repository),
  );
  return { profiles, discovery, usedStraightAway };
}

test('an empty browser uses the one repository with the topic, in the folder its marker names', async () => {
  const config = configRepository('trae/config', {
    'profiles/base.yaml': base,
    [markerFile]: '{ "folder": "profiles" }\n',
  });
  const preferences = memory();
  const { profiles, discovery, usedStraightAway } = setUp(new FakeFleet([config]), preferences);
  await profiles.refresh();

  await discovery.look(listed(config));

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(usedStraightAway).toEqual(['trae/config']);
  expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'trae/config', path: 'profiles' });
  expect(preferences.kept['profiles-source']).toEqual(profiles.source.value);
  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['base']);
  expect(config.files()[markerFile]).toBe('{ "folder": "profiles" }\n');
});

test('the login matches the owner without case', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": "profiles"}' });
  const { discovery, usedStraightAway } = setUp(new FakeFleet([config]), memory(), 'Trae');

  await discovery.look(listed(config));

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(usedStraightAway).toEqual(['trae/config']);
});

test.each([
  ['another account owns it', 'trae'],
  ['the login is not known', ''],
])('the one repository with the topic is asked about when %s', async (_case, login) => {
  const config = configRepository('octo-org/config', { [markerFile]: '{"folder": "profiles"}' });
  const { profiles, discovery, usedStraightAway } = setUp(new FakeFleet([config]), memory(), login);

  await discovery.look(listed(config));

  expect(discovery.state.value).toMatchObject({
    status: 'asking',
    found: [{ repository: 'octo-org/config', folder: 'profiles', otherOwner: 'octo-org' }],
    browserProfiles: 0,
  });
  expect(usedStraightAway).toEqual([]);
  expect(profiles.chosen.value).toBe(false);

  await discovery.use('octo-org/config', 'profiles', false);

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'octo-org/config', path: 'profiles' });
});

test('it looks once a visit, however often the list loads', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  const { discovery } = setUp(new FakeFleet([config]));

  await discovery.look(listed(config));
  discovery.dismiss();
  await discovery.look(listed(config));

  expect(discovery.state.value).toEqual({ status: 'done' });
});

test('a browser that holds profiles asks before using the repository, offering to add them', async () => {
  await writeFiles({ 'mine.yaml': base, 'yours.yaml': base });
  const config = configRepository('trae/config', { [markerFile]: '{"folder": "profiles"}' });
  const { profiles, discovery } = setUp(new FakeFleet([config]));
  await profiles.refresh();

  await discovery.look(listed(config));

  expect(discovery.state.value).toMatchObject({
    status: 'asking',
    found: [{ repository: 'trae/config', folder: 'profiles' }],
    browserProfiles: 2,
  });
  expect(profiles.source.value).toEqual({ kind: 'browser' });

  await discovery.use('trae/config', 'profiles', true);

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(Object.keys(config.files()).sort()).toEqual([markerFile, 'profiles/mine.yaml', 'profiles/yours.yaml']);
});

test('two repositories with the topic are offered to pick from, with the folder each names', async () => {
  const first = configRepository('trae/config', { [markerFile]: '{"folder": "profiles"}' });
  const second = configRepository('lunch/org-config', { [markerFile]: '{"folder": ""}' });
  const plain = configRepository('trae/site', {}, ['website']);
  const { profiles, discovery } = setUp(new FakeFleet([first, second, plain]));

  await discovery.look(listed(first, second, plain));

  expect(discovery.state.value).toMatchObject({
    status: 'asking',
    found: [
      { repository: 'trae/config', folder: 'profiles', otherOwner: undefined },
      { repository: 'lunch/org-config', folder: '', otherOwner: 'lunch' },
    ],
    browserProfiles: 0,
  });

  await discovery.use('lunch/org-config', '', false);

  expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'lunch/org-config', path: '' });
});

test.each([
  ['missing', undefined],
  ['not JSON', 'folder: profiles'],
  ['naming no folder', '{"path": "profiles"}'],
  ['naming a hidden folder', '{"folder": ".github/profiles"}'],
  ['leaving the repository', '{"folder": "../elsewhere"}'],
  ['naming a folder no sync can use', '{"folder": "teams:web"}'],
])('a marker %s asks for the folder rather than guessing it', async (_case, marker) => {
  const config = configRepository(
    'trae/config',
    marker === undefined ? { 'README.md': '#' } : { [markerFile]: marker },
  );
  const { profiles, discovery } = setUp(new FakeFleet([config]));

  await discovery.look(listed(config));

  expect(discovery.state.value).toMatchObject({ status: 'asking', found: [{ repository: 'trae/config' }] });
  const asking = discovery.state.value;
  expect(asking.status === 'asking' ? asking.found[0]?.folder : 'not asking').toBeUndefined();
  expect(profiles.source.value).toEqual({ kind: 'browser' });
});

test('a marker naming its folder with slashes around it names the same folder', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": " /profiles/teams/ "}' });

  expect(await readMarkedFolder(config, 'trae/config')).toBe('profiles/teams');
});

test('no repository with the topic leaves the browser as it is', async () => {
  const site = configRepository('trae/site', {}, []);
  const archived = configRepository('trae/old-config', { [markerFile]: '{"folder": ""}' });
  const { profiles, discovery } = setUp(new FakeFleet([site, archived]));

  await discovery.look([...listed(site), { ...listed(archived)[0]!, archived: true }]);

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(profiles.chosen.value).toBe(false);
});

test('a place this browser already keeps profiles in stands, even the browser itself', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  const { profiles, discovery } = setUp(new FakeFleet([config]), memory({ 'profiles-source': { kind: 'browser' } }));

  await discovery.look(listed(config));

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(profiles.source.value).toEqual({ kind: 'browser' });
});

test('keeping profiles in the browser is saved, so the next visit does not ask', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  await writeFiles({ 'mine.yaml': base });
  const preferences = memory();
  const { profiles, discovery } = setUp(new FakeFleet([config]), preferences);
  await profiles.refresh();
  await discovery.look(listed(config));

  await discovery.keepInBrowser();

  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(preferences.kept['profiles-source']).toEqual({ kind: 'browser' });
  const next = setUp(new FakeFleet([config]), preferences);
  await next.discovery.look(listed(config));
  expect(next.discovery.state.value).toEqual({ status: 'done' });
});

test('a choice made in Settings while the markers are read stands over the one found', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  const other = configRepository('trae/other', {}, []);
  const { profiles, discovery } = setUp(new FakeFleet([config, other]));
  const connecting = profiles.connect('trae/other', '', false);

  await discovery.look(listed(config, other));
  await connecting;

  expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'trae/other', path: '' });
  expect(discovery.state.value).toEqual({ status: 'done' });
});

test('connecting marks the repository and moving away unmarks it, keeping its other topics', async () => {
  const first = configRepository('trae/config', {}, ['infra']);
  const second = configRepository('trae/next', {}, []);
  const { profiles } = setUp(new FakeFleet([first, second]));

  expect(await profiles.connect('trae/config', '/profiles/', false)).toBeUndefined();

  expect(first.topics).toEqual(['infra', configTopic]);
  expect(first.files()[markerFile]).toBe('{\n  "folder": "profiles"\n}\n');
  expect(first.log()).toContain('Set profiles folder: profiles');
  expect(profiles.markProblem.value).toBeUndefined();
  // The marker's commit is synced past, so the copy here is not behind the default branch.
  expect(profiles.sync.value).toMatchObject({ status: 'synced' });

  expect(await profiles.connect('trae/next', '', false)).toBeUndefined();

  expect(first.topics).toEqual(['infra']);
  expect(second.topics).toEqual([configTopic]);
  expect(second.log()).toContain('Set profiles folder: repository root');

  await profiles.keepInBrowser();

  expect(second.topics).toEqual([]);
});

test('connecting to a folder elsewhere in the same repository rewrites its marker and keeps the topic', async () => {
  const config = configRepository('trae/config', {}, []);
  const { profiles } = setUp(new FakeFleet([config]));
  await profiles.connect('trae/config', 'profiles', false);

  await profiles.connect('trae/config', 'teams', false);

  expect(config.topics).toEqual([configTopic]);
  expect(config.files()[markerFile]).toBe('{\n  "folder": "teams"\n}\n');
});

test('a topic GitHub refuses still connects, saying a new browser will not find the repository', async () => {
  const config = configRepository('trae/config', {}, []);
  const github: GitHub = {
    request: (method, path, body) =>
      method === 'PUT' && path.endsWith('/topics')
        ? Promise.reject(new GitHubError(403, 'Resource not accessible by integration'))
        : config.request(method, path, body),
  };
  const { profiles } = setUp(github);

  expect(await profiles.connect('trae/config', '', false)).toBeUndefined();

  expect(profiles.source.value).toEqual({ kind: 'repository', repository: 'trae/config', path: '' });
  expect(profiles.markProblem.value).toMatch(/^Couldn't mark trae\/config with the repotted-config topic/u);
});

test('a marker that cannot be read leaves that folder to name, and still offers the others', async () => {
  const readable = configRepository('trae/config', { [markerFile]: '{"folder": "profiles"}' });
  const refused = configRepository('lunch/org-config', { [markerFile]: '{"folder": ""}' });
  const account = new FakeFleet([readable, refused]);
  const github: GitHub = {
    request: (method, path, body) =>
      path.startsWith('/repos/lunch/org-config/contents/')
        ? Promise.reject(new GitHubError(403, 'Resource not accessible by integration'))
        : account.request(method, path, body),
  };
  const { discovery } = setUp(github);

  await discovery.look(listed(readable, refused));

  expect(discovery.state.value).toMatchObject({
    status: 'asking',
    found: [
      { repository: 'trae/config', folder: 'profiles' },
      { repository: 'lunch/org-config', folder: undefined, otherOwner: 'lunch' },
    ],
  });
});

test('a sign-in GitHub refuses while markers are read goes to the sign-in page', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  const github: GitHub = { request: () => Promise.reject(new GitHubError(401, 'Bad credentials')) };
  const profiles = new Profiles(github, memory(), () => undefined);
  let signedOut = 0;
  const discovery = new ConfigDiscovery(
    github,
    'trae',
    profiles,
    () => {
      signedOut += 1;
    },
    () => undefined,
  );

  await discovery.look(listed(config));

  expect(signedOut).toBe(1);
  expect(discovery.state.value).toEqual({ status: 'done' });
  expect(profiles.source.value).toEqual({ kind: 'browser' });
});

test('a profile made here while the marker is read is asked about rather than left behind', async () => {
  const config = configRepository('trae/config', { [markerFile]: '{"folder": ""}' });
  const github = holdRequests(config, (_method, path) => path.endsWith(`/contents/${markerFile}`));
  const { profiles, discovery } = setUp(github);

  const looking = discovery.look(listed(config));
  await writeFiles({ 'mine.yaml': base });
  await profiles.refresh();
  github.release();
  await looking;

  expect(profiles.source.value).toEqual({ kind: 'browser' });
  expect(discovery.state.value).toMatchObject({ status: 'asking', browserProfiles: 1 });
});

test('a marker commit GitHub refuses says so, unless another browser wrote the same folder', async () => {
  const config = configRepository('trae/config', {}, []);
  let refusal: (() => void) | undefined;
  const github: GitHub = {
    request: (method, path, body) => {
      if (method === 'PUT' && path.endsWith(`/contents/${markerFile}`) && refusal !== undefined) {
        refusal();
        return Promise.reject(new GitHubError(409, 'is at a different commit'));
      }
      return config.request(method, path, body);
    },
  };
  const { profiles } = setUp(github);

  refusal = () => undefined;
  await profiles.connect('trae/config', 'profiles', false);

  expect(profiles.markProblem.value).toMatch(/^Couldn't mark trae\/config/u);

  refusal = () => {
    config.write({ [markerFile]: '{"folder": "teams"}' });
  };
  await profiles.connect('trae/config', 'teams', false);

  expect(profiles.markProblem.value).toBeUndefined();
});

test('profiles kept at the root of the repository leave its marker out of the list', async () => {
  const config = configRepository('trae/config', { 'base.yaml': base }, []);
  const { profiles } = setUp(new FakeFleet([config]));

  await profiles.connect('trae/config', '', false);

  expect(config.files()[markerFile]).toBe('{\n  "folder": ""\n}\n');
  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['base']);
  expect(Object.keys(config.files()).sort()).toEqual([markerFile, 'base.yaml']);
});
