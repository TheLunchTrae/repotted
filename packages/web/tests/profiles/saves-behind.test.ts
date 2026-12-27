import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { type ProfileListing, Profiles } from '../../src/app/profiles/profiles.js';
import { AssignedProfiles } from '../../src/app/repositories/assigned-profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import * as files from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';
import { SlowRepository } from '../support/slow-repository.js';

const kept = { 'profiles-source': { kind: 'repository', repository: 'lunch/config', path: 'profiles' } } as const;
const noWiki = 'repository: { has_wiki: false }\n';
const issues = 'repository: { has_issues: true }\n';

function visit(github: FakeGitRepository, onSignedOut = (): void => undefined): Profiles {
  return new Profiles(
    github,
    { read: (key) => (key === 'profiles-source' ? kept['profiles-source'] : undefined), write: () => undefined },
    onSignedOut,
  );
}

async function opened(): Promise<{ github: SlowRepository; profiles: Profiles }> {
  const github = new SlowRepository();
  github.write({ 'profiles/base.yaml': noWiki });
  const profiles = visit(github);
  await profiles.refresh();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  return { github, profiles };
}

async function importAs(profiles: Profiles, name: string, text = issues): Promise<string | undefined> {
  expect(await profiles.startImport(`${name}.yaml`, text)).toBeUndefined();
  return profiles.saveImport(name, '');
}

async function failToSave(github: SlowRepository, profiles: Profiles, name: string): Promise<void> {
  github.refuse(new Error("GitHub can't be reached."));
  await importAs(profiles, name);
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });
  github.refuse(undefined);
}

function names(profiles: Profiles): string[] {
  return profiles.listings.value.map((listing) => listing.name);
}

async function openedForEditing(): Promise<{ github: SlowRepository; profiles: Profiles }> {
  const { github, profiles } = await opened();
  await profiles.select(profiles.listings.value.find(({ name }) => name === 'base'));
  return { github, profiles };
}

function called(profiles: Profiles, name: string): ProfileListing[] {
  return profiles.listings.value.filter((listing) => listing.name === name);
}

async function saved(profiles: Profiles): Promise<void> {
  await vi.waitFor(
    () => {
      expect(profiles.savesToGitHub.value).toBeUndefined();
    },
    { timeout: 4000 },
  );
}

/** Nothing shows as saving once a sync has ended, though the list and the open profile are only then read again. */
async function savedAndReadAgain(profiles: Profiles): Promise<void> {
  expect(profiles.unsaved.value.size).toBe(0);
  expect(await profiles.saveAll()).toBe('saved');
}

test('imports are listed while GitHub is still answering, and reach it afterwards', async () => {
  const { github, profiles } = await opened();
  github.hold();

  expect(await importAs(profiles, 'service')).toBeUndefined();
  expect(await importAs(profiles, 'site')).toBeUndefined();

  expect(names(profiles)).toEqual(['base', 'service', 'site']);
  expect(profiles.savingToGitHub.value).toBe(true);
  expect(profiles.savesToGitHub.value).toEqual({
    repository: 'lunch/config',
    changes: [
      { file: 'service.yaml', kind: 'create' },
      { file: 'site.yaml', kind: 'create' },
    ],
    problem: undefined,
    conflicts: [],
  });
  expect(Object.keys(github.files())).toEqual(['profiles/base.yaml']);

  github.release();
  await saved(profiles);
  expect(Object.keys(github.files()).sort()).toEqual([
    'profiles/base.yaml',
    'profiles/service.yaml',
    'profiles/site.yaml',
  ]);
});

test("a file whose secrets aren't only names stays here, with why, while the others are saved", async () => {
  const { github, profiles } = await opened();
  const folder = profiles.folder.value;
  await files.writeFile(`${folder}/held.yaml`, 'secrets: [{ name: KEY, value: made-up-value-0123 }]\n');

  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });

  expect(profiles.savesToGitHub.value).toMatchObject({ changes: [{ file: 'held.yaml', kind: 'create' }] });
  expect(profiles.savesToGitHub.value?.problem).toContain("held.yaml wasn't sent to GitHub because of its secrets");
  expect(profiles.savesToGitHub.value?.problem).not.toContain('made-up-value-0123');
  expect(Object.keys(github.files()).sort()).toEqual(['profiles/base.yaml', 'profiles/service.yaml']);
});

