import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';

import { readProfileForEditing } from '../../src/profiles/editing.js';
import { joinProfileChanges } from '../../src/profiles/join-changes.js';
import { exportProfile, readProfileImport } from '../../src/profiles/profile-export.js';
import { tidiedProfileText } from '../../src/profiles/profile-fields.js';
import {
  assertOwnSettings,
  editProfile,
  listProfiles,
  resolveProfile,
  withRewrittenReferences,
} from '../../src/profiles/profile.js';
import { parseYaml, visibleYaml, yamlDocumentIfValid } from '../../src/profiles/yaml-text.js';
import { visibleLines } from '../../src/shared/visible-text.js';
import { createBatch, readBatch } from '../../src/staging/batch.js';
import { editStagedApply, resolveStagedApply } from '../../src/staging/staged.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write } = await temporaryFolder();
const pasted = 'PASTED0123';
const warnings: string[] = [];
const keepWarning = (warning: Error): void => {
  warnings.push(String(warning));
};

beforeAll(() => {
  process.on('warning', keepWarning);
});
afterAll(() => {
  process.off('warning', keepWarning);
});
beforeEach(() => {
  warnings.length = 0;
});

/** What a person could see of it: the message, those of its causes, and what the process warned of. */
async function saidBy(work: () => unknown): Promise<string> {
  const said: string[] = [];
  try {
    said.push(JSON.stringify(await work()));
  } catch (thrown) {
    for (let error = thrown; error instanceof Error; error = error.cause) {
      said.push(error.message);
    }
  }
  await setImmediate();
  return [...said, ...warnings].join('\n');
}

const aliased = `secrets: [{ name: KEY, value: *${pasted} }]\n`;
const broken = `secrets: [{ name: KEY, value: "${pasted} }]\n`;
const tagged = `secrets: [{ name: KEY, value: !${pasted} }]\n`;
const asKey = `secrets: [{ name: KEY, ? { value: ${pasted} } : 1 }]\n`;

test.each([
  ['an alias', aliased],
  ['a value that is not closed', broken],
])('a file with %s is not valid YAML wherever it is read, which is all that is said', async (_, text) => {
  const file = await write('profile.yaml', text);
  const reads: readonly (() => unknown)[] = [
    () => resolveProfile(file),
    () => readProfileForEditing(file),
    () => editProfile(file, [{ path: ['repository', 'has_wiki'], value: false }]),
    () => exportProfile(file),
    () => readProfileImport(text),
    () => tidiedProfileText(text),
    () => {
      assertOwnSettings(text, 'lunch/app');
    },
    () => resolveStagedApply(file),
    () => editStagedApply(file, [{ path: ['repository', 'has_wiki'], value: false }]),
  ];

  for (const read of reads) {
    const said = await saidBy(read);
    expect(said).toMatch(/^(?:The file|\S*profile\.yaml) is not valid YAML$/u);
  }
  const listed = await listProfiles(directory);
  expect(listed.map(({ problem }) => problem)).toEqual([`${file} is not valid YAML`]);
  expect(await readFile(file, 'utf8')).toBe(text);
  expect(withRewrittenReferences(text, () => 'moved.yaml')).toBe(text);
  expect(joinProfileChanges({ before: '', ours: text, theirs: 'labels: []\n' })).toBeUndefined();
});

test.each([
  ['a tag', tagged],
  ['a key', asKey],
])('a value written as %s is refused with no warning that shows it', async (_, text) => {
  const file = await write('profile.yaml', text);

  for (const read of [
    () => resolveProfile(file),
    async () => (await readProfileForEditing(file)).problems,
    () => editProfile(file, [{ path: ['repository', 'has_wiki'], value: false }]),
  ]) {
    const said = await saidBy(read);
    expect(said).toContain('never its value');
    expect(said).not.toContain(pasted);
  }
  await saidBy(() => [readProfileImport(text).kind, tidiedProfileText(text).length]);
  expect(warnings).toEqual([]);
});

test('a batch that is not valid YAML says only that', async () => {
  const folder = path.join(directory, 'batch');
  const { folder: made } = await createBatch(folder, { repositories: ['lunch/app'] });
  await writeFile(path.join(made, 'batch.yaml'), aliased);

  expect(await saidBy(() => readBatch(folder))).toBe(`${path.join(made, 'batch.yaml')} is not valid YAML`);
});

test('YAML to show has escapes in quotes for what would not show, and reads back the same', () => {
  const value = {
    'k\u202E': 'a\u009Bb',
    lines: 'one\n\ttwo\n',
    returns: 'one\r\ntwo\u200B',
    emoji: '👩‍💻',
    'plain name': [1, true, 'x'],
  };
  const shown = visibleYaml(stringify(value));

  expect(shown).toContain(String.raw`"k\u202e": "a\u009bb"`);
  expect(shown).toContain('emoji: 👩‍💻');
  expect(visibleLines(shown)).toBe(shown);
  expect(parse(shown)).toEqual(value);
  expect(visibleYaml('a: b # kept\n')).toBe('a: b # kept\n');
});

