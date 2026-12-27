import { signal } from '@preact/signals';
import { listProfiles, ownSettingsPath } from '@repotted/core';
import { describe, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { FakeFleet, FakeGitHub, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { Apply, type ApplyState } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { reviewAssignedProfiles } from '../../src/app/repositories/profile-reviews.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { readFile, rm, writeFile } from '../../src/engine/files.js';
import { statusSentence } from '../../src/views/repositories/repository-profiles.js';
import { memory, store } from '../support/preferences.js';
import { field, row } from '../support/profile-editor.js';
import { writeFiles } from '../support/profile-files.js';

const folder = '/profiles';
const place = 'repositories/lunch/app.yaml';
const lockdown = `actions:
  allowed_actions: selected
  selected_actions: { patterns_allowed: ['jdx/mise-action@*'] }
`;
const geode = `kind: repository
apply_to: lunch/app
actions:
  selected_actions: { additional_patterns_allowed: ['octo/build@*'] }
`;

async function using(texts: Readonly<Record<string, string>>, start?: Record<string, unknown>) {
  const listings = signal<Awaited<ReturnType<typeof listProfiles>>>([]);
  const write = async (more: Readonly<Record<string, string>>): Promise<void> => {
    await writeFiles(more, folder);
    listings.value = await listProfiles(folder);
  };
  await write(texts);
  const listed = signal(true);
  const preferences = store(start);
  const assignments = new RepositoryProfiles(preferences, { listings, listed, folder: signal(folder) });
  await assignments.check();
  return { assignments, preferences, listed, write };
}

const profileFile = (name: string) => ({ file: `${folder}/${name}`, name, folder });

describe('own settings among what a repository uses', () => {
  test('come last, after its folder and its own profiles, whatever the case of its name', async () => {
    const { assignments } = await using(
      { 'base.yaml': '', 'web.yaml': '', [place]: geode.replace('lunch/app', 'Lunch/App') },
      {
        [repositoryFoldersKey]: [{ name: 'Apps', repositories: ['lunch/app'], profiles: ['base.yaml'] }],
        [repositoryProfilesKey]: { 'lunch/app': { profiles: ['web.yaml'] } },
      },
    );

    expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml', 'web.yaml', place]);
    expect(assignments.profilesUnderOwnSettingsOf('lunch/app')).toEqual(['base.yaml', 'web.yaml']);
    expect(assignments.profilesOf('lunch/api')).toEqual([]);
    expect(assignments.tagOf(place)).toBe('own');
    expect([...assignments.tags.value.keys()]).toEqual(['base.yaml', 'web.yaml']);
    expect(assignments.repositoriesWithProfiles.value).toEqual(['lunch/app']);
  });

  test('stop an apply when their file is broken, rather than being passed over', async () => {
    const { assignments } = await using({ [place]: 'kind: repository\napply_to: [\n' });

    expect(assignments.status('lunch/app')).toEqual({ kind: 'missing', missing: [], unreadable: [place] });
    expect(statusSentence(assignments.status('lunch/app'), assignments)).toContain("Own settings can't be read");
  });

  test('stop an apply when the repository they name and their place differ, for both', async () => {
    const { assignments } = await using(
      { 'base.yaml': '', [place]: geode.replace('lunch/app', 'lunch/ap') },
      { [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml'] } } },
    );

    expect(assignments.status('lunch/app')).toEqual({ kind: 'missing', missing: [], unreadable: [place] });
    expect(assignments.status('lunch/ap')).toMatchObject({ kind: 'missing', unreadable: [place] });
    expect(assignments.problemOf(place)).toBe(
      `${place} holds the own settings of lunch/ap, so it must be at repositories/lunch/ap.yaml`,
    );
    expect(assignments.ownSettingsFileOf('lunch/ap')).toBe(`${folder}/repositories/lunch/ap.yaml`);
  });

  test('stop an apply when they are in a profile of its list, and are edited in their place', async () => {
    const { assignments } = await using(
      { 'app.yaml': geode, 'web.yaml': '' },
      { [repositoryProfilesKey]: { 'lunch/app': { profiles: ['app.yaml', 'web.yaml'] } } },
    );

    expect(assignments.profilesOf('lunch/app')).toEqual(['web.yaml', 'app.yaml']);
    expect(assignments.status('lunch/app')).toEqual({ kind: 'missing', missing: [], unreadable: ['app.yaml'] });
    expect(assignments.editableOwnSettingsOf('lunch/app')).toBeUndefined();
    expect(assignments.ownSettingsFileOf('lunch/app')).toBe(`${folder}/${place}`);
  });

  test('are waited for while the profiles are not listed yet', async () => {
    const { assignments, listed } = await using({ [place]: geode });
    listed.value = false;

    expect(assignments.status('lunch/app')).toEqual({ kind: 'checking' });
  });

  test('apply alone with full ownership, are recorded, and count as changed after an edit', async () => {
    const github = new FakeGitHub({
      rulesets: [liveRuleset(1, 'Mine'), liveRuleset(2, 'Stray')],
    });
    const mine =
      'kind: repository\napply_to: lunch/app\nrulesets: [{ name: Mine, target: branch, enforcement: active, bypass_actors: [], rules: [{ type: deletion }] }]\n';
    const { assignments, write } = await using({ [place]: mine });
    assignments.setProfiles('lunch/app', [], ['rulesets']);
    const apply = new Apply(github, () => undefined, undefined, assignments);

    await apply.startReview('lunch/app', [`${folder}/${place}`]);
    const reviewed = apply.state.value;
    expect(reviewed).toMatchObject({ kind: 'reviewed', profileNames: ['Own settings'], assignment: { kind: 'own' } });
    expect(reviewed.kind === 'reviewed' ? reviewed.plan.changes.map((change) => change.target) : []).toEqual(['Stray']);
    await apply.apply();
    expect(github.state.rulesets.map((ruleset) => ruleset.name)).toEqual(['Mine']);
    expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

    await write({ [place]: `${mine}repository: { has_wiki: false }\n` });
    await assignments.check();
    expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', changed: [place] });
    expect(statusSentence(assignments.status('lunch/app'), assignments)).toBe(
      'Own settings changed since the last apply.',
    );
  });

  test('keep their record without a list of profiles', async () => {
    const { assignments, preferences } = await using({ [place]: geode });

    await assignments.recordApplied('lunch/app', [{ profile: place, version: 'one' }]);
    assignments.setProfiles('lunch/app', []);

    expect(preferences.read(repositoryProfilesKey)).toEqual({
      'lunch/app': { profiles: [], applied: [{ profile: place, version: 'one' }] },
    });
  });
});

test('an apply names its profiles the same way from its start to its end or failure', async () => {
  const github = new FakeGitHub();
  const { assignments, write } = await using({
    'Apps/Releases.yaml': lockdown,
    'Personal/Releases.yaml': 'repository: { has_wiki: false }\n',
    [place]: geode,
  });
  assignments.setProfiles('lunch/app', ['Apps/Releases.yaml', 'Personal/Releases.yaml']);
  const apply = new Apply(github, () => undefined, undefined, assignments);
  const batch = new BatchApply(github, () => undefined, assignments);
  const seen: (readonly [ApplyState['kind'], readonly string[]])[] = [];
  apply.state.subscribe((state) => {
    if (state.kind !== 'idle') {
      seen.push([state.kind, state.profileNames]);
    }
  });
  const names = ['Apps/Releases', 'Personal/Releases', 'Own settings'];

  await reviewAssignedProfiles(['lunch/app'], assignments, apply, batch).work;
  await write({ [place]: 'repository: [' });
  await assignments.check();
  await reviewAssignedProfiles(['lunch/app'], assignments, apply, batch).work;

  expect(seen).toEqual([
    ['reviewing', names],
    ['reviewed', names],
    ['reviewing', names],
    ['failed', names],
  ]);
});

describe('a profile picked for a repository with own settings', () => {
  test('applies under them and is added before them', async () => {
    const github = new FakeGitHub();
    const { assignments } = await using({ 'Lockdown.yaml': lockdown, [place]: geode });
    const apply = new Apply(github, () => undefined, undefined, assignments);

    await apply.start('lunch/app', profileFile('Lockdown.yaml'));
    await apply.review();
    const reviewed = apply.state.value;
    expect(reviewed).toMatchObject({
      profileNames: ['Lockdown', 'Own settings'],
      assignment: { kind: 'add', profileName: 'Lockdown', recordsVersions: true },
    });
    const rows = reviewed.kind === 'reviewed' ? reviewed.sections.flatMap((section) => section.rows) : [];
    expect(rows.map((row) => [row.label, row.wanted, row.ownSetting === true])).toEqual([
      ['Allowed actions', 'Selected', false],
      ['Allowed action patterns', 'jdx/mise-action@*, octo/build@*', true],
    ]);
    await apply.apply();
    await assignments.check();

    expect(assignments.profilesOf('lunch/app')).toEqual(['Lockdown.yaml', place]);
    expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

    await apply.start('lunch/app', profileFile('Lockdown.yaml'));
    await apply.review();
    expect(apply.state.value).toMatchObject({ kind: 'reviewed', assignment: { kind: 'own' } });
  });

  test('takes the edits of the apply, which own settings alone cannot', async () => {
    const { assignments } = await using({ 'Lockdown.yaml': lockdown, [place]: geode });
    const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

    await apply.start('lunch/app', profileFile('Lockdown.yaml'));
    const field = row(apply.editor.value, 'repository.has_wiki')?.field;
    expect(apply.state.value).toMatchObject({ kind: 'editing', hasProfileToSaveTo: true });
    if (field === undefined) {
      throw new Error('The editor has no row for the wiki');
    }
    await apply.editor.value?.set(field, false);
    await apply.saveToProfile();
    expect(apply.editError.value).toBeUndefined();
    expect(await readFile(`${folder}/Lockdown.yaml`, 'utf8')).toContain('has_wiki: false');

    const alone = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);
    await alone.start('lunch/app', profileFile(place));
    expect(alone.state.value).toMatchObject({ kind: 'editing', hasProfileToSaveTo: false });
  });

  test('has no profile to save to with shared variables alone, wherever they are kept', async () => {
    const { assignments } = await using({
      'shared/REGION.yaml': 'kind: variable\nvariables: [{ name: REGION, value: eu }]\n',
    });
    const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

    await apply.start('lunch/app', profileFile('shared/REGION.yaml'));
    expect(apply.state.value).toMatchObject({ kind: 'editing', hasProfileToSaveTo: false });
  });

  test('is refused, alone or in a batch, while the own settings cannot be read', async () => {
    const { assignments } = await using({ 'Lockdown.yaml': lockdown, 'app.yaml': geode });
    const github = new FakeGitHub({}, 'lunch/app');
    const problem = 'app.yaml holds the own settings of lunch/app, so it must be at repositories/lunch/app.yaml';

    const apply = new Apply(github, () => undefined, undefined, assignments);
    await apply.start('lunch/app', profileFile('Lockdown.yaml'));
    expect(apply.state.value).toMatchObject({ kind: 'failed' });
    expect(JSON.stringify(apply.state.value)).toContain(problem);
    const batch = new BatchApply(new FakeFleet([github]), () => undefined, assignments);
    await batch.start(['lunch/app'], profileFile('Lockdown.yaml'));
    expect(batch.state.value).toMatchObject({ kind: 'failed' });
    expect(JSON.stringify(batch.state.value)).toContain(problem);
  });

  test('does the same in a batch, only where there are any', async () => {
    const fakes = [new FakeGitHub({}, 'lunch/app'), new FakeGitHub({}, 'lunch/api')];
    const { assignments } = await using({ 'Lockdown.yaml': lockdown, [place]: geode });
    const batch = new BatchApply(new FakeFleet(fakes), () => undefined, assignments);

    await batch.start(['lunch/app', 'lunch/api'], profileFile('Lockdown.yaml'));
    expect(batch.members.value.map((member) => member.profiles)).toEqual([['Lockdown', 'Own settings'], ['Lockdown']]);
    expect(batch.state.value).toMatchObject({ kind: 'reviewed', profileName: 'Lockdown' });
    await batch.apply();
    await assignments.check();

    expect(
      fakes.map((fake) => fake.writes.find((write) => write.path.endsWith('/selected-actions'))?.body),
    ).toMatchObject([
      { patterns_allowed: ['jdx/mise-action@*', 'octo/build@*'] },
      { patterns_allowed: ['jdx/mise-action@*'] },
    ]);
    expect(['lunch/app', 'lunch/api'].map((name) => assignments.status(name).kind)).toEqual(['current', 'current']);
  });
});

const added = 'actions.selected_actions.additional_patterns_allowed';

async function reachedGitHub(profiles: Profiles): Promise<void> {
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value).toBeUndefined();
  });
}

