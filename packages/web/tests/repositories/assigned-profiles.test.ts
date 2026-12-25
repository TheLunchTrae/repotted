import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered } from '../../../core/tests/support/fake-github.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import type { BrowserPreferences } from '../../src/app/preferences/preferences.js';
import { preferencesFile, SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { type ProfileListing, Profiles, type ProfilesSource } from '../../src/app/profiles/profiles.js';
import { assignableProfiles, AssignedProfiles } from '../../src/app/repositories/assigned-profiles.js';
import { profileTagsKey, RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { listed, writeFiles } from '../support/profile-files.js';

const profileText = 'repository:\n  has_wiki: false\n';
const settingsFile = `profiles/${preferencesFile}`;
const applied = [{ profile: 'base.yaml', version: 'as applied' }];
const folders = [
  { name: 'Apps', repositories: ['lunch/app', 'lunch/api'], profiles: ['base.yaml', 'web.yaml'] },
  { name: 'Empty', repositories: [], profiles: ['base.yaml'], applyProfilesOnMove: true },
  { name: 'Other', repositories: ['lunch/docs'], profiles: ['web.yaml'] },
];
const assignments = {
  'lunch/app': { profiles: ['base.yaml'], applied },
  'lunch/docs': { profiles: ['base.yaml', 'web.yaml'], applied },
  'lunch/site': { profiles: ['base.yaml'], applied },
  'lunch/web': { profiles: ['web.yaml'] },
};
const settings = { [repositoryFoldersKey]: folders, [repositoryProfilesKey]: assignments };
const settingsWithoutBase = {
  [repositoryFoldersKey]: [
    { name: 'Apps', repositories: ['lunch/app', 'lunch/api'], profiles: ['web.yaml'] },
    { name: 'Empty', repositories: [], applyProfilesOnMove: true },
    { name: 'Other', repositories: ['lunch/docs'], profiles: ['web.yaml'] },
  ],
  [repositoryProfilesKey]: {
    'lunch/app': { profiles: [], applied },
    'lunch/docs': { profiles: ['web.yaml'], applied },
    'lunch/web': { profiles: ['web.yaml'] },
  },
};

interface Opened {
  readonly profiles: Profiles;
  readonly assigned: RepositoryProfiles;
  /** The repository whose apply isn't finished, by the path of a profile it uses. */
  readonly beingApplied: Map<string, string>;
  readonly preferences: SharedPreferences;
  readonly listed: (name: string) => ProfileListing;
}

async function open(github: FakeGitRepository, browser: BrowserPreferences): Promise<Opened> {
  const profiles = new Profiles(github, browser, () => undefined);
  const preferences = new SharedPreferences(github, browser, () => undefined);
  const assigned = new RepositoryProfiles(preferences, profiles);
  const beingApplied = new Map<string, string>();
  profiles.trackUse(
    new AssignedProfiles(preferences, assigned, {
      unfinishedWith: (paths) => paths.flatMap((path) => beingApplied.get(path) ?? []),
    }),
  );
  await preferences.use(profiles.source.value);
  await profiles.refresh();
  return {
    profiles,
    assigned,
    beingApplied,
    preferences,
    listed: (name) => listed(profiles, name),
  };
}

function onGitHub(): FakeGitRepository {
  const github = new FakeGitRepository();
  github.write({
    'profiles/base.yaml': profileText,
    'profiles/web.yaml': profileText,
    [settingsFile]: JSON.stringify(settings),
  });
  return github;
}

const repositorySource: ProfilesSource = { kind: 'repository', repository: 'lunch/config', path: 'profiles' };

function settingsOn(github: FakeGitRepository): unknown {
  return JSON.parse(github.files()[settingsFile] ?? 'null');
}

async function openBrowser(browser: BrowserPreferences): Promise<Opened> {
  await writeFiles({ 'base.yaml': profileText, 'web.yaml': profileText });
  return open(new FakeGitRepository(), browser);
}

test('names every folder and repository that a profile is assigned to by itself, with the profiles each uses', async () => {
  const { profiles, listed } = await openBrowser(memory(settings));

  expect(profiles.assigneesOf([listed('base')])).toEqual([
    { kind: 'folder', name: 'Apps', repositoryCount: 2, profiles: ['base.yaml'] },
    { kind: 'folder', name: 'Empty', repositoryCount: 0, profiles: ['base.yaml'] },
    { kind: 'repository', name: 'lunch/app', profiles: ['base.yaml'] },
    { kind: 'repository', name: 'lunch/docs', profiles: ['base.yaml'] },
    { kind: 'repository', name: 'lunch/site', profiles: ['base.yaml'] },
  ]);
  expect(profiles.assigneesOf([listed('base'), listed('web')])).toContainEqual({
    kind: 'repository',
    name: 'lunch/docs',
    profiles: ['base.yaml', 'web.yaml'],
  });
});

test('deleting an assigned profile kept in the browser takes it off its repositories and folders', async () => {
  const browser = memory(settings);
  const { profiles, listed } = await openBrowser(browser);
  const base = listed('base');

  expect(await profiles.remove([base])).toMatch(/assignments changed/u);
  expect(browser.kept).toEqual(settings);
  expect(listed('base')).toBeDefined();

  expect(await profiles.remove([base], profiles.assigneesOf([base]))).toBeUndefined();
  expect(browser.kept).toEqual(settingsWithoutBase);
  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['web']);
});

test('a repository keeps its own settings, and what was applied, when its last profile is deleted', async () => {
  const browser = memory({ [repositoryProfilesKey]: { 'lunch/site': { profiles: ['base.yaml'], applied } } });
  const ownSettings = '/profiles/browser/repositories/lunch/site.yaml';
  await mkdir('/profiles/browser/repositories/lunch', { recursive: true });
  await writeFile(ownSettings, 'kind: repository\napply_to: lunch/site\nrepository: { has_wiki: true }\n');
  const { profiles, listed } = await openBrowser(browser);

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBeUndefined();

  expect(browser.kept).toEqual({ [repositoryProfilesKey]: { 'lunch/site': { profiles: [], applied } } });
  expect(profiles.listings.value.map((listing) => listing.file)).toContain(ownSettings);
});

test('a browser that cannot save the assignments keeps the profile', async () => {
  const browser = memory(settings);
  const { profiles, listed } = await openBrowser(browser);
  browser.refuses = true;

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toMatch(/couldn't save/u);

  expect(listed('base')).toBeDefined();
  expect(browser.kept).toEqual(settings);
});

test('deleting assigned profiles kept on GitHub unassigns and deletes them in one commit', async () => {
  const github = onGitHub();
  const { profiles, preferences, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const commits = github.log().length;

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBeUndefined();

  expect(github.log()).toHaveLength(commits + 1);
  expect(github.log()[0]).toMatch(/^Delete profile: base and 5 more changes\n\n- Delete profile: base\n/u);
  expect(github.log()[0]).toContain('- Remove profile base from repository: lunch/site');
  expect(github.files()['profiles/base.yaml']).toBeUndefined();
  expect(settingsOn(github)).toEqual(settingsWithoutBase);
  expect(preferences.read(repositoryFoldersKey)).toEqual(settingsWithoutBase[repositoryFoldersKey]);
  expect(profiles.sync.value.status).toBe('synced');
  expect(profiles.conflicts.value).toEqual([]);

  expect(await profiles.remove([listed('web')], profiles.assigneesOf([listed('web')]))).toBeUndefined();
  expect(settingsOn(github)).toMatchObject({ [repositoryProfilesKey]: { 'lunch/app': { profiles: [], applied } } });
  expect(profiles.listings.value).toEqual([]);
});

test('a profile that is being deleted on GitHub cannot be given to a repository or folder', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  expect(assignableProfiles(profiles)).toEqual(['base.yaml', 'web.yaml']);
  const held = Promise.withResolvers<undefined>();
  const request = github.request.bind(github);
  github.request = async (...args) => {
    await held.promise;
    return request(...args);
  };

  await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]), () => undefined);
  expect(assignableProfiles(profiles)).toEqual(['web.yaml']);

  held.resolve(undefined);
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.underWay.value).toEqual([]);
  });
  expect(assignableProfiles(profiles)).toEqual(['web.yaml']);
});

