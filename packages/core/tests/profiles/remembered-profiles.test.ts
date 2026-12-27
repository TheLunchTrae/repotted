import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { beforeEach, expect, test, vi } from 'vitest';
import type * as Yaml from 'yaml';
import { parseDocument } from 'yaml';

import { layerSettings } from '../../src/profiles/layered-settings.js';
import { listProfiles, parseProfile, resolveProfile } from '../../src/profiles/profile.js';
import { temporaryFolder } from '../support/temporary-folder.js';

vi.mock('yaml', async (original) => {
  const yaml = await original<typeof Yaml>();
  return { ...yaml, parseDocument: vi.fn(yaml.parseDocument) };
});

const { directory, write } = await temporaryFolder();

beforeEach(() => {
  vi.mocked(parseDocument).mockClear();
});

async function folderWith(name: string, texts: Readonly<Record<string, string>>): Promise<string> {
  await Promise.all(Object.entries(texts).map(([file, text]) => write(path.join(name, file), text)));
  return path.join(directory, name);
}

const ruleset = (name: string): string => `kind: ruleset\nrulesets: [{ name: ${name}, rules: [{ type: deletion }] }]\n`;
const consumer = 'references: { rulesets: [./rule.yaml] }\n';

test('each file is parsed once, however many profiles reference it and however often they are read', async () => {
  const folder = await folderWith('shared', {
    'rule.yaml': ruleset('Main'),
    'one.yaml': `${consumer}repository: { has_wiki: false }\n`,
    'two.yaml': `${consumer}repository: { has_wiki: true }\n`,
  });
  await listProfiles(folder);
  expect(parseDocument).toHaveBeenCalledTimes(3);

  await writeFile(path.join(folder, 'one.yaml'), `${consumer}repository: { has_issues: true }\n`);
  await listProfiles(folder);
  await layerSettings([path.join(folder, 'one.yaml'), path.join(folder, 'two.yaml')]);
  expect(parseDocument).toHaveBeenCalledTimes(4);
});

test('a folder of more files than are kept otherwise is still parsed only the first time it is listed', async () => {
  const texts = Array.from({ length: 600 }, (_, index) => [`profile-${index}.yaml`, `# ${index}\n`] as const);
  const folder = await folderWith('large', Object.fromEntries(texts));
  await listProfiles(folder);
  await listProfiles(folder);
  expect(parseDocument).toHaveBeenCalledTimes(600);
});

test('a profile that has not changed resolves to the same frozen object, and to the same layer of settings', async () => {
  const folder = await folderWith('same', { 'rule.yaml': ruleset('Main'), 'one.yaml': consumer });
  const file = path.join(folder, 'one.yaml');
  const { profile } = await resolveProfile(file);
  const { layers } = await layerSettings([file]);

  expect((await resolveProfile(file)).profile).toBe(profile);
  expect((await layerSettings([file])).layers.get(file)).toBe(layers.get(file));
  expect(() => profile.rulesets?.push({ name: 'Other', absent: true })).toThrow(TypeError);
});

test('a definition another program changes, breaks, deletes, and puts back is read as it is each time', async () => {
  const folder = await folderWith('changing', { 'rule.yaml': ruleset('Main'), 'one.yaml': consumer });
  const definition = path.join(folder, 'rule.yaml');
  const resolved = async (): Promise<unknown> =>
    resolveProfile(path.join(folder, 'one.yaml')).then(
      ({ profile }) => profile.rulesets?.map(({ name }) => name),
      (error: unknown) => (error instanceof Error ? error.message : error),
    );
  expect(await resolved()).toEqual(['Main']);
  await writeFile(definition, ruleset('Release'));
  expect(await resolved()).toEqual(['Release']);
  await writeFile(definition, 'kind: ruleset\nrulesets: []\n');
  const refused = await resolved();
  expect(refused).toMatch(/must describe exactly one target name/u);
  expect(await resolved()).toBe(refused);
  await rm(definition);
  expect(await resolved()).toMatch(/Cannot read reusable definition/u);
  await writeFile(definition, ruleset('Main'));
  expect(await resolved()).toEqual(['Main']);
});

test('the same text in two folders resolves its references from its own', async () => {
  const here = await folderWith('here', { 'rule.yaml': ruleset('Here') });
  const there = await folderWith('there', { 'rule.yaml': ruleset('There') });
  const names = async (folder: string): Promise<unknown> =>
    (await parseProfile(consumer, folder)).profile.rulesets?.map(({ name }) => name);

  expect([await names(here), await names(there), await names(here)]).toEqual([['Here'], ['There'], ['Here']]);
});