test('an import made while a sync brings a profile in loses neither', async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/theirs.yaml': noWiki });
  github.hold();
  const before = github.requests;
  const refreshing = profiles.refresh();
  await vi.waitFor(() => {
    expect(github.requests).toBeGreaterThan(before);
  });

  expect(await importAs(profiles, 'service')).toBeUndefined();
  github.release();
  await refreshing;
  await saved(profiles);

  expect(names(profiles)).toEqual(['base', 'service', 'theirs']);
  expect(Object.keys(github.files()).sort()).toEqual([
    'profiles/base.yaml',
    'profiles/service.yaml',
    'profiles/theirs.yaml',
  ]);
});

test('a save GitHub refuses says why, keeps the import, and goes through when tried again', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));

  expect(await importAs(profiles, 'service')).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBe("GitHub can't be reached.");
  });
  expect(profiles.savingToGitHub.value).toBe(false);
  expect(names(profiles)).toEqual(['base', 'service']);

  github.refuse(undefined);
  await profiles.refresh();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('a change after a failed save shows as saving again, with what failed before', async () => {
  const { github, profiles } = await opened();
  await failToSave(github, profiles, 'service');

  github.hold();
  await importAs(profiles, 'site');
  expect(profiles.savingToGitHub.value).toBe(true);
  expect(profiles.savesToGitHub.value?.changes.map(({ file }) => file)).toEqual(['service.yaml', 'site.yaml']);

  github.release();
  await saved(profiles);
  expect(Object.keys(github.files())).toHaveLength(3);
});

test('what a closed tab had yet to save is listed at once on the next visit, and saved', async () => {
  const { github, profiles } = await opened();
  await failToSave(github, profiles, 'service');

  github.hold();
  const nextVisit = visit(github);
  const refreshing = nextVisit.refresh();
  await vi.waitFor(() => {
    expect(names(nextVisit)).toEqual(['base', 'service']);
  });
  expect(nextVisit.savingToGitHub.value).toBe(true);

  github.release();
  await refreshing;
  expect(nextVisit.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('what waits for the profiles waits past the list an earlier visit left', async () => {
  const { github } = await opened();
  github.write({ 'profiles/repositories/lunch/app.yaml': 'apply_to: lunch/app\nrepository: { has_wiki: true }\n' });
  github.hold();
  const profiles = visit(github);
  let isKnown = false;
  const known = profiles.firstListing.then(() => {
    isKnown = true;
  });
  const refreshed = profiles.refresh();
  await vi.waitFor(() => {
    expect(names(profiles)).toEqual(['base']);
  });
  await new Promise((resolve) => setTimeout(resolve));
  expect(isKnown).toBe(false);
  expect([profiles.hasList.value, profiles.listed.value]).toEqual([true, false]);

  github.release();
  await known;
  expect(profiles.listed.value).toBe(true);
  expect(names(profiles)).toEqual(['base', 'app']);
  await refreshed;
});

test('a name another browser took meanwhile is a choice between the two, and replaces neither before it', async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/service.yaml': noWiki });

  expect(await importAs(profiles, 'service')).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.conflicts).toEqual(['service.yaml']);
  });
  expect(profiles.savesToGitHub.value?.changes).toEqual([]);
  expect(profiles.savingToGitHub.value).toBe(false);
  expect(github.files()['profiles/service.yaml']).toBe(noWiki);
  expect(await files.readFile(`${profiles.folder.value}/service.yaml`, 'utf8')).toBe(issues);

  await profiles.keep('local');
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('a profile deleted right after it is imported waits for the save, and leaves GitHub without it', async () => {
  const { github, profiles } = await opened();
  await importAs(profiles, 'service');
  const service = profiles.listings.value.find((listing) => listing.name === 'service')!;

  expect(await profiles.remove([service])).toBeUndefined();

  expect(names(profiles)).toEqual(['base']);
  expect(Object.keys(github.files())).toEqual(['profiles/base.yaml']);
  expect(profiles.savesToGitHub.value).toBeUndefined();
});

test('a save behind an open profile that brings nothing in keeps what is selected in it', async () => {
  const { github, profiles } = await opened();
  await profiles.create({ name: 'mine', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  await saved(profiles);
  const loading = vi.spyOn(profiles.editor.value!, 'load');

  github.hold();
  await importAs(profiles, 'service');
  const loadsBeforeTheSync = loading.mock.calls.length;
  github.release();
  await savedAndReadAgain(profiles);

  expect(loading.mock.calls.length).toBe(loadsBeforeTheSync);
});

test('a save behind an open profile keeps what is selected in it while another file is held back for its secrets', async () => {
  const { profiles } = await opened();
  await profiles.create({ name: 'mine', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  await saved(profiles);
  await files.writeFile(`${profiles.folder.value}/held.yaml`, 'secrets: [{ name: KEY, value: made-up-value-0123 }]\n');
  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });
  const loading = vi.spyOn(profiles.editor.value!, 'load');

  await importAs(profiles, 'site');
  const loadsBeforeTheSync = loading.mock.calls.length;
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'held.yaml', kind: 'create' }]);
  });
  expect(await profiles.saveAll()).toBe('unsynced');

  expect(loading.mock.calls.length).toBe(loadsBeforeTheSync);
});

