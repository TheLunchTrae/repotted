import { resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';

import { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { mkdir, readFile, writeFile } from '../../src/engine/files.js';
import { heldSave, write } from '../support/profile-editor.js';

const file = '/profiles/teams/web.yaml';
const invalid = 'repository: [\n';
const corrected = '# Keep this comment.\r\nrepository:\r\n  has_wiki: true\r\n';

async function opened(text = invalid): Promise<ProfileEditor> {
  await mkdir('/profiles/teams', { recursive: true });
  await writeFile(file, text);
  const editor = new ProfileEditor(file);
  await editor.load();
  return editor;
}

function repairOf(editor: ProfileEditor) {
  const repair = editor.repair.value;
  if (repair === undefined) {
    throw new Error('An invalid profile should offer its YAML for repair.');
  }
  return repair;
}

test('previews replacement text at its file path without writing the invalid file', async () => {
  await opened();
  const result = await resolveProfile(file, corrected);
  expect(result.chain).toEqual([file]);
  expect(result.profile.repository).toEqual({ has_wiki: true });
  expect(await readFile(file, 'utf8')).toBe(invalid);
});

test.each([invalid, 'repository: [\n'])('an invalid profile offers a validated whole-file repair: %s', async (text) => {
  const editor = await opened(text);
  const repair = repairOf(editor);
  expect(repair.text.value).toBe(text);
  expect(repair.problem.value).toBeDefined();
  expect(editor.canSave.value).toBe(false);

  await repair.type('merge: [\n');
  expect(editor.dirty.value).toBe(true);
  expect(repair.problem.value).toBeDefined();
  await editor.save(write);
  expect(await readFile(file, 'utf8')).toBe(text);

  await repair.type(corrected);
  expect(editor.canSave.value).toBe(true);
  await editor.save(write);
  expect(await readFile(file, 'utf8')).toBe(corrected);
  expect(editor.loaded.value).toBe(true);
  expect(editor.repair.value).toBeUndefined();
  expect(editor.dirty.value).toBe(false);
});

test('a file over the largest size opens for repair, and saves once it is shorter', async () => {
  const editor = await opened(`${corrected}#${'x'.repeat(1024 * 1024)}\r\n`);
  const repair = repairOf(editor);
  expect(repair.problem.value).toBe('web.yaml is larger than 1 MB, the most a profile file can hold');

  await repair.type(corrected);
  await editor.save(write);

  expect(await readFile(file, 'utf8')).toBe(corrected);
  expect(editor.loaded.value).toBe(true);
});

test.each([invalid, 'repository:\n  description: Changed elsewhere\n'])(
  'refresh keeps corrections and their original version when the file changes to %s',
  async (elsewhere) => {
    const editor = await opened();
    const repair = repairOf(editor);
    await repair.type(corrected);
    await writeFile(file, `# Changed elsewhere\n${elsewhere}`);
    await editor.load();
    expect(repairOf(editor)).toBe(repair);
    expect(repair.text.value).toBe(corrected);
    expect(editor.dirty.value).toBe(true);

    await editor.save(write);
    expect(repair.saveError.value).toContain('changed elsewhere');
    expect(await readFile(file, 'utf8')).toBe(`# Changed elsewhere\n${elsewhere}`);
    expect(repair.text.value).toBe(corrected);
    expect(editor.dirty.value).toBe(true);

    await editor.resetAll();
    expect(editor.dirty.value).toBe(false);
    expect(editor.repair.value?.text.value).toBe(
      elsewhere === invalid ? `# Changed elsewhere\n${elsewhere}` : undefined,
    );
  },
);

test.each([
  ['a variable', (value: string) => `variables:\n  - { name: KEY, value: ${value} }\n`],
  [
    "an environment's variable",
    (value: string) => `environments:\n  - name: qa\n    variables: [{ name: KEY, value: ${value} }]\n`,
  ],
  ['a variable with no name yet', (value: string) => `variables:\n  - value: ${value}\n`],
])('a repair asks about a new value that looks like a secret in %s', async (_where, textWith) => {
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const otherToken = `ghp_${'c3D4'.repeat(9)}`;
  const editor = await opened();
  const repair = repairOf(editor);
  await repair.type(textWith(token));

  expect(repair.problem.value).toBeUndefined();
  expect(repair.variablesLikeSecrets.value).toMatchObject([{ value: token, saidNotToBeSecret: false }]);
  expect(repair.variablesLikeSecrets.value[0]?.problem).not.toContain(token);
  expect(editor.canSave.value).toBe(false);
  await editor.save(write);
  expect(await readFile(file, 'utf8')).toBe(invalid);

  repair.sayWhetherSecret(token, false);
  expect(editor.canSave.value).toBe(true);
  await repair.type(textWith(otherToken));
  expect(editor.canSave.value).toBe(false);
  await repair.type(textWith(token));
  await editor.save(write);
  expect(await readFile(file, 'utf8')).toBe(textWith(token));
});

test('a repair asks about no value that the file held already', async () => {
  const lines = ['-----BEGIN PRIVATE KEY-----', 'c2VjcmV0', '-----END PRIVATE KEY-----'];
  const key = `variables:\n  - name: KEY\n    value: |\n${lines.map((line) => `      ${line}\n`).join('')}`;
  const editor = await opened(`${key}${invalid}`);
  const repair = repairOf(editor);
  await repair.type(key);

  expect(repair.variablesLikeSecrets.value).toEqual([]);
  expect(editor.canSave.value).toBe(true);
});

test('a whole-file save refuses a change made while it waits in the queue', async () => {
  const editor = await opened();
  const repair = repairOf(editor);
  await repair.type(corrected);
  const finishSave = heldSave(editor);
  await writeFile(file, '# Someone else\nrepository:\n  has_wiki: false\n');
  await finishSave();
  expect(repair.saveError.value).toContain('changed elsewhere');
  expect(await readFile(file, 'utf8')).toContain('# Someone else');
  expect(repair.text.value).toBe(corrected);
});

test('syntax repair opens the settings even when the configuration is invalid or names a profile to extend', async () => {
  const editor = await opened();
  const repair = repairOf(editor);
  await repair.type('extends: ../base.yaml\nrepository:\n  has_wiki: broken\n');
  expect(repair.canSave.value).toBe(true);
  await editor.save(write);
  expect(editor.repair.value).toBeUndefined();
  expect(editor.loaded.value).toBe(true);
  expect(editor.problemsBlockingSave.value.length).toBeGreaterThan(0);
});

test('text typed while saving stays unsaved, including a return to the original text', async () => {
  const editor = await opened();
  const repair = repairOf(editor);
  await repair.type(corrected);
  const finishSave = heldSave(editor);
  await repair.type(invalid);
  await editor.load();
  await finishSave();
  expect(await readFile(file, 'utf8')).toBe(corrected);
  expect(repairOf(editor)).toBe(repair);
  expect(repair.text.value).toBe(invalid);
  expect(editor.dirty.value).toBe(true);
  expect(editor.canSave.value).toBe(false);
});

test('an older validation cannot enable saving newer invalid text', async () => {
  const editor = await opened();
  const repair = repairOf(editor);
  const older = repair.type(corrected);
  const newer = repair.type('merge: [\n');
  await Promise.all([older, newer]);
  expect(repair.problem.value).toBeDefined();
  expect(repair.checking.value).toBe(false);
  expect(editor.canSave.value).toBe(false);
});

test.each([invalid, 'repository:\n  has_wiki: false\n'])(
  'corrections typed during a reload survive its result: %s',
  async (text) => {
    const editor = await opened();
    const repair = repairOf(editor);
    await writeFile(file, text);
    const loading = editor.load();
    await repair.type(corrected);
    await loading;
    expect(repairOf(editor)).toBe(repair);
    expect(repair.text.value).toBe(corrected);
    expect(editor.dirty.value).toBe(true);
    await editor.save(write);
    if (text === invalid) {
      expect(await readFile(file, 'utf8')).toBe(corrected);
    } else {
      expect(repair.saveError.value).toContain('changed elsewhere');
      expect(await readFile(file, 'utf8')).toBe(text);
    }
  },
);

test('a syntax repair removes unknown keys while preserving known invalid values for form validation', async () => {
  const editor = await opened();
  const repair = repairOf(editor);
  await repair.type('# Keep this header\nunknown: true\nrepository: { has_wiki: wrong, has_wikki: true }\n');
  expect(repair.canSave.value).toBe(true);
  await editor.save(write);
  expect(editor.repair.value).toBeUndefined();
  expect(editor.loaded.value).toBe(true);
  expect(editor.dirty.value).toBe(false);
  const text = await readFile(file, 'utf8');
  expect(text).toContain('# Keep this header');
  expect(text).toContain('has_wiki: wrong');
  expect(text).not.toContain('has_wikki');
  expect(text).not.toContain('unknown');
  expect(editor.problemCountByTab.value.get('repository')).toBe(1);
});
