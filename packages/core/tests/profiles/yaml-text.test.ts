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
import { visibleYaml } from '../../src/profiles/yaml-text.js';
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
