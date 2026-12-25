import { readProfileImport, resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { saveStagedImport, stageProfileImport } from '../../src/app/profiles/profile-import.js';
import * as files from '../../src/engine/files.js';

const folder = '/profiles';
const staging = '/imports';
const service = '/profiles/apps/service.yaml';
const exported = [
  'references:',
  '  rulesets:',
  '    - ../definitions/ruleset/main.yaml',
  'repository:',
  '  has_wiki: false',
  'bundled:',
  '  ../definitions/ruleset/main.yaml:',
  '    kind: ruleset',
  '    rulesets:',
  '      - name: Main',
  '        enforcement: active',
  '',
].join('\n');
const activeMain = 'kind: ruleset\nrulesets: [{ name: Main, enforcement: active }]\n';
const disabledMain = 'kind: ruleset\nrulesets: [{ name: Main, enforcement: disabled }]\n';

async function write(file: string, text: string): Promise<void> {
  await files.mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  await files.writeFile(file, text);
}

async function stage(choice: 'reusable' | 'inside', names?: Record<string, string>) {
  return stageProfileImport({
    folder,
    staging,
    destination: service,
    imported: readProfileImport(exported),
    choice,
    ...(names === undefined ? {} : { names }),
  });
}

const expected = {
  repository: { has_wiki: false },
  rulesets: [{ name: 'Main', enforcement: 'active' }],
};

test('reusable definitions resolve while staged and are saved to their library with the profile', async () => {
  const staged = await stage('reusable');
  expect(staged.definitions.map((item) => item.state)).toEqual(['new']);
  expect((await resolveProfile(staged.file)).profile).toMatchObject(expected);
  await expect(files.readFile('/profiles/definitions/ruleset/main.yaml', 'utf8')).rejects.toThrow('ENOENT');

  await saveStagedImport(staged, service);
  const saved: unknown = parse(await files.readFile('/profiles/apps/service.yaml', 'utf8'));
  expect(saved).toEqual({
    references: { rulesets: ['../definitions/ruleset/main.yaml'] },
    repository: { has_wiki: false },
  });
  expect((await resolveProfile('/profiles/apps/service.yaml')).profile).toMatchObject(expected);
  await expect(files.readdir(staging, { withFileTypes: true })).rejects.toThrow('ENOENT');
});

test('a definition already there with the same settings is used rather than copied', async () => {
  await write('/profiles/definitions/ruleset/Main.yaml', activeMain);
  const staged = await stage('reusable');
  expect(staged.definitions.map((item) => [item.state, item.file])).toEqual([
    ['same', '/profiles/definitions/ruleset/Main.yaml'],
  ]);
  await saveStagedImport(staged, service);
  expect(parse(await files.readFile('/profiles/apps/service.yaml', 'utf8'))).toMatchObject({
    references: { rulesets: ['../definitions/ruleset/Main.yaml'] },
  });
});

test("a definition with the same settings in one of the library's folders is used, and one with others is in no way", async () => {
  await write('/profiles/definitions/ruleset/branches/main.yaml', disabledMain);
  expect((await stage('reusable')).definitions.map((item) => [item.state, item.file])).toEqual([
    ['new', '/profiles/definitions/ruleset/main.yaml'],
  ]);

  await write('/profiles/definitions/ruleset/shared/Main.yaml', activeMain);
  await saveStagedImport(await stage('reusable'), service);

  expect(await files.readFile('/profiles/apps/service.yaml', 'utf8')).toContain(
    '../definitions/ruleset/shared/Main.yaml',
  );
  await expect(files.readFile('/profiles/definitions/ruleset/main.yaml', 'utf8')).rejects.toThrow('ENOENT');
});

test('a definition of the same name whose YAML is broken counts as a different one', async () => {
  await write('/profiles/definitions/ruleset/branches/main.yaml', 'rulesets: [\n');
  expect((await stage('reusable')).definitions.map((item) => [item.state, item.file])).toEqual([
    ['new', '/profiles/definitions/ruleset/main.yaml'],
  ]);

  await write('/profiles/definitions/ruleset/main.yaml', 'rulesets: [\n');
  await expect(stage('reusable')).rejects.toThrow('A different definition named main is already there.');
});

test('a definition used at staging that is renamed in case before save is referenced by its new name', async () => {
  await write('/profiles/definitions/ruleset/Main.yaml', activeMain);
  const staged = await stage('reusable');
  await files.rm('/profiles/definitions/ruleset/Main.yaml');
  await write('/profiles/definitions/ruleset/main.yaml', activeMain);
  await saveStagedImport(staged, service);
  expect(parse(await files.readFile('/profiles/apps/service.yaml', 'utf8'))).toMatchObject({
    references: { rulesets: ['../definitions/ruleset/main.yaml'] },
  });
  expect((await resolveProfile('/profiles/apps/service.yaml')).profile).toMatchObject(expected);
});

test('a definition matched at staging that is gone at save is refused', async () => {
  await write('/profiles/definitions/ruleset/Main.yaml', activeMain);
  const staged = await stage('reusable');
  await files.rm('/profiles/definitions/ruleset/Main.yaml');
  await expect(saveStagedImport(staged, service)).rejects.toThrow('main is no longer there.');
  await expect(files.readFile('/profiles/apps/service.yaml', 'utf8')).rejects.toThrow('ENOENT');
});

test('a taken name refuses to stage until the definition is renamed', async () => {
  await write('/profiles/definitions/ruleset/main.yaml', disabledMain);
  await expect(stage('reusable')).rejects.toThrow('A different definition named main is already there.');
  await expect(files.readdir(staging, { withFileTypes: true })).rejects.toThrow('ENOENT');

  const renamed = await stage('reusable', { '../definitions/ruleset/main.yaml': 'imported main' });
  await saveStagedImport(renamed, service);
  expect(parse(await files.readFile('/profiles/definitions/ruleset/main.yaml', 'utf8'))).toMatchObject({
    rulesets: [{ enforcement: 'disabled' }],
  });
  expect((await resolveProfile('/profiles/apps/service.yaml')).profile).toMatchObject(expected);
});

test('definitions kept inside are written into the profile alone', async () => {
  const staged = await stage('inside');
  expect(staged.definitions).toEqual([]);
  await saveStagedImport(staged, service);
  const saved: unknown = parse(await files.readFile('/profiles/apps/service.yaml', 'utf8'));
  expect(saved).not.toHaveProperty('references');
  expect((await resolveProfile('/profiles/apps/service.yaml')).profile).toMatchObject(expected);
  await expect(files.readdir('/profiles/definitions', { withFileTypes: true })).rejects.toThrow('ENOENT');
});

test('a profile already at the destination is kept, and the definitions written for it are taken back', async () => {
  const staged = await stage('reusable');
  await write('/profiles/apps/service.yaml', 'repository: { has_issues: true }\n');
  await expect(saveStagedImport(staged, service)).rejects.toThrow('apps/service.yaml is already there.');
  expect(await files.readFile('/profiles/apps/service.yaml', 'utf8')).toBe('repository: { has_issues: true }\n');
  await expect(files.readFile('/profiles/definitions/ruleset/main.yaml', 'utf8')).rejects.toThrow('ENOENT');
});

test('a definition of the same name that arrives after staging is used when its settings match, and refused when not', async () => {
  const staged = await stage('reusable');
  await write('/profiles/definitions/ruleset/Main.yaml', activeMain);
  await saveStagedImport(staged, service);
  expect(parse(await files.readFile('/profiles/apps/service.yaml', 'utf8'))).toMatchObject({
    references: { rulesets: ['../definitions/ruleset/Main.yaml'] },
  });
  await expect(files.readFile('/profiles/definitions/ruleset/main.yaml', 'utf8')).rejects.toThrow('ENOENT');

  const again = await stage('reusable', { '../definitions/ruleset/main.yaml': 'other' });
  await write('/profiles/definitions/ruleset/OTHER.yaml', disabledMain);
  await expect(saveStagedImport(again, '/profiles/apps/second.yaml')).rejects.toThrow(
    'A different definition named other is already there.',
  );
  await expect(files.readFile('/profiles/apps/second.yaml', 'utf8')).rejects.toThrow('ENOENT');
});

test('a reference that is also an object key, such as constructor, keeps its own name', async () => {
  const imported = readProfileImport(
    'references: { rulesets: [constructor] }\nbundled:\n  constructor: { kind: ruleset, rulesets: [{ name: Main }] }\n',
  );
  const staged = await stageProfileImport({
    folder,
    staging,
    destination: '/profiles/x.yaml',
    imported,
    choice: 'reusable',
  });
  expect(staged.definitions.map((item) => item.name)).toEqual(['constructor']);
});