const production = 'kind: environment\nenvironments: [{ name: production, wait_timer: 15 }]\n';
const usesProduction = [
  'references: { environments: [../definitions/environment/production.yaml] }',
  'repository: { has_issues: true }',
  'bundled:',
  '  ../definitions/environment/production.yaml:',
  '    kind: environment',
  '    environments: [{ name: production, wait_timer: 15 }]',
  '',
].join('\n');

test('the profile just deleted can be imported again, though the sync after the delete failed', async () => {
  const { github, profiles } = await opened();
  await importAs(profiles, 'service');
  await saved(profiles);
  github.loseConnectionAfterNextCommit = true;
  await profiles.remove(profiles.listings.value.filter((listing) => listing.name === 'service'));
  expect(github.files()['profiles/service.yaml']).toBeUndefined();
  expect(profiles.sync.value.status).toBe('failed');

  github.refuse(undefined);
  await importAs(profiles, 'service');
  expect(profiles.savingToGitHub.value).toBe(true);
  await saved(profiles);
  expect(names(profiles)).toEqual(['base', 'service']);
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('an import that uses the definition already here keeps it when GitHub lost it meanwhile', async () => {
  const { github, profiles } = await opened();
  const definition = 'profiles/definitions/environment/production.yaml';
  github.write({ [definition]: production });
  await profiles.refresh();
  await profiles.startImport('service.yaml', usesProduction);
  await profiles.chooseImport('reusable');
  expect(profiles.importing.value?.staged?.definitions[0]?.state).toBe('same');
  github.write({ [definition]: null });

  expect(await profiles.saveImport('service', '')).toBeUndefined();
  await saved(profiles);

  expect(names(profiles).sort()).toEqual(['base', 'production', 'service']);
  expect(profiles.listings.value.map((listing) => listing.problem)).toEqual([null, null, null]);
  expect(github.files()[definition]).toBe(production);
});

test('an import that uses the definition already here saves only itself, and takes an edit made to it on GitHub', async () => {
  const { github, profiles } = await opened();
  const definition = 'profiles/definitions/environment/production.yaml';
  github.write({ [definition]: production });
  await profiles.refresh();
  await profiles.startImport('service.yaml', usesProduction);
  await profiles.chooseImport('reusable');
  const edited = production.replace('15', '30');
  github.write({ [definition]: edited });
  github.hold();

  await profiles.saveImport('service', '');
  expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'service.yaml', kind: 'create' }]);
  github.release();
  await saved(profiles);

  expect(profiles.conflicts.value).toEqual([]);
  expect(github.files()[definition]).toBe(edited);
});

test('a profile moved can be imported again under its old name, though the sync after the move failed', async () => {
  const { github, profiles } = await opened();
  await importAs(profiles, 'service');
  await saved(profiles);
  github.loseConnectionAfterNextCommit = true;
  expect(await profiles.move(called(profiles, 'service'), 'apps')).toBeUndefined();
  expect(profiles.sync.value.status).toBe('failed');
  expect(profiles.savesToGitHub.value).toBeUndefined();

  expect(await importAs(profiles, 'service', noWiki)).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });

  github.refuse(undefined);
  await profiles.refresh();
  expect(profiles.conflicts.value).toEqual([]);
  expect(github.files()['profiles/service.yaml']).toBe(noWiki);
  expect(github.files()['profiles/apps/service.yaml']).toBe(issues);
});

