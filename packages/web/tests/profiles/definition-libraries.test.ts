import { type DefinitionKind, resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { saveReusableDefinitions } from '../../src/app/profiles/save-reusable-definitions.js';
import { readFile, writeFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { field, heldSave, write } from '../support/profile-editor.js';
import { drawn, listed, writeFiles } from '../support/profile-files.js';

const webProfile = '/profiles/browser/web.yaml';

async function createDefinition(
  profiles: Profiles,
  name: string,
  definitionKind: DefinitionKind,
  targetName: string,
): Promise<void> {
  await profiles.create({
    name,
    definitionKind,
    targetName,
    folder: 'definitions',
    start: { kind: 'empty' },
    ownerType: undefined,
  });
}

async function setup(): Promise<Profiles> {
  const kept = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await kept.refresh();
  await createDefinition(kept, 'production', 'environment', 'production');
  return kept;
}

test('libraries separate definitions from the profile tree while new profiles persist relative references', async () => {
  const kept = await setup();
  expect(kept.editor.value!.definitionSection.value).toBe('environments');
  expect(kept.definitions.value).toHaveLength(1);
  expect(kept.tree.value.count).toBe(0);
  expect(
    await kept.create({
      name: 'API',
      folder: 'teams',
      start: { kind: 'empty' },
      ownerType: undefined,
    }),
  ).toBeUndefined();
  const api = kept.selected.value!;
  await kept.editor.value!.setReferences({ environments: ['../definitions/production.yaml'] });
  await kept.save();
  expect(await readFile(api.file, 'utf8')).toContain('../definitions/production.yaml');
  expect((await resolveProfile(api.file)).profile.environments).toEqual([{ name: 'production' }]);
  expect(kept.tree.value.count).toBe(1);
  expect(await kept.move([api], 'apps/backend')).toBeUndefined();
  const moved = kept.listings.value.find((item) => item.name === 'API')!;
  expect(await readFile(moved.file, 'utf8')).toContain('../../definitions/production.yaml');
  expect((await resolveProfile(moved.file)).profile.environments).toEqual([{ name: 'production' }]);
});

test('messages name an Actions policy as GitHub writes it', async () => {
  const profiles = await setup();
  expect(
    await profiles.create({
      name: 'approved',
      definitionKind: 'actions-policy',
      targetName: '',
      folder: 'definitions/actions-policy',
      start: { kind: 'empty' },
      ownerType: undefined,
    }),
  ).toBe('Give the Actions policy a target name.');

  await writeFiles({ 'base.yaml': 'repository:\n  has_wiki: false\n' });
  await expect(
    saveReusableDefinitions(
      '/profiles/browser',
      '/profiles/browser/base.yaml',
      [],
      [{ section: 'actions_policies', name: 'approved', targetName: 'Approved' }],
    ),
  ).rejects.toThrow('Choose settings for the reusable Actions policy before saving.');
});

test('a shared edit refreshes consumers without losing unrelated unsaved profile settings', async () => {
  const kept = await setup();
  const definition = kept.selected.value!;
  for (const name of ['API', 'Website']) {
    await kept.create({
      name,
      folder: '',
      start: { kind: 'empty' },
      ownerType: undefined,
    });
    await kept.editor.value!.setReferences({ environments: ['definitions/production.yaml'] });
    await kept.save();
  }
  const api = kept.listings.value.find((item) => item.name === 'API')!;
  await kept.select(api);
  const apiEditor = kept.editor.value!;
  await apiEditor.set(field('repository.has_wiki'), false);
  await kept.select(definition);
  const row = kept.editor.value!.entries.value.environments[0]!;
  await kept.editor.value!.changeEntry(row, { ...row.entry, wait_timer: 7 });
  await kept.save();
  expect(apiEditor.dirty.value).toBe(true);
  expect(apiEditor.entries.value.environments[0]?.entry).toEqual({ name: 'production', wait_timer: 7 });
  for (const profile of kept.dependents(definition)) {
    expect((await resolveProfile(profile.file)).profile.environments).toEqual([{ name: 'production', wait_timer: 7 }]);
  }
  await kept.select(api);
  await kept.save();
  expect((await resolveProfile(api.file)).profile.repository).toEqual({ has_wiki: false });
  expect(await readFile(api.file, 'utf8')).not.toContain('wait_timer');
});

test('unsaved reference edits protect a definition from deletion and detach without copying it', async () => {
  const kept = await setup();
  const definition = kept.selected.value!;
  await kept.create({ name: 'API', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  const api = kept.selected.value!;
  const editor = kept.editor.value!;
  await editor.setReferences({ environments: ['definitions/production.yaml'] });
  expect(editor.canSave.value).toBe(true);
  expect(editor.canSaveAsDraft.value).toBe(false);
  expect(await kept.remove([definition])).toMatch(/references/u);
  await kept.save();
  expect(editor.dirty.value).toBe(false);
  expect((await resolveProfile(api.file)).profile.environments).toEqual([{ name: 'production' }]);
  await editor.setReferences({});
  await kept.save();
  expect((await resolveProfile(api.file)).profile.environments).toBeUndefined();
  expect(await kept.remove([definition])).toBeUndefined();
});

test('a definition that no longer loads is still protected by the profiles that reference it', async () => {
  const kept = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await writeFiles({
    'definitions/ruleset/Main.yaml': '<<<<<<< mine\nkind: ruleset\n=======\nkind: ruleset\n>>>>>>> theirs\n',
    'service.yaml': 'references: { rulesets: [definitions/ruleset/Main.yaml] }\n',
  });
  await kept.refresh();
  const broken = listed(kept, 'Main');
  expect(broken.kind).toBeUndefined();

  expect(await kept.remove([broken])).toBe('Remove the references in service first.');
  expect(kept.listings.value).toContainEqual(broken);
});

test('a queued reference save refuses concurrent profile edits', async () => {
  const kept = await setup();
  await kept.create({ name: 'API', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  const file = kept.selected.value!.file;
  const editor = new ProfileEditor(file);
  await editor.load();
  await editor.setReferences({ environments: ['definitions/production.yaml'] });
  const started = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const saving = editor.save(async (work) => {
    started.resolve(undefined);
    await release.promise;
    await work();
  });
  await started.promise;
  await writeFile(file, 'repository: { has_wiki: true }\n');
  release.resolve(undefined);
  await saving;
  expect(editor.saveError.value).toMatch(/changed elsewhere/u);
  expect(editor.dirty.value).toBe(true);
  expect(await readFile(file, 'utf8')).toBe('repository: { has_wiki: true }\n');
});

async function openedOverDefinitions(text: string): Promise<ProfileEditor> {
  await writeFiles({
    'production.yaml': 'kind: environment\nenvironments: [{ name: production }]\n',
    'staging.yaml': 'kind: environment\nenvironments: [{ name: staging }]\n',
    'web.yaml': text,
  });
  const editor = new ProfileEditor(webProfile);
  await editor.load();
  return editor;
}

test('a changed choice of definitions saves over a file that a sync changed elsewhere', async () => {
  const editor = await openedOverDefinitions('repository: { has_wiki: false }\n');
  await editor.setReferences({ environments: ['production.yaml'] });
  const elsewhere = 'repository: { has_wiki: false, has_issues: true }\n';
  await writeFile(webProfile, elsewhere);
  await editor.load();

  await editor.save(write);

  expect(editor.saveError.value).toBeUndefined();
  expect(await resolveProfile(webProfile)).toMatchObject({
    references: { environments: ['production.yaml'] },
    profile: { repository: { has_wiki: false, has_issues: true } },
  });
});

test('a changed choice of definitions that met another edit as it was saved goes through once tried again', async () => {
  const editor = await openedOverDefinitions('repository: { has_wiki: false }\n');
  await editor.setReferences({ environments: ['production.yaml'] });
  const finishSave = heldSave(editor);
  await writeFile(webProfile, 'repository: { has_wiki: true }\n');
  await finishSave();
  expect(editor.saveError.value).toBe('The profile changed elsewhere. Look at it as it is now, then try again.');

  await editor.save(write);

  expect(editor.saveError.value).toBeUndefined();
  expect((await resolveProfile(webProfile)).profile).toMatchObject({
    repository: { has_wiki: true },
    environments: [{ name: 'production' }],
  });
});

test.each([
  ['a setting', undefined],
  ['another choice of definitions', { environments: ['staging.yaml'] }],
])('definitions chosen while a save writes %s are saved by the next one', async (_name, first) => {
  const editor = await openedOverDefinitions('repository: { has_wiki: false }\n');
  await editor.set(field('repository.has_wiki'), true);
  if (first !== undefined) {
    await editor.setReferences(first);
  }
  const finishSave = heldSave(editor);
  await editor.setReferences({ environments: ['production.yaml'] });
  await finishSave();
  expect(editor.dirty.value).toBe(true);

  await editor.save(write);

  expect(editor.saveError.value).toBeUndefined();
  expect((await resolveProfile(webProfile)).references).toEqual({ environments: ['production.yaml'] });
});

test('a changed choice of definitions is never saved over one made elsewhere', async () => {
  const editor = await openedOverDefinitions('repository: { has_wiki: false }\n');
  await editor.setReferences({ environments: ['production.yaml'] });
  const elsewhere = 'references: { environments: [staging.yaml] }\n';
  await writeFile(webProfile, elsewhere);
  await editor.load();

  await editor.save(write);
  await editor.save(write);

  expect(editor.saveError.value).toBe(
    "The profile's reusable definitions changed elsewhere since you changed them. Reset your changes to see them, then choose again.",
  );
  expect(await readFile(webProfile, 'utf8')).toBe(elsewhere);

  await editor.resetAll();
  expect(editor.references.value).toEqual({ environments: ['staging.yaml'] });
});

test('closing a queued creation preserves the currently open profile', async () => {
  const kept = await setup();
  await kept.create({ name: 'API', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  const api = kept.selected.value!;
  const started = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const preceding = kept.write(async () => {
    started.resolve(undefined);
    await release.promise;
  });
  await started.promise;
  const closed = new AbortController();
  const creating = kept.create(
    {
      name: 'Main',
      definitionKind: 'ruleset',
      targetName: 'Main',
      folder: '',
      start: { kind: 'empty' },
      ownerType: undefined,
    },
    closed.signal,
  );
  closed.abort();
  release.resolve(undefined);
  await preceding;
  await creating;
  expect(kept.definitions.value).toHaveLength(2);
  expect(kept.selected.value?.file).toBe(api.file);
});

test('deleting a stale definition cannot delete a profile that replaced it', async () => {
  const kept = await setup();
  const definition = kept.selected.value!;
  await writeFile(definition.file, 'repository: { has_wiki: false }\n');
  expect(await kept.remove([definition])).toMatch(/changed/u);
  expect(await readFile(definition.file, 'utf8')).toBe('repository: { has_wiki: false }\n');
});

test('duplicate preserves existing shared references', async () => {
  const kept = await setup();
  await createDefinition(kept, 'approved', 'actions-policy', 'Approved');
  await kept.create({
    name: 'Source',
    folder: 'sources',
    start: { kind: 'empty' },
    ownerType: undefined,
  });
  const source = kept.selected.value!;
  await kept.editor.value!.setReferences({
    actions_policies: ['../definitions/approved.yaml'],
    environments: ['../definitions/production.yaml'],
  });
  await kept.save();
  expect(
    await kept.create({
      name: 'Copy',
      folder: 'copies',
      start: { kind: 'duplicate', source },
      ownerType: undefined,
    }),
  ).toBeUndefined();
  expect((await resolveProfile(kept.selected.value!.file)).references).toEqual({
    actions_policies: ['../definitions/approved.yaml'],
    environments: ['../definitions/production.yaml'],
  });
});

test.each([
  ['', []],
  [', environments: definitions/production.yaml', []],
  [', environments: [definitions/production.yaml, 123]', ['definitions/production.yaml']],
] as const)('repairing a setting retains valid references from %s', async (extra, environments) => {
  const kept = await setup();
  await createDefinition(kept, 'approved', 'actions-policy', 'Approved');
  await createDefinition(kept, 'staging', 'environment', 'staging');
  const file = `${kept.folder.value}/repair.yaml`;
  await writeFile(
    file,
    `references: { actions_policies: [definitions/approved.yaml]${extra} }\nrepository: { has_wiki: wrong }\n`,
  );
  const editor = new ProfileEditor(file);
  await editor.load();
  expect(editor.references.value).toEqual({
    actions_policies: ['definitions/approved.yaml'],
    ...(environments.length === 0 ? {} : { environments }),
  });
  expect(editor.canSave.value).toBe(false);
  await editor.setReferences({
    ...editor.references.value,
    environments: [...(editor.references.value.environments ?? []), 'definitions/staging.yaml'],
  });
  await editor.set(field('repository.has_wiki'), false);
  await editor.save(async (work) => work());
  expect(editor.saveError.value).toBeUndefined();
  expect((await resolveProfile(file)).references).toEqual({
    actions_policies: ['definitions/approved.yaml'],
    environments: [...environments, 'definitions/staging.yaml'],
  });
});

test('pending reference changes preview resolved entries and retain existing local edits', async () => {
  const kept = await setup();
  await kept.create({ name: 'API', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  const editor = kept.editor.value!;
  await editor.addEntry('environments', { name: 'local', wait_timer: 3 });
  await editor.setReferences({ environments: ['definitions/production.yaml'] });
  expect(editor.entries.value.environments.map((row) => row.entry)).toEqual([
    { name: 'production' },
    { name: 'local', wait_timer: 3 },
  ]);
  await kept.save();
  await editor.setReferences({});
  expect(editor.entries.value.environments.map((row) => row.entry)).toEqual([{ name: 'local', wait_timer: 3 }]);
  await kept.save();
  expect((await resolveProfile(kept.selected.value!.file)).profile.environments).toEqual([
    { name: 'local', wait_timer: 3 },
  ]);
});

test('unfinished entries remain available to fix when references change', async () => {
  const kept = await setup();
  await kept.create({ name: 'API', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  const editor = kept.editor.value!;
  await editor.addEntry('environments', { name: '' });
  await editor.setReferences({ environments: ['definitions/production.yaml'] });
  const unfinished = editor.entries.value.environments.find((row) => row.entry?.['name'] === '');
  expect(unfinished).toBeDefined();
  await editor.changeEntry(unfinished!, { name: 'local' });
  await kept.save();
  expect((await resolveProfile(kept.selected.value!.file)).profile.environments).toEqual([
    { name: 'production' },
    { name: 'local' },
  ]);
});

test('the ruleset type shown narrows the Rulesets library alone, with the folders that hold none of it left out', async () => {
  const kept = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await writeFiles({
    'definitions/ruleset/Apps/Main.yaml': 'kind: ruleset\nrulesets: [{ name: Main, target: branch }]\n',
    'definitions/ruleset/Apps/Releases.yaml': 'kind: ruleset\nrulesets: [{ name: Releases, target: tag }]\n',
    'definitions/ruleset/Branches/Develop.yaml': 'kind: ruleset\nrulesets: [{ name: Develop, target: branch }]\n',
    'definitions/ruleset/Broken.yaml': 'kind: ruleset\nrulesets: [{ name: Broken, target: branches }]\n',
    'definitions/ruleset/Tags.yaml': 'kind: ruleset\nrulesets: [{ name: Tags, target: tag }]\n',
    'definitions/environment/production.yaml': 'kind: environment\nenvironments: [{ name: production }]\n',
  });
  await kept.refresh();
  const everything = ['Broken', 'Tags', 'Apps/ 2', '  Main', '  Releases', 'Branches/ 1', '  Develop'];
  expect(drawn(kept.libraryTree('ruleset'))).toEqual(everything);
  kept.selectForBatch([listed(kept, 'Main')], true);

  kept.rulesetTypeShown.value = 'tag';
  expect(drawn(kept.libraryTree('ruleset'))).toEqual(['Tags', 'Apps/ 1', '  Releases']);
  expect(drawn(kept.libraryTree('environment'))).toEqual(['production']);
  expect(kept.isInBatch(listed(kept, 'Main'))).toBe(true);
  kept.toggleFolder('definitions/ruleset/Apps');
  expect(drawn(kept.libraryTree('ruleset'))).toEqual(['Tags', 'Apps/ 1 closed']);
  kept.toggleFolder('definitions/ruleset/Apps');

  kept.rulesetTypeShown.value = 'none';
  expect(drawn(kept.libraryTree('ruleset'))).toEqual(['Broken']);
  kept.rulesetTypeShown.value = 'push';
  expect(drawn(kept.libraryTree('ruleset'))).toEqual([]);
  kept.rulesetTypeShown.value = undefined;
  expect(drawn(kept.libraryTree('ruleset'))).toEqual(everything);
});

test('a ruleset or folder that the ruleset type shown would hide brings back every type once it is made', async () => {
  const kept = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await writeFiles({
    'definitions/ruleset/Main.yaml': 'kind: ruleset\nrulesets: [{ name: Main, target: branch }]\n',
    'definitions/ruleset/Tags.yaml': 'kind: ruleset\nrulesets: [{ name: Tags, target: tag }]\n',
  });
  await kept.refresh();

  kept.rulesetTypeShown.value = 'tag';
  expect(await kept.createFolder('ruleset', 'Releases', [listed(kept, 'Tags')])).toBeUndefined();
  expect(kept.rulesetTypeShown.value).toBe('tag');
  expect(await kept.createFolder('ruleset', 'Later')).toBeUndefined();
  expect(kept.rulesetTypeShown.value).toBeUndefined();

  kept.rulesetTypeShown.value = 'tag';
  expect(await kept.move([listed(kept, 'Main')], 'definitions/ruleset/Releases')).toBeUndefined();
  expect(kept.rulesetTypeShown.value).toBe('tag');

  await createDefinition(kept, 'production', 'environment', 'production');
  expect(kept.rulesetTypeShown.value).toBe('tag');
  await createDefinition(kept, 'Develop', 'ruleset', 'Develop');
  expect(kept.rulesetTypeShown.value).toBeUndefined();

  kept.rulesetTypeShown.value = 'tag';
  for (const [name, target, shown] of [
    ['Beta', 'tag', 'tag'],
    ['Hotfix', 'branch', undefined],
  ] as const) {
    const text = `kind: ruleset\nrulesets: [{ name: ${name}, target: ${target} }]\n`;
    expect(await kept.startImport(`${name}.yaml`, text, 'ruleset')).toBeUndefined();
    expect(await kept.saveImport(name, 'definitions/ruleset')).toBeUndefined();
    expect(kept.rulesetTypeShown.value).toBe(shown);
  }
});