describe('the editor of own settings', () => {
  const copy = '/profiles/github/lunch/config/@profiles';
  const under = (): string[] => [`${copy}/Lockdown.yaml`];

  async function opened(files: Readonly<Record<string, string>> = {}) {
    const github = new FakeGitRepository();
    github.write({ 'profiles/Lockdown.yaml': lockdown, ...files });
    const profiles = new Profiles(github, memory(), () => undefined);
    expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
    await profiles.openOwnSettings('lunch/app', `${copy}/${place}`, under);
    return { github, profiles, editor: profiles.ownSettingsEditor('lunch/app') };
  }

  test('shows the profiles under them, and its first save makes and commits the file', async () => {
    const { github, profiles, editor } = await opened();
    expect(row(editor, 'actions.selected_actions.patterns_allowed')).toMatchObject({
      value: ['jdx/mise-action@*'],
      source: 'Lockdown.yaml',
    });
    const field = row(editor, added)?.field;
    if (editor === undefined || field === undefined) {
      throw new Error('The editor has no row for added patterns');
    }

    await editor.type(field, 'octo/build@*');
    expect([...profiles.unsaved.value]).toEqual([`${copy}/${place}`]);
    expect(profiles.unsavedNames.value).toEqual(["lunch/app's own settings"]);
    await profiles.refresh();
    expect(row(profiles.ownSettingsEditor('lunch/app'), added)).toMatchObject({ unsaved: true });

    await profiles.saveOwnSettings('lunch/app');
    await reachedGitHub(profiles);
    expect(editor.saveError.value).toBeUndefined();
    expect(github.files()[`profiles/${place}`]).toBe(
      'kind: repository\napply_to: lunch/app\nactions:\n  selected_actions:\n    additional_patterns_allowed:\n      - octo/build@*\n',
    );
    expect(github.log()[0]).toBe('Create own settings: lunch/app');
    expect(profiles.listings.value.find((listing) => listing.repository === 'lunch/app')?.problem).toBeNull();
    expect(row(editor, added)).toMatchObject({ source: 'here', unsaved: false });

    await editor.set(field, undefined);
    await profiles.saveOwnSettings('lunch/app');
    await reachedGitHub(profiles);
    expect(github.files()[`profiles/${place}`]).toBeUndefined();
    expect(editor.loaded.value).toBe(true);
  });

  test('are taken away whole, with unsaved changes, whatever the case of the name', async () => {
    const { github, profiles, editor } = await opened({ [`profiles/${place}`]: geode });
    const field = row(editor, added)?.field;
    if (editor === undefined || field === undefined) {
      throw new Error('The editor has no row for added patterns');
    }
    await editor.type(field, 'octo/other@*');

    expect(await profiles.removeOwnSettings('Lunch/App', `${copy}/${place}`)).toBeUndefined();

    await reachedGitHub(profiles);
    expect(github.files()[`profiles/${place}`]).toBeUndefined();
    expect(github.log()[0]).toBe('Delete own settings: lunch/app');
    expect(profiles.unsaved.value.size).toBe(0);
    expect(row(editor, added)?.value).toBeUndefined();
  });

  test('commits those of a repository whose name starts with a dot, for every browser to read', async () => {
    const { github, profiles } = await opened();
    const file = `${copy}/${ownSettingsPath('lunch/.github')}`;
    await profiles.openOwnSettings('lunch/.github', file, under);
    const editor = profiles.ownSettingsEditor('lunch/.github');
    await editor?.set(field('repository.has_wiki'), true);
    await profiles.saveOwnSettings('lunch/.github');
    await reachedGitHub(profiles);

    expect(github.files()['profiles/repositories/lunch/+.github.yaml']).toContain('apply_to: lunch/.github\n');
    expect(github.log()[0]).toBe('Create own settings: lunch/.github');
    await rm('/', { recursive: true });
    const elsewhere = new Profiles(github, memory(), () => undefined);
    await elsewhere.connect('lunch/config', 'profiles', false);
    expect(elsewhere.listings.value).toContainEqual(
      expect.objectContaining({ repository: 'lunch/.github', problem: null }),
    );
  });

  test('those an earlier version kept hidden reach GitHub on a sync, or on the way back to the repository', async () => {
    const { github, profiles } = await opened();
    const hidden = 'repositories/lunch/.github.yaml';
    const settings = (hasWiki: boolean): string =>
      `kind: repository\napply_to: lunch/.github\nrepository: { has_wiki: ${hasWiki} }\n`;
    const inTheirPlace = [{ path: ownSettingsPath('lunch/.github'), problem: null }];
    const listed = () =>
      profiles.listings.value
        .filter((listing) => listing.kind === 'repository')
        .map((listing) => ({ path: profiles.pathOf(listing), problem: listing.problem }));

    await writeFiles({ [hidden]: settings(true) }, copy);
    await profiles.refresh();
    expect(github.files()[`profiles/${ownSettingsPath('lunch/.github')}`]).toBe(settings(true));
    expect(listed()).toEqual(inTheirPlace);

    await writeFiles({ [hidden]: settings(true) });
    await profiles.keepInBrowser();
    expect(listed()).toEqual(inTheirPlace);

    await writeFiles({ [hidden]: settings(false) }, copy);
    expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
    expect(github.files()[`profiles/${ownSettingsPath('lunch/.github')}`]).toBe(settings(false));
    expect(listed()).toEqual(inTheirPlace);
  });

  test('opens a file with a value that is not valid, and saves once it is put right', async () => {
    const { github, profiles, editor } = await opened({
      [`profiles/${place}`]: 'kind: repository\napply_to: lunch/app\nrepository: { has_wiki: broken }\n',
    });
    const field = row(editor, 'repository.has_wiki')?.field;
    expect(editor?.configurationProblems.value).toHaveLength(1);
    if (editor === undefined || field === undefined) {
      throw new Error('The editor has no row for the wiki');
    }

    await editor.set(field, false);
    await profiles.saveOwnSettings('lunch/app');
    await reachedGitHub(profiles);

    expect(editor.saveError.value).toBeUndefined();
    expect(github.files()[`profiles/${place}`]).toContain('has_wiki: false');
    expect(await readFile(`${copy}/${place}`, 'utf8')).toContain('has_wiki: false');
  });

  test.each([
    ['is not valid YAML', 'kind: repository\napply_to: [\n'],
    ['names another repository', geode.replace('lunch/app', 'lunch/ap')],
    ['pads the name', geode.replace('lunch/app', "'lunch/app '")],
    ['names none', 'kind: repository\nrepository: { has_wiki: broken }\n'],
    ['is a profile', lockdown],
    ['holds a draft', `${geode}drafts: { repository: { has_wiki: true } }\n`],
  ])('shows its text to correct when the file %s', async (_name, text) => {
    const { github, profiles, editor } = await opened({ [`profiles/${place}`]: text });
    expect(editor?.repair.value?.text.value).toBe(text);
    expect(editor?.repair.value?.canSave.value).toBe(false);

    await editor?.repair.value?.type(`${text}# still wrong\n`);
    expect(editor?.repair.value?.canSave.value).toBe(false);
    await editor?.repair.value?.type(geode);
    await profiles.saveOwnSettings('lunch/app');
    await reachedGitHub(profiles);

    expect(github.files()[`profiles/${place}`]).toContain('octo/build@*');
    expect(editor?.repair.value).toBeUndefined();
    expect(editor?.loaded.value).toBe(true);
  });

  test('stay editable when they conflict with a profile, whatever was not saved', async () => {
    const { github, profiles, editor } = await opened({
      [`profiles/${place}`]: 'kind: repository\napply_to: lunch/app\nmerge: { allow_squash_merge: false }\n',
    });
    const squash = row(editor, 'merge.allow_squash_merge')?.field;
    const wiki = row(editor, 'repository.has_wiki')?.field;
    if (editor === undefined || squash === undefined || wiki === undefined) {
      throw new Error('The editor has no rows for squash merging and the wiki');
    }
    await editor.set(wiki, false);

    github.write({
      'profiles/Lockdown.yaml': `${lockdown}merge: { allow_merge_commit: false, allow_rebase_merge: false }\n`,
    });
    await profiles.refresh();
    expect(editor.loadError.value).toBeUndefined();
    expect(editor.configurationProblems.value).not.toEqual([]);
    expect(editor.canSave.value).toBe(false);

    await editor.set(squash, true);
    expect(editor.configurationProblems.value).toEqual([]);
    await profiles.saveOwnSettings('lunch/app');
    await reachedGitHub(profiles);
    expect(editor.saveError.value).toBeUndefined();
    expect(github.files()[`profiles/${place}`]).toContain('allow_squash_merge: true');
    expect(github.files()[`profiles/${place}`]).toContain('has_wiki: false');
  });

  test('say why they cannot join profiles for the other owner type, which no setting here changes', async () => {
    const { editor } = await opened({
      'profiles/Lockdown.yaml': 'owner_type: user\n',
      [`profiles/${place}`]: `${geode}owner_type: organization\n`,
    });

    expect(editor?.repair.value).toBeUndefined();
    expect(editor?.configurationProblems.value).toEqual([]);
    expect(editor?.loadError.value).toContain('Lockdown.yaml');
    expect(editor?.loadError.value).not.toContain('/profiles/github');
  });

  test('says which profile under them cannot be read, with nothing to repair here', async () => {
    const { profiles, editor } = await opened({
      'profiles/Lockdown.yaml': 'actions: [\n',
      [`profiles/${place}`]: geode,
    });
    expect(editor?.repair.value).toBeUndefined();
    expect(editor?.loadError.value).toContain('Lockdown.yaml is not valid YAML');
    expect(editor?.loadError.value).not.toContain('/profiles/github');

    await writeFile(`${copy}/Lockdown.yaml`, lockdown);
    await editor?.load();
    expect(row(editor, added)).toMatchObject({ value: ['octo/build@*'] });
    expect(editor?.loadError.value).toBeUndefined();
    expect(profiles.unsaved.value.size).toBe(0);

    const field = row(editor, 'repository.has_wiki')?.field;
    if (editor === undefined || field === undefined) {
      throw new Error('The editor has no row for the wiki');
    }
    await editor.set(field, false);
    await writeFile(`${copy}/Lockdown.yaml`, 'actions: [\n');
    await editor.load();
    expect(editor.loadError.value).toBeDefined();
    expect(editor.dirty.value).toBe(true);
    await editor.resetAll();
    expect(editor.dirty.value).toBe(false);
  });

  test('follows a definition it references into a folder, once its unsaved changes are saved', async () => {
    const { profiles, github, editor } = await opened({
      'profiles/definitions/ruleset/main.yaml': 'kind: ruleset\nrulesets: [{ name: Main }]\n',
      [`profiles/${place}`]: `${geode}references: { rulesets: [../../definitions/ruleset/main.yaml] }\n`,
    });
    const main = profiles.listings.value.filter((listing) => listing.kind === 'ruleset');
    const field = row(editor, 'repository.has_wiki')?.field;
    if (editor === undefined || field === undefined) {
      throw new Error('The editor has no row for the wiki');
    }
    await editor.set(field, false);

    expect(await profiles.createFolder('ruleset', 'branches', main)).toBeUndefined();

    expect(github.files()[`profiles/${place}`]).toContain('../../definitions/ruleset/branches/main.yaml');
    expect(profiles.ownSettingsEditor('lunch/app')).toBe(editor);
    expect(editor.loadError.value).toBeUndefined();
    expect(Object.values(editor.references.value).flat()).toContain('../../definitions/ruleset/branches/main.yaml');
  });

  test('stays in place, broken or not, when a folder of profiles named repositories is renamed or deleted', async () => {
    const broken = 'kind: [';
    const { profiles, github } = await opened({
      [`profiles/${place}`]: geode,
      'profiles/repositories/lunch/broken.yaml': broken,
      'profiles/repositories/web.yaml': lockdown,
    });
    expect(profiles.foldersIn(undefined)).toEqual(['repositories']);

    expect(await profiles.renameFolder('repositories', 'sites')).toBeUndefined();
    expect(github.files()['profiles/sites/web.yaml']).toBe(lockdown);
    expect(await profiles.renameFolder('sites', 'repositories')).toBeUndefined();
    expect(await profiles.deleteFolder('repositories')).toBeUndefined();

    expect(github.files()['profiles/web.yaml']).toBe(lockdown);
    expect(github.files()[`profiles/${place}`]).toBe(geode);
    expect(github.files()['profiles/repositories/lunch/broken.yaml']).toBe(broken);
    expect(profiles.foldersIn(undefined)).toEqual([]);
  });

  test('keeps its file out of the places a profile can go', async () => {
    const { profiles } = await opened({ [`profiles/${place}`]: geode });
    profiles.trackUse({
      repositoriesUsing: () => ['lunch/app'],
      assigneesOf: () => [],
      unassign: () => Promise.resolve(),
      unassignInCommit: () => Promise.resolve(),
      savedFolders: () => [],
      repositoriesBeingApplied: () => [],
      follow: () => Promise.resolve(),
      followInCommit: () => Promise.resolve(),
    });

    expect(profiles.foldersIn(undefined)).toEqual([]);
    const inTheirPlace = await profiles.create({
      name: 'web',
      folder: 'repositories/lunch',
      start: { kind: 'empty' },
      ownerType: undefined,
    });
    expect(inTheirPlace).toContain("where Repotted keeps repositories' own settings");
    expect(await profiles.createFolder(undefined, 'repositories/lunch')).toContain('own settings');
    expect(await profiles.createFolder(undefined, 'repositories/lunch/sub')).toContain('own settings');
    expect(await profiles.renameFolder('repositories', 'moved')).toBe('repositories is no longer there.');
    expect(await profiles.move(profiles.listings.value, 'apps')).toContain('have to stay where they are');
  });

  test('is not the editor of the same file on the Profiles page', async () => {
    const { profiles, editor } = await opened({ [`profiles/${place}`]: 'kind: repository\napply_to: [\n' });

    await profiles.select(profiles.listings.value.find((listing) => listing.file.endsWith(place)));

    expect(profiles.editor.value).toBeDefined();
    expect(profiles.editor.value).not.toBe(editor);
  });
});