async function openedWithFolder(): Promise<{
  github: SlowRepository;
  profiles: Profiles;
  folders: () => unknown;
}> {
  const github = new SlowRepository();
  github.write({ 'profiles/base.yaml': noWiki });
  const profiles = visit(github);
  const preferences = new SharedPreferences(
    github,
    { read: (key) => (key === 'profiles-source' ? kept['profiles-source'] : undefined), write: () => true },
    () => undefined,
  );
  profiles.trackUse(
    new AssignedProfiles(preferences, new RepositoryProfiles(preferences, profiles), { unfinishedWith: () => [] }),
  );
  await preferences.use(profiles.source.value);
  await profiles.refresh();
  expect(await profiles.createFolder(undefined, 'apps')).toBeUndefined();
  return {
    github,
    profiles,
    folders: () => preferences.read('profile-folders'),
  };
}

test.each([
  {
    change: 'renamed',
    work: (profiles: Profiles) => profiles.renameFolder('apps', 'services'),
    shown: ['services'],
    savedFolders: [{ path: 'services' }],
    file: 'profiles/services/service.yaml',
  },
  {
    change: 'deleted',
    work: (profiles: Profiles) => profiles.deleteFolder('apps'),
    shown: [],
    savedFolders: undefined,
    file: 'profiles/service.yaml',
  },
])(
  'a folder $change while an import into it is being saved takes the import along once it is',
  async ({ work, shown, savedFolders, file }) => {
    const { github, profiles, folders } = await openedWithFolder();
    github.hold();
    expect(await profiles.startImport('service.yaml', issues)).toBeUndefined();
    expect(await profiles.saveImport('service', 'apps')).toBeUndefined();
    expect(profiles.savingToGitHub.value).toBe(true);

    const changing = work(profiles);
    github.release();

    expect(await changing).toBeUndefined();
    expect(profiles.savesToGitHub.value).toBeUndefined();
    expect(profiles.foldersIn(undefined)).toEqual(shown);
    expect(folders()).toEqual(savedFolders);
    expect(Object.keys(github.files()).filter((name) => name.endsWith('.yaml'))).toEqual(
      ['profiles/base.yaml', file].sort(),
    );
    expect(github.files()[file]).toBe(issues);
  },
);

test('a folder whose import GitHub refused stays as it is, import included, until GitHub takes both', async () => {
  const { github, profiles } = await openedWithFolder();
  github.refuse(new Error('Refused.'), 'PATCH');
  await profiles.startImport('service.yaml', issues);
  await profiles.saveImport('service', 'apps');

  expect(await profiles.renameFolder('apps', 'services')).toBe('Refused.');
  expect(await profiles.deleteFolder('apps')).toBe('Refused.');
  expect(profiles.foldersIn(undefined)).toEqual(['apps']);
  expect(profiles.savesToGitHub.value).toMatchObject({
    changes: [{ file: 'apps/service.yaml', kind: 'create' }],
    problem: 'Refused.',
  });

  github.refuse(undefined);
  expect(await profiles.renameFolder('apps', 'services')).toBeUndefined();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/services/service.yaml']).toBe(issues);
  expect(github.files()['profiles/apps/service.yaml']).toBeUndefined();
});

test('an import saved while its folder is being renamed is still listed and saved, in the folder it named', async () => {
  const { github, profiles } = await openedWithFolder();
  await profiles.startImport('service.yaml', issues);
  let saving: Promise<string | undefined> | undefined;
  github.beforeAnsweringNextCommit = async () => {
    saving = profiles.saveImport('service', 'apps');
    await new Promise((resolve) => setTimeout(resolve));
  };

  expect(await profiles.renameFolder('apps', 'services')).toBeUndefined();
  expect(saving).toBeDefined();
  expect(await saving).toBeUndefined();
  await saved(profiles);
  expect(names(profiles)).toEqual(['base', 'service']);
  expect(profiles.foldersIn(undefined)).toEqual(['apps', 'services']);
  expect(github.files()['profiles/apps/service.yaml']).toBe(issues);
});

