import { resolveProfile } from '@repotted/core';
import { expect, test, vi } from 'vitest';
import { parse } from 'yaml';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import * as files from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';

async function setup(): Promise<Profiles> {
  const profiles = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await profiles.refresh();
  return profiles;
}

const exported = [
  'references:',
  '  environments:',
  '    - ../definitions/environment/production.yaml',
  'repository:',
  '  has_issues: true',
  'bundled:',
  '  ../definitions/environment/production.yaml:',
  '    kind: environment',
  '    environments:',
  '      - name: production',
  '        wait_timer: 15',
  '',
].join('\n');

test('an imported profile is added only on save, with its definitions saved as reusable', async () => {
  const profiles = await setup();
  expect(await profiles.startImport('service.yaml', exported)).toBeUndefined();
  expect(profiles.importing.value?.editor).toBeUndefined();
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['new']);

  expect(await profiles.chooseImport('reusable')).toBeUndefined();
  const editor = profiles.importing.value!.editor!;
  expect(editor.loaded.value).toBe(true);
  await editor.set(field('repository.has_wiki'), false);
  expect(profiles.listings.value).toEqual([]);

  expect(await profiles.saveImport('service', '')).toBeUndefined();
  expect(profiles.importing.value).toBeUndefined();
  const saved = profiles.listings.value.find((listing) => listing.name === 'service')!;
  expect(parse(await files.readFile(saved.file, 'utf8'))).toEqual({
    references: { environments: ['definitions/environment/production.yaml'] },
    repository: { has_issues: true, has_wiki: false },
  });
  expect((await resolveProfile(saved.file)).profile.environments).toEqual([{ name: 'production', wait_timer: 15 }]);
  expect(profiles.definitions.value.map((listing) => listing.name)).toEqual(['production']);
});

test('an imported profile waits for the choice it asks for, and is saved without it', async () => {
  const profiles = await setup();
  await profiles.startImport('service.yaml', `keep_bundled: inside\n${exported}`);
  expect(profiles.importing.value?.editor).toBeUndefined();
  expect(profiles.importing.value?.imported.keepBundled).toBe('inside');

  await profiles.chooseImport('reusable');
  expect(await profiles.saveImport('service', '')).toBeUndefined();
  const saved = profiles.listings.value.find((listing) => listing.name === 'service')!;
  expect(parse(await files.readFile(saved.file, 'utf8'))).toEqual({
    references: { environments: ['definitions/environment/production.yaml'] },
    repository: { has_issues: true },
  });
});

test('an import saved as a draft keeps its changes in the draft', async () => {
  const profiles = await setup();
  await profiles.startImport('service.yaml', exported);
  await profiles.chooseImport('inside');
  await profiles.importing.value!.editor!.set(field('repository.has_wiki'), false);
  expect(await profiles.saveImport('service', '', 'draft')).toBeUndefined();
  const saved = profiles.listings.value.find((listing) => listing.name === 'service')!;
  const resolved = await resolveProfile(saved.file);
  expect(resolved.drafts.repository).toEqual({ has_wiki: false });
  expect(resolved.profile.environments).toEqual([{ name: 'production', wait_timer: 15 }]);
  expect(profiles.definitions.value).toEqual([]);
});