test('a delete GitHub refuses leaves the profile and its assignments, here and there', async () => {
  const github = onGitHub();
  const { profiles, preferences, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const files = github.files();
  github.refuseWrites = answered(500, 'GitHub is having a moment');

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBe(
    'GitHub is having a moment',
  );

  expect(github.files()).toEqual(files);
  expect(listed('base')).toBeDefined();
  expect(preferences.read(repositoryProfilesKey)).toEqual(assignments);

  github.refuseWrites = undefined;
  await preferences.reload();
  expect(github.files()).toEqual(files);
});

test('an assignment saved while the delete of one of its profiles is committed does not bring that one back', async () => {
  const github = onGitHub();
  const { profiles, assigned, preferences, listed } = await open(
    github,
    memory({ 'profiles-source': repositorySource }),
  );
  const request = github.request.bind(github);
  let isSaved = false;
  github.request = async (...args) => {
    if (args[0] === 'PATCH' && !isSaved) {
      isSaved = true;
      assigned.setProfiles('lunch/web', ['base.yaml', 'web.yaml'], []);
    }
    return request(...args);
  };

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBeUndefined();
  await vi.waitFor(() => {
    expect(preferences.hasPending(repositoryProfilesKey)).toBe(false);
  });

  expect(assigned.ownProfilesOf('lunch/web')).toEqual(['web.yaml']);
  expect(JSON.stringify(settingsOn(github))).not.toContain('"profiles":["base.yaml","web.yaml"]');
});

test('an assignment made elsewhere since the question was asked refuses the delete and shows', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const agreed = profiles.assigneesOf([listed('base')]);
  const theirs = {
    ...settings,
    [repositoryProfilesKey]: { ...assignments, 'lunch/new': { profiles: ['base.yaml'] } },
  };
  github.beforeRefUpdate = () => {
    github.write({ [settingsFile]: JSON.stringify(theirs) });
  };

  expect(await profiles.remove([listed('base')], agreed)).toMatch(/assignments changed/u);

  expect(settingsOn(github)).toEqual(theirs);
  expect(github.files()['profiles/base.yaml']).toBe(profileText);
  const now = profiles.assigneesOf([listed('base')]);
  expect(now.map((assignee) => assignee.name)).toContain('lunch/new');
  expect(await profiles.remove([listed('base')], now)).toBeUndefined();
  expect(github.files()['profiles/base.yaml']).toBeUndefined();
});