test('a definition that a second import uses before its own save ends outlasts a delete on GitHub', async () => {
  const { github, profiles } = await opened();
  const definition = 'profiles/definitions/environment/production.yaml';
  await profiles.startImport('first.yaml', usesProduction);
  await profiles.chooseImport('reusable');
  github.beforeAnsweringNextCommit = async () => {
    await profiles.startImport('second.yaml', usesProduction);
    await profiles.chooseImport('reusable');
    await profiles.saveImport('second', '');
    github.write({ [definition]: null });
  };
  await profiles.saveImport('first', '');
  await vi.waitFor(() => {
    expect(github.files()['profiles/second.yaml']).toBeDefined();
  });
  await saved(profiles);

  expect(github.files()[definition]).toContain('wait_timer: 15');
  expect(profiles.listings.value.map((listing) => listing.problem)).toEqual([null, null, null, null]);
});

test('a repository that can not be connected leaves the list as the sync before it left the profiles', async () => {
  const { github, profiles } = await opened();
  await failToSave(github, profiles, 'service');
  github.write({ 'profiles/theirs.yaml': noWiki });

  expect(await profiles.connect('no-owner', '', false)).toBeDefined();
  expect(names(profiles)).toEqual(['base', 'service', 'theirs']);
});

test('an import is staged while a sync still waits for GitHub', async () => {
  const { github, profiles } = await opened();
  await profiles.startImport('service.yaml', usesProduction);
  github.hold();
  const refreshing = profiles.refresh();
  expect(await profiles.chooseImport('reusable')).toBeUndefined();
  expect(profiles.importing.value?.staged?.definitions[0]?.state).toBe('new');
  github.release();
  await refreshing;
});

test('what other work sends to GitHub is no longer shown as saving', async () => {
  const { github, profiles } = await opened();
  await failToSave(github, profiles, 'service');
  await profiles.refresh();
  expect(profiles.savesToGitHub.value).toBeUndefined();

  await failToSave(github, profiles, 'site');
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/site.yaml']).toBe(issues);
});

test('a commit GitHub refuses leaves only what was made here not saved', async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/theirs.yaml': noWiki });
  github.refuse(new Error('A ruleset refuses the commit.'), 'PATCH');
  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBe('A ruleset refuses the commit.');
    expect(names(profiles)).toEqual(['base', 'service', 'theirs']);
  });
  expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'service.yaml', kind: 'create' }]);
});

test('moving the profiles elsewhere saves what is still to save first', async () => {
  const { github, profiles } = await opened();
  github.hold();
  const refreshing = profiles.refresh();
  const moving = profiles.keepInBrowser();
  await importAs(profiles, 'service');
  github.release();
  await refreshing;
  await moving;

  expect(profiles.source.value.kind).toBe('browser');
  expect(github.files()['profiles/service.yaml']).toBe(issues);
  expect(profiles.markProblem.value ?? '').not.toContain('never received');
});

test('moving the profiles elsewhere names what the repository never received', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await importAs(profiles, 'service');
  await profiles.keepInBrowser();

  expect(profiles.source.value.kind).toBe('browser');
  expect(profiles.markProblem.value).toContain(
    'lunch/config never received 1 change made here: service. This browser keeps it and tries again when you use that repository again.',
  );
});

test("a repository's own settings that GitHub never received are named as such", async () => {
  const { github, profiles } = await opened();
  await profiles.openOwnSettings('lunch/app', `${profiles.folder.value}/repositories/lunch/app.yaml`, () => []);
  await profiles.ownSettingsEditor('lunch/app')!.set(field('repository.has_wiki'), true);
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.saveOwnSettings('lunch/app');

  expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'repositories/lunch/app.yaml', kind: 'create' }]);
  await profiles.keepInBrowser();
  expect(profiles.markProblem.value).toContain("lunch/app's own settings");
});

test('a save ends while GitHub is still answering, and what changed there meanwhile is kept with it', async () => {
  const { github, profiles } = await openedForEditing();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false, has_issues: true }\n' });
  github.hold();
  await profiles.editor.value!.set(field('repository.has_projects'), false);

  await profiles.save();

  expect(profiles.editor.value?.dirty.value).toBe(false);
  expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'base.yaml', kind: 'update' }]);
  expect(profiles.savingToGitHub.value).toBe(true);

  github.release();
  await savedAndReadAgain(profiles);
  expect(profiles.savesToGitHub.value).toBeUndefined();
  const joined = 'repository: { has_wiki: false, has_issues: true, has_projects: false }\n';
  expect(github.files()['profiles/base.yaml']).toBe(joined);
  expect(profiles.opened.value?.text).toBe(joined);
  expect(profiles.conflicts.value).toEqual([]);
});

