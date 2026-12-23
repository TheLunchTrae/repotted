import { resolveProfile } from '@repotted/core';
import { afterEach, expect, test, vi } from 'vitest';
import { parse } from 'yaml';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { settingSections } from '../../src/app/profile-editor/setting-fields.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import * as files from '../../src/engine/files.js';

afterEach(async () => {
  await files.rm('/', { recursive: true });
});

async function setup(): Promise<Profiles> {
  const profiles = new Profiles(
    new FakeGitRepository(),
    { read: () => undefined, write: () => undefined },
    () => undefined,
  );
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

const hasWiki = settingSections
  .flatMap((section) => section.groups.flatMap((group) => group.fields))
  .find((field) => field.path.join('.') === 'repository.has_wiki')!;

test('an imported profile is added only on save, with its definitions saved as reusable', async () => {
  const profiles = await setup();
  expect(await profiles.startImport('service.yaml', exported)).toBeUndefined();
  expect(profiles.importing.value?.editor).toBeUndefined();
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['new']);

  expect(await profiles.chooseImport('reusable')).toBeUndefined();
  const editor = profiles.importing.value!.editor!;
  expect(editor.loaded.value).toBe(true);
  await editor.set(hasWiki, false);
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
  await profiles.importing.value!.editor!.set(hasWiki, false);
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

test('a library takes only its own kind of file', async () => {
  const profiles = await setup();
  expect(await profiles.startImport('service.yaml', exported, 'ruleset')).toBe('Import a ruleset here.');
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
      await profiles.importing.value!.editor!.set(hasWiki, false);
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

test('a cancel while the save waits its turn behind a sync adds nothing', async () => {
  const github = new FakeGitRepository();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false }\n' });
  const held = Promise.withResolvers<undefined>();
  let holding = false;
  const request = vi.fn<FakeGitRepository['request']>(async (method, path, body) => {
    if (holding) {
      await held.promise;
    }
    return github.request(method, path, body);
  });
  const profiles = new Profiles({ request }, { read: () => undefined, write: () => undefined }, () => undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  await profiles.startImport('service.yaml', 'repository: { has_issues: true }\n');

  holding = true;
  const calls = request.mock.calls.length;
  const refreshing = profiles.refresh();
  await vi.waitFor(() => {
    expect(request.mock.calls.length).toBeGreaterThan(calls);
  });
  const saving = profiles.saveImport('service', '');
  const cancelling = profiles.cancelImport();
  held.resolve(undefined);
  await refreshing;

  expect(await saving).toBe('The import was cancelled.');
  await cancelling;
  expect(profiles.listings.value.map((listing) => listing.name)).toEqual(['base']);
});

test('a different definition of the same name that a sync brings in before the choice refuses it', async () => {
  const github = new FakeGitRepository();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false }\n' });
  const held = Promise.withResolvers<undefined>();
  let holding = false;
  const request = vi.fn<FakeGitRepository['request']>(async (method, path, body) => {
    if (holding) {
      await held.promise;
    }
    return github.request(method, path, body);
  });
  const profiles = new Profiles({ request }, { read: () => undefined, write: () => undefined }, () => undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  await profiles.startImport('service.yaml', exported);
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['new']);

  github.write({
    'profiles/definitions/environment/production.yaml':
      'kind: environment\nenvironments: [{ name: production, wait_timer: 30 }]\n',
  });
  holding = true;
  const calls = request.mock.calls.length;
  const refreshing = profiles.refresh();
  await vi.waitFor(() => {
    expect(request.mock.calls.length).toBeGreaterThan(calls);
  });
  const choosing = profiles.chooseImport('reusable');
  held.resolve(undefined);
  await refreshing;

  expect(await choosing).toBe('A different definition named production is already there. Give this one another name.');
  expect(profiles.importing.value?.staged).toBeUndefined();
  expect((await profiles.importedDefinitions()).map((item) => item.state)).toEqual(['taken']);
});

test('a cancel while the choice waits behind a sync leaves no import and stages nothing', async () => {
  const github = new FakeGitRepository();
  github.write({ 'profiles/base.yaml': 'repository: { has_wiki: false }\n' });
  const held = Promise.withResolvers<undefined>();
  let holding = false;
  const request = vi.fn<FakeGitRepository['request']>(async (method, path, body) => {
    if (holding) {
      await held.promise;
    }
    return github.request(method, path, body);
  });
  const profiles = new Profiles({ request }, { read: () => undefined, write: () => undefined }, () => undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  await profiles.startImport('service.yaml', exported);

  holding = true;
  const calls = request.mock.calls.length;
  const refreshing = profiles.refresh();
  await vi.waitFor(() => {
    expect(request.mock.calls.length).toBeGreaterThan(calls);
  });
  const choosing = profiles.chooseImport('reusable');
  const cancelling = profiles.cancelImport();
  held.resolve(undefined);
  await refreshing;

  expect(await choosing).toBe('The import was cancelled.');
  await cancelling;
  expect(profiles.importing.value).toBeUndefined();
  await expect(files.readdir('/imports', { withFileTypes: true })).rejects.toThrow('ENOENT');
});