test('a delete behind the page that a new assignment refuses has to be asked for again', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const agreed = profiles.assigneesOf([listed('base')]);
  github.write({
    [settingsFile]: JSON.stringify({
      ...settings,
      [repositoryProfilesKey]: { ...assignments, 'lunch/new': { profiles: ['base.yaml'] } },
    }),
  });

  expect(await profiles.remove([listed('base')], agreed, () => undefined)).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.underWay.value).toEqual([]);
  });

  expect(profiles.backgroundChanges.list.value[0]?.progress).toEqual({
    status: 'failed',
    problem: 'The assignments changed since you were asked. Check the list, then delete again.',
    hasToBeAskedAnew: true,
  });
  expect(github.files()['profiles/base.yaml']).toBe(profileText);
  expect(profiles.assigneesOf([listed('base')]).map(({ name }) => name)).toContain('lunch/new');
});

test('changes still waiting to be saved go in the commit of the delete', async () => {
  const github = onGitHub();
  const { profiles, preferences, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  github.refuseWrites = answered(500, 'GitHub is having a moment');
  expect(await preferences.save('hidden-repositories', () => ['lunch/old'])).toBe(false);
  github.refuseWrites = undefined;

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBeUndefined();

  expect(settingsOn(github)).toEqual({ ...settingsWithoutBase, 'hidden-repositories': ['lunch/old'] });
  expect(preferences.error.value).toBeUndefined();
  expect(preferences.hasPending('hidden-repositories')).toBe(false);
});

test('a definition assigned to a repository can be deleted once no profile references it', async () => {
  const browser = memory({ [repositoryProfilesKey]: { 'lunch/app': { profiles: ['main.yaml'] } } });
  await mkdir('/profiles/browser', { recursive: true });
  await writeFile('/profiles/browser/main.yaml', 'kind: ruleset\nrulesets: [{ name: Main }]\n');
  await writeFile('/profiles/browser/app.yaml', 'references: { rulesets: [main.yaml] }\n');
  const { profiles, listed } = await open(new FakeGitRepository(), browser);
  const agreed = profiles.assigneesOf([listed('main')]);

  expect(await profiles.remove([listed('main')], agreed)).toBe('Remove the references in app first.');
  expect(profiles.assigneesOf([listed('main')])).toEqual(agreed);

  await profiles.remove([listed('app')]);
  expect(await profiles.remove([listed('main')], agreed)).toBeUndefined();
  expect(browser.kept[repositoryProfilesKey]).toBeUndefined();
});

const settingsWithBaseMoved = {
  [repositoryFoldersKey]: folders.map((folder) => ({
    ...folder,
    profiles: folder.profiles.map((path) => (path === 'base.yaml' ? 'shared/base.yaml' : path)),
  })),
  [repositoryProfilesKey]: Object.fromEntries(
    Object.entries(assignments).map(([repository, assignment]) => [
      repository,
      {
        profiles: assignment.profiles.map((path) => (path === 'base.yaml' ? 'shared/base.yaml' : path)),
        ...('applied' in assignment ? { applied: [{ profile: 'shared/base.yaml', version: 'as applied' }] } : {}),
      },
    ]),
  ),
  [profileTagsKey]: { 'shared/base.yaml': 'house', 'web.yaml': 'site' },
};

test('a moved profile stays assigned to every repository and folder, an empty one too, and keeps its tag', async () => {
  const browser = memory({ ...settings, [profileTagsKey]: { 'base.yaml': 'house', 'web.yaml': 'site' } });
  const { profiles, listed } = await openBrowser(browser);

  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();

  expect(listed('base').folder).toBe('shared');
  expect(browser.kept).toEqual(settingsWithBaseMoved);
});

test('a move renames the profile in what the app can read, and keeps the rest as it is', async () => {
  const unreadable = {
    [repositoryFoldersKey]: [{ name: 'Later', profiles: ['web.yaml'] }],
    [repositoryProfilesKey]: { 'lunch/later': { applied } },
    [profileTagsKey]: { 'web.yaml': 7 },
  };
  const browser = memory({
    [repositoryFoldersKey]: [...folders, ...unreadable[repositoryFoldersKey]],
    [repositoryProfilesKey]: { ...assignments, ...unreadable[repositoryProfilesKey] },
    [profileTagsKey]: { 'base.yaml': 'house', ...unreadable[profileTagsKey] },
  });
  const { profiles, listed } = await openBrowser(browser);

  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();

  expect(browser.kept).toEqual({
    [repositoryFoldersKey]: [...settingsWithBaseMoved[repositoryFoldersKey], ...unreadable[repositoryFoldersKey]],
    [repositoryProfilesKey]: {
      ...settingsWithBaseMoved[repositoryProfilesKey],
      ...unreadable[repositoryProfilesKey],
    },
    [profileTagsKey]: { 'shared/base.yaml': 'house', ...unreadable[profileTagsKey] },
  });
});

test('on GitHub, one commit moves the profile and points its assignments at it', async () => {
  const github = onGitHub();
  github.write({
    [settingsFile]: JSON.stringify({ ...settings, [profileTagsKey]: { 'base.yaml': 'house', 'web.yaml': 'site' } }),
  });
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const commits = github.log().length;

  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();

  expect(github.log().slice(0, -commits)).toEqual(['Move profile to folder shared: base']);
  expect(github.files()['profiles/base.yaml']).toBeUndefined();
  expect(github.files()['profiles/shared/base.yaml']).toBe(profileText);
  expect(settingsOn(github)).toEqual(settingsWithBaseMoved);
  expect(profiles.assigneesOf([listed('base')])).toHaveLength(5);
  expect(profiles.sync.value).toMatchObject({ status: 'synced' });
});

test('folders are made, renamed and deleted on GitHub in one commit each, and what they hold stays assigned', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const commits = github.log().length;

  expect(await profiles.createFolder(undefined, 'Later')).toBeUndefined();
  expect(await profiles.createFolder(undefined, 'Apps', [listed('base'), listed('web')])).toBeUndefined();
  expect(await profiles.renameFolder('Apps', 'Services')).toBeUndefined();
  expect(profiles.foldersIn(undefined)).toEqual(['Later', 'Services']);
  expect(profiles.assigneesOf([listed('web')]).map((assignee) => assignee.name)).toEqual([
    'Apps',
    'Other',
    'lunch/docs',
    'lunch/web',
  ]);
  expect(await profiles.deleteFolder('Services')).toBeUndefined();
  expect(await profiles.deleteFolder('Later')).toBeUndefined();

  expect(github.log().slice(0, -commits)).toEqual([
    'Delete profile folder: Later',
    'Delete profile folder: Services',
    'Rename profile folder: Apps to Services',
    'Create profile folder: Apps; move profiles to folder Apps: base, web',
    'Create profile folder: Later',
  ]);
  expect(settingsOn(github)).toEqual(settings);
});

