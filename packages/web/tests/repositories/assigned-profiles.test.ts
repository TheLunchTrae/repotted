import { afterEach, expect, test } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered } from '../../../core/tests/support/fake-github.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import type { BrowserPreferences } from '../../src/app/preferences/preferences.js';
import { preferencesFile, SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { type ProfileListing, Profiles, type ProfilesSource } from '../../src/app/profiles/profiles.js';
import { AssignedProfiles } from '../../src/app/repositories/assigned-profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { mkdir, rm, writeFile } from '../../src/engine/files.js';

afterEach(async () => {
  await rm('/', { recursive: true });
});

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

function memory(
  start: Record<string, unknown>,
): BrowserPreferences & { readonly kept: Record<string, unknown>; refuses: boolean } {
  const kept = { ...start };
  return {
    kept,
    refuses: false,
    read: (key) => kept[key],
    write(key, value) {
      if (!this.refuses) {
        kept[key] = value;
      }
      return !this.refuses;
    },
  };
}

interface Opened {
  readonly profiles: Profiles;
  readonly preferences: SharedPreferences;
  readonly listed: (name: string) => ProfileListing;
}

async function open(github: FakeGitRepository, browser: BrowserPreferences): Promise<Opened> {
  const profiles = new Profiles(github, browser, () => undefined);
  const preferences = new SharedPreferences(github, browser, () => undefined);
  profiles.trackUse(new AssignedProfiles(preferences, new RepositoryProfiles(preferences, profiles)));
  await preferences.use(profiles.source.value);
  await profiles.refresh();
  return {
    profiles,
    preferences,
    listed: (name) => {
      const found = profiles.listings.value.find((listing) => listing.name === name);
      if (found === undefined) {
        throw new Error(`${name} should be listed.`);
      }
      return found;
    },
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
  await mkdir('/profiles/browser', { recursive: true });
  await writeFile('/profiles/browser/base.yaml', profileText);
  await writeFile('/profiles/browser/web.yaml', profileText);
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

test('a move is still refused while a repository uses the profile', async () => {
  const { profiles, listed } = await openBrowser(memory(settings));

  expect(await profiles.move([listed('base')], 'moved')).toContain('lunch/app');

  expect(listed('base').folder).toBe('');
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

test('an assignment this page has not read, or could not read, refuses the delete and shows', async () => {
  const github = onGitHub();
  github.write({ [settingsFile]: '{}' });
  const { profiles, listed } = await open(github, memory({ 'profiles-source': repositorySource }));
  expect(profiles.assigneesOf([listed('base')])).toEqual([]);
  github.write({ [settingsFile]: JSON.stringify(settings) });

  expect(await profiles.remove([listed('base')])).toMatch(/assignments changed/u);

  expect(github.files()['profiles/base.yaml']).toBe(profileText);
  expect(profiles.assigneesOf([listed('base')])).toHaveLength(5);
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