test.each(['a: 1\na: 2\n', 'a: { b: 1, "b": 2 }\n', '- { 1: x, 1: y }\n'])(
  'a key given twice is not valid YAML: %j',
  (text) => {
    expect(yamlDocumentIfValid(text)).toBeUndefined();
  },
);

test.each([
  'a: &a [*a]\n',
  `a: &a [${'1,'.repeat(1000)}]\nb: [${'*a,'.repeat(600)}]\n`,
  `a: &a [1, 1]\nb: &b [${'*a,'.repeat(400)}]\nc: [${'*b,'.repeat(500)}]\n`,
  `a: &a ${'x'.repeat(10_000)}\nb: [${'*a,'.repeat(101)}]\n`,
])('aliases that stand for an endless or a huge text are not valid YAML', (text) => {
  expect(yamlDocumentIfValid(text)).toBeUndefined();
});

test('a map may be a key, but not inside another', () => {
  expect(parseYaml('? { a: 1 }\n: 2\n')).toEqual({ '{ a: 1 }': 2 });
  expect(yamlDocumentIfValid('? { ? { a: 1 } : 1 }\n: 2\n')).toBeUndefined();
});

test.each([
  '- '.repeat(1000),
  '? '.repeat(1000),
  '- &a '.repeat(1000),
  '['.repeat(51) + ']'.repeat(51),
  Array.from({ length: 52 }, (_, level) => `${' '.repeat(level)}a:\n`).join(''),
])('more than 50 levels are not valid YAML', (text) => {
  expect(yamlDocumentIfValid(text)).toBeUndefined();
});

test('a merge key of YAML 1.1 is not valid YAML', () => {
  expect(yamlDocumentIfValid('%YAML 1.1\n---\na: { <<: { b: 1 } }\n')).toBeUndefined();
  expect(parseYaml('a: { <<: { b: 1 } }\n')).toEqual({ a: { '<<': { b: 1 } } });
});

test('brackets in text or beside each other are not levels', () => {
  const text = `a: "${'['.repeat(60)}"\nb: |\n  [\nd: [[1], [2]]\ne: ${'x['.repeat(60)}\n`;

  expect(parseYaml(text)).toEqual({ a: '['.repeat(60), b: '[\n', d: [[1], [2]], e: 'x['.repeat(60) });
  expect(parseYaml(`[${'[1],'.repeat(100)}]`)).toHaveLength(100);
});

test('an alias has the value of the nearest anchor before it', () => {
  const text = `a: &a { x: 1 }\nb: *a\nc: &a [2]\nd: [${'*a,'.repeat(300)}]\n`;

  expect(parseYaml(text)).toEqual({ a: { x: 1 }, b: { x: 1 }, c: [2], d: Array.from({ length: 300 }, () => [2]) });
});

test.each([
  'a: !!binary aGVsbG8=\n',
  'a: { !!merge <<: { b: 1 } }\n',
  'a: !!omap [b: 1]\n',
  'a: !!set { b }\n',
  'a: !!timestamp 2020-01-01\n',
])('a type that would read as something else is not valid YAML: %j', (text) => {
  expect(yamlDocumentIfValid(text)).toBeUndefined();
});

test('a type that a profile can hold is read', () => {
  expect(parseYaml('a: !!str 1\nb: !!int "2"\nc: !!map { d: !!seq [!!bool "true", !!null ""] }\n')).toEqual({
    a: '1',
    b: 2,
    c: { d: [true, null] },
  });
});

test('a key may repeat in another map, and 1 is not "1"', () => {
  expect(parseYaml('a: { b: 1 }\nc: { b: 2, 1: x, "1": y }\n')).toEqual({ a: { b: 1 }, c: { b: 2, 1: 'y' } });
});

test.each([
  ['many keys', Array.from({ length: 40_000 }, (_, index) => `k${index}: 1`).join('\n')],
  ['many tags', '!a '.repeat(80_000)],
  ['an ordered map', `!!omap\n${Array.from({ length: 40_000 }, (_, index) => `- k${index}: 1`).join('\n')}`],
  ['many aliases', Array.from({ length: 40_000 }, (_, index) => `- &a${index} 1\n- *a${index}`).join('\n')],
  ['a list in many keys', `${'['.repeat(1000)}${'1,'.repeat(200_000)}${']:1'.repeat(1000)}`],
  [
    'aliases in an anchor',
    `- &e []\n- &x [${'*e,'.repeat(400)}]\n- [${'*x,'.repeat(400)}]\n- [${'1,'.repeat(200_000)}]`,
  ],
])('a text of %s is read without delay', (_what, text) => {
  const started = performance.now();
  yamlDocumentIfValid(text);
  expect(performance.now() - started).toBeLessThan(8000);
});