test('on GitHub, an order chosen for a folder is one commit that changes no file and no assignment', async () => {
  const github = onGitHub();
  github.write({ 'profiles/Configs/a.yaml': profileText, 'profiles/Configs/b.yaml': profileText });
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const { [settingsFile]: _settings, ...filesBefore } = github.files();

  expect(await profiles.reorder('Configs', [listed('b'), listed('a')])).toBeUndefined();

  expect(github.log()[0]).toBe('Reorder profile folder: Configs');
  const { [settingsFile]: _changed, ...filesAfter } = github.files();
  expect(filesAfter).toEqual(filesBefore);
  expect(settingsOn(github)).toEqual({
    ...settings,
    'profile-folders': [{ path: 'Configs', order: ['b.yaml', 'a.yaml'] }],
  });

  github.refuseWrites = answered(422, 'Repository rule violations found');
  expect(await profiles.reorder('Configs', undefined)).toMatch(/ruleset/u);
  expect(profiles.orderIn('Configs').chosen?.map((listing) => listing.name)).toEqual(['b', 'a']);
});

test('a move GitHub refuses, or that an unsaved setting in this browser stops, changes nothing', async () => {
  const github = onGitHub();
  const onRepository = await open(github, memory({ 'profiles-source': repositorySource }));
  github.refuseWrites = answered(422, 'Repository rule violations found');

  expect(await onRepository.profiles.createFolder(undefined, 'Apps', [onRepository.listed('base')])).toMatch(
    /ruleset/u,
  );

  expect(settingsOn(github)).toEqual(settings);
  expect(onRepository.listed('base').folder).toBe('');
  expect(onRepository.profiles.foldersIn(undefined)).toEqual([]);

  const browser = memory(settings);
  const inBrowser = await openBrowser(browser);
  browser.refuses = true;
  expect(await inBrowser.profiles.move([inBrowser.listed('base')], 'shared')).toMatch(/couldn't save/u);
  expect(inBrowser.listed('base').folder).toBe('');
  expect(browser.kept).toEqual(settings);
});

test('a move on GitHub keeps what another browser and this one changed meanwhile, under the new paths', async () => {
  const github = onGitHub();
  const { profiles, preferences, assigned, listed } = await open(
    github,
    memory({ 'profiles-source': repositorySource }),
  );
  github.refuseWrites = answered(500, 'GitHub is having a moment');
  expect(await preferences.save('hidden-repositories', () => ['lunch/old'])).toBe(false);
  github.refuseWrites = undefined;
  const theirs = {
    ...settings,
    [repositoryProfilesKey]: { ...assignments, 'lunch/theirs': { profiles: ['base.yaml'] } },
  };
  github.beforeRefUpdate = () => {
    github.write({ [settingsFile]: JSON.stringify(theirs) });
    // Picked from what the page showed before the move landed.
    assigned.setProfiles('lunch/ours', ['base.yaml']);
  };

  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();
  await preferences.reload();
  await preferences.save('hidden-repositories', (hidden) => hidden);

  expect(settingsOn(github)).toEqual({
    ...settingsWithBaseMoved,
    [profileTagsKey]: undefined,
    'hidden-repositories': ['lunch/old'],
    [repositoryProfilesKey]: {
      ...settingsWithBaseMoved[repositoryProfilesKey],
      'lunch/theirs': { profiles: ['shared/base.yaml'] },
      'lunch/ours': { profiles: ['shared/base.yaml'] },
    },
  });
});

test('a profile that an apply still uses stays where it is until the apply is finished', async () => {
  const { profiles, beingApplied, listed } = await openBrowser(memory(settings));
  beingApplied.set('base.yaml', 'lunch/app');

  expect(await profiles.createFolder(undefined, 'shared', [listed('base')])).toMatch(
    /^An apply of lunch\/app isn't finished/u,
  );
  expect(profiles.foldersIn(undefined)).toEqual([]);
  expect(await profiles.move([listed('web')], 'sites')).toBeUndefined();

  beingApplied.clear();
  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();
});

test('what a deleted profile left under a path gives way to the profile that moves there', async () => {
  const old = { profile: 'shared/base.yaml', version: 'of the deleted one' };
  const browser = memory({
    [profileTagsKey]: { 'base.yaml': 'house', 'shared/base.yaml': 'old' },
    [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml'], applied: [old, ...applied] } },
  });
  const { profiles, listed } = await openBrowser(browser);

  expect(await profiles.move([listed('base')], 'shared')).toBeUndefined();

  expect(browser.kept[profileTagsKey]).toEqual({ 'shared/base.yaml': 'house' });
  expect(browser.kept[repositoryProfilesKey]).toEqual({
    'lunch/app': { profiles: ['shared/base.yaml'], applied: [{ profile: 'shared/base.yaml', version: 'as applied' }] },
  });
});

test('a folder emptied by a move or a delete stays until it is deleted', async () => {
  const github = onGitHub();
  github.write({ 'profiles/Configs/tool.yaml': profileText, 'profiles/Old/last.yaml': profileText });
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));

  expect(await profiles.move([listed('tool')], '')).toBeUndefined();
  expect(await profiles.remove([listed('last')])).toBeUndefined();

  expect(github.log().slice(0, 2)).toEqual(['Delete profile: Old/last', 'Take profile out of folder Configs: tool']);
  expect(profiles.foldersIn(undefined)).toEqual(['Configs', 'Old']);
  const later = await open(github, memory({ 'profiles-source': repositorySource }));
  expect(later.profiles.tree.value.folders.map((folder) => [folder.name, folder.empty])).toEqual([
    ['Configs', true],
    ['Old', true],
  ]);
});