test('changes made while a save is on its way stay unsaved, and are saved after it', async () => {
  const { github, profiles } = await openedForEditing();
  github.hold();
  await profiles.editor.value!.set(field('repository.has_projects'), false);
  await profiles.save();
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  github.release();
  await saved(profiles);
  expect(profiles.editor.value?.dirty.value).toBe(true);

  await profiles.save();
  await saved(profiles);
  expect(github.files()['profiles/base.yaml']).toBe(
    'repository: { has_wiki: false, has_projects: false, has_issues: true }\n',
  );
});

test('the same setting saved here and on GitHub is a choice between the two', async () => {
  const { github, profiles } = await openedForEditing();
  const theirs = 'repository: { has_wiki: false, description: Theirs, has_issues: true }\n';
  github.write({ 'profiles/base.yaml': theirs });
  await profiles.editor.value!.set(field('repository.description'), 'Ours');
  await profiles.save();
  await vi.waitFor(() => {
    expect(profiles.conflicts.value).toEqual(['base.yaml']);
  });
  expect(github.files()['profiles/base.yaml']).toBe(theirs);

  await profiles.keep('local');
  expect(github.files()['profiles/base.yaml']).toBe(
    'repository: { has_wiki: false, description: Ours, has_issues: true }\n',
  );
});

test.each([
  ['local', 'Ours'],
  ['remote', 'Theirs'],
] as const)('a choice for the %s version that GitHub refuses waits as a change to save', async (side, chosen) => {
  const { github, profiles } = await openedForEditing();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false, description: Theirs }\n' });
  await profiles.editor.value!.set(field('repository.description'), 'Ours');
  await profiles.editor.value!.set(field('repository.has_projects'), false);
  await profiles.save();
  await vi.waitFor(() => {
    expect(profiles.conflicts.value).toEqual(['base.yaml']);
  });
  github.refuse(new Error("GitHub can't be reached."), 'PATCH');
  await profiles.keep(side);
  expect(profiles.conflicts.value).toEqual([]);
  expect(profiles.savesToGitHub.value).toMatchObject({
    changes: [{ file: 'base.yaml', kind: 'update' }],
    problem: "GitHub can't be reached.",
  });

  github.refuse(undefined);
  await profiles.refresh();
  expect(github.files()['profiles/base.yaml']).toBe(
    `repository: { has_wiki: false, description: ${chosen}, has_projects: false }\n`,
  );
});

test("GitHub's version, chosen for a whole file, is no longer asked about when another change is refused", async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/service.yaml': noWiki });
  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.conflicts.value).toEqual(['service.yaml']);
  });
  github.refuse(new Error("GitHub can't be reached."), 'PATCH');
  await importAs(profiles, 'site');
  await profiles.keep('remote');

  expect(profiles.conflicts.value).toEqual([]);
  expect(profiles.savesToGitHub.value?.changes).toEqual([{ file: 'site.yaml', kind: 'create' }]);
  expect(await files.readFile(`${profiles.folder.value}/service.yaml`, 'utf8')).toBe(noWiki);
});

test("a repository's first own settings, saved here and on GitHub, are joined", async () => {
  const { github, profiles } = await opened();
  await profiles.openOwnSettings('lunch/app', `${profiles.folder.value}/repositories/lunch/app.yaml`, () => []);
  await profiles.ownSettingsEditor('lunch/app')!.set(field('repository.has_wiki'), true);
  github.write({
    'profiles/repositories/lunch/app.yaml': 'kind: repository\napply_to: lunch/app\nrepository:\n  has_issues: true\n',
  });
  await profiles.saveOwnSettings('lunch/app');
  await saved(profiles);
  expect(github.files()['profiles/repositories/lunch/app.yaml']).toBe(
    'kind: repository\napply_to: lunch/app\nrepository:\n  has_issues: true\n  has_wiki: true\n',
  );
});

test('a save GitHub refuses keeps the change here, and a reload saves it', async () => {
  const { github, profiles } = await openedForEditing();
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.editor.value!.set(field('repository.has_projects'), false);
  await profiles.save();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBe("GitHub can't be reached.");
  });
  expect(profiles.editor.value?.saveError.value).toBeUndefined();

  github.refuse(undefined);
  await visit(github).refresh();
  expect(github.files()['profiles/base.yaml']).toContain('has_projects: false');
});