test('an import keeps the profile already there and stays open to be renamed', async () => {
  const profiles = await setup();
  await profiles.create({ name: 'service', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  await profiles.startImport('service.yaml', exported);
  await profiles.chooseImport('inside');
  expect(await profiles.saveImport('service', '')).toBe('service.yaml is already in the profiles folder.');
  expect(profiles.importing.value?.editor).toBeDefined();
  expect(await profiles.saveImport('service copy', '')).toBeUndefined();
});

test('an import checks its action patterns, unless it is cancelled while its editor loads', async () => {
  const github = new FakeGitRepository();
  const request = vi.spyOn(github, 'request');
  const profiles = new Profiles(github, memory(), () => undefined);
  await profiles.refresh();
  const text = 'actions: { allowed_actions: selected, selected_actions: { patterns_allowed: [octo-org/deploy] } }\n';

  await profiles.startImport('web.yaml', text);
  expect(request.mock.calls).toEqual([['GET', '/repos/octo-org/deploy']]);
  await profiles.importing.value?.editor?.type(
    field('actions.selected_actions.patterns_allowed'),
    'octo-org/deploy\nocto-org/typed',
  );
  await vi.waitFor(() => {
    expect(request).toHaveBeenLastCalledWith('GET', '/repos/octo-org/typed');
  });
  await profiles.cancelImport();
  request.mockClear();

  const starting = profiles.startImport('web.yaml', text);
  await profiles.cancelImport();
  expect(await starting).toBe('The import was cancelled.');
  expect(request).not.toHaveBeenCalled();
});

test('a library takes only its own kind of file', async () => {
  const profiles = await setup();
  expect(await profiles.startImport('service.yaml', exported, 'ruleset')).toBe('Import a ruleset here.');
  expect(await profiles.startImport('service.yaml', exported, 'actions-policy')).toBe('Import an Actions policy here.');
  expect(await profiles.startImport('service.yaml', exported, 'environment')).toBe('Import an environment here.');
  expect(await profiles.startImport('prod.yaml', 'kind: environment\nenvironments: [{ name: prod }]\n')).toBe(
    'This is a reusable definition. Import it from its own page.',
  );
  expect(profiles.importing.value).toBeUndefined();
});

test('references the import carries no file keep naming the definitions already there from another folder', async () => {
  const profiles = await setup();
  await profiles.create({
    name: 'Release',
    definitionKind: 'actions-policy',
    targetName: 'Release',
    folder: 'definitions/actions-policy',
    start: { kind: 'empty' },
    ownerType: undefined,
  });
  const text = 'references:\n  actions_policies: [definitions/actions-policy/Release.yaml]\n';
  await profiles.startImport('service.yaml', text);
  expect(profiles.importing.value?.editor?.configurationProblems.value).toEqual([]);
  expect(await profiles.saveImport('service', 'apps')).toBeUndefined();
  const saved = profiles.listings.value.find((listing) => listing.name === 'service')!;
  expect((await resolveProfile(saved.file)).references).toEqual({
    actions_policies: ['../definitions/actions-policy/Release.yaml'],
  });
});

test('an import with problems saves only once they are fixed', async () => {
  const profiles = await setup();
  await profiles.startImport('service.yaml', 'references:\n  rulesets: [./missing.yaml]\n');
  const editor = profiles.importing.value!.editor!;
  expect(editor.canSaveNewFile.value).toBe(false);
  expect(await profiles.saveImport('service', '')).toBe('Fix the problems shown.');
  expect(profiles.listings.value).toEqual([]);
});

test.each([false, true])(
  'Save applies an imported draft, whether or not the import was changed (%s)',
  async (changed) => {
    const profiles = await setup();
    await profiles.startImport('service.yaml', 'rulesets: [{ name: Main, draft: true, enforcement: active }]\n');
    if (changed) {
      await profiles.importing.value!.editor!.set(field('repository.has_wiki'), false);
    }
    expect(await profiles.saveImport('service', '')).toBeUndefined();
    const saved = profiles.listings.value.find((listing) => listing.name === 'service')!;
    const resolved = await resolveProfile(saved.file);
    expect(resolved.profile.rulesets).toEqual([{ name: 'Main', enforcement: 'active' }]);
    expect(resolved.drafts.rulesets).toBeUndefined();
  },
);

test('a cancel while the import is staged leaves no import and no staged files', async () => {
  const profiles = await setup();
  await profiles.startImport('service.yaml', exported);
  const choosing = profiles.chooseImport('reusable');
  await profiles.cancelImport();
  expect(await choosing).toBe('The import was cancelled.');
  expect(profiles.importing.value).toBeUndefined();
  await expect(files.readdir('/imports', { withFileTypes: true })).rejects.toThrow('ENOENT');
});

test('a cancel right after a save adds nothing', async () => {
  const profiles = await setup();
  await profiles.startImport('service.yaml', 'repository: { has_issues: true }\n');
  const saving = profiles.saveImport('service', '');
  await profiles.cancelImport();
  expect(await saving).toBe('The import was cancelled.');
  expect(profiles.listings.value).toEqual([]);
});

test('a different definition of the same name that a sync brings in before the choice refuses it', async () => {
  const github = new FakeGitRepository();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false }\n' });
  const profiles = new Profiles(github, memory(), () => undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  await profiles.startImport('service.yaml', exported);
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['new']);

  github.write({
    'profiles/definitions/environment/production.yaml':
      'kind: environment\nenvironments: [{ name: production, wait_timer: 30 }]\n',
  });
  await profiles.refresh();

  expect(await profiles.chooseImport('reusable')).toBe(
    'A different definition named production is already there. Give this one another name.',
  );
  expect(profiles.importing.value?.staged).toBeUndefined();
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['taken']);
});