test('deleting several assigned profiles at once unassigns them all in the one commit', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const both = [listed('base'), listed('web')];
  const commits = github.log().length;

  expect(await profiles.remove(both, profiles.assigneesOf([listed('base')]))).toMatch(/assignments changed/u);
  expect(await profiles.remove(both, profiles.assigneesOf(both))).toBeUndefined();

  expect(github.log()).toHaveLength(commits + 1);
  expect(github.log()[0]).toMatch(/^Delete profiles: base, web and \d+ more changes\n/u);
  expect(JSON.stringify(settingsOn(github))).not.toMatch(/"profiles":\["/u);
  expect(profiles.listings.value).toEqual([]);
});

test('a profile already deleted on GitHub is still taken off what it was agreed to leave', async () => {
  const github = onGitHub();
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const base = listed('base');
  const agreed = profiles.assigneesOf([base]);
  github.write({ 'profiles/base.yaml': null });
  await profiles.refresh();

  expect(await profiles.remove([base], agreed)).toBeUndefined();

  expect(settingsOn(github)).toEqual(settingsWithoutBase);
});

test('unsaved changes to an assigned profile go with it, as with any other', async () => {
  const { profiles, listed } = await openBrowser(memory(settings));
  await profiles.select(listed('base'));
  const editor = profiles.editor.value;
  const field = editor?.sections.value[0]?.groups[1]?.rows[0]?.field;
  if (editor === undefined || field === undefined) {
    throw new Error('The open profile should have an editor.');
  }
  await editor.set(field, false);

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBeUndefined();

  expect(profiles.unsaved.value.size).toBe(0);
});

test('a delete whose commit landed but whose answer was lost shows what GitHub holds', async () => {
  const github = onGitHub();
  const { profiles, preferences, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  const request = github.request.bind(github);
  github.request = async (method, path, body) => {
    const answer = await request(method, path, body);
    if (method === 'PATCH') {
      github.request = request;
      throw new Error('Failed to fetch');
    }
    return answer;
  };

  expect(await profiles.remove([listed('base')], profiles.assigneesOf([listed('base')]))).toBe('Failed to fetch');

  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['web']);
  expect(preferences.read(repositoryFoldersKey)).toEqual(settingsWithoutBase[repositoryFoldersKey]);
});