test('profiles kept in the browser alone are saved nowhere else', async () => {
  const profiles = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await profiles.refresh();
  expect(await importAs(profiles, 'service')).toBeUndefined();
  expect(profiles.sync.value).toEqual({ status: 'none' });
  expect(profiles.savesToGitHub.value).toBeUndefined();
});

test.each(['local', 'remote'] as const)(
  'a choice for the %s version leaves a conflict that shows only after it was made',
  async (side) => {
    const { github, profiles } = await opened();
    await importAs(profiles, 'site');
    await saved(profiles);
    const change = async (name: string): Promise<void> => {
      github.write({ [`profiles/${name}.yaml`]: 'repository: { description: Theirs }\n' });
      await profiles.select(called(profiles, name)[0]);
      await profiles.editor.value!.set(field('repository.description'), 'Ours');
      await profiles.save();
    };
    await change('base');
    await vi.waitFor(() => {
      expect(profiles.conflicts.value).toEqual(['base.yaml']);
    });
    github.hold();
    await change('site');

    const settling = profiles.keep(side);
    github.release();
    await settling;

    expect(profiles.conflicts.value).toEqual(['site.yaml']);
    expect(github.files()['profiles/site.yaml']).toContain('Theirs');
    expect(await files.readFile(called(profiles, 'site')[0]!.file, 'utf8')).toContain('Ours');
  },
);

test('a copy keeps the definition it uses when GitHub lost it and the original meanwhile', async () => {
  const { github, profiles } = await opened();
  const definition = 'profiles/definitions/environment/production.yaml';
  const original = 'profiles/service.yaml';
  github.write({
    [definition]: production,
    [original]: 'references: { environments: [definitions/environment/production.yaml] }\n',
  });
  await profiles.refresh();
  github.write({ [definition]: null, [original]: null });
  const [source] = called(profiles, 'service');

  expect(
    await profiles.create({
      name: 'copy',
      folder: '',
      start: { kind: 'duplicate', source: source! },
      ownerType: undefined,
    }),
  ).toBeUndefined();
  await savedAndReadAgain(profiles);

  expect(github.files()[definition]).toBe(production);
  expect(github.files()[original]).toBeUndefined();
  expect(profiles.listings.value.map((listing) => listing.problem)).toEqual([null, null, null]);
});

test('a name that a sync under way has just brought in is taken, in any case', async () => {
  const { github, profiles } = await openedForEditing();
  await profiles.editor.value!.set(field('repository.has_projects'), true);
  github.write({ 'profiles/Web.yaml': noWiki });
  let answer: string | undefined;
  github.beforeNextCommit = async () => {
    answer = await profiles.create({ name: 'web', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  };

  await profiles.save();
  await saved(profiles);

  expect(answer).toBe('Web.yaml is already in the profiles folder.');
  await profiles.refresh();
  expect(profiles.sync.value.status).toBe('synced');
  expect(names(profiles)).toEqual(['Web', 'base']);
});

test('choosing the repository in use while GitHub is out of reach keeps what was made before its first sync', async () => {
  const github = new SlowRepository();
  github.refuse(new Error("GitHub can't be reached."));
  const profiles = visit(github);
  await profiles.refresh();
  await profiles.create({ name: 'mine', folder: '', start: { kind: 'empty' }, ownerType: undefined });

  expect(await profiles.connect('lunch/config', 'profiles', false)).toBe("GitHub can't be reached.");
  await profiles.refresh();
  expect(names(profiles)).toEqual(['mine']);

  await profiles.keepInBrowser();
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBe("GitHub can't be reached.");
  github.refuse(undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  expect(names(profiles)).toEqual(['mine']);
});

test('going back to a repository joins what was changed here and there, as any sync does', async () => {
  const { github, profiles } = await openedForEditing();
  // Marks the repository, which would otherwise sync a second time.
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  await profiles.select(called(profiles, 'base')[0]);
  await profiles.editor.value!.set(field('repository.has_projects'), false);
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.save();
  await profiles.keepInBrowser();
  github.refuse(undefined);
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false, has_issues: true }\n' });

  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();

  expect(profiles.conflicts.value).toEqual([]);
  expect(github.files()['profiles/base.yaml']).toBe(
    'repository: { has_wiki: false, has_issues: true, has_projects: false }\n',
  );
});
