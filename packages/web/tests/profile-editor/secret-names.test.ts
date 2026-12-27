import { expect, test } from 'vitest';
import { parse } from 'yaml';

import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import {
  readPastedSecretNames,
  readTypedSecretNames,
  withSecretNames,
} from '../../src/app/profile-editor/secret-names.js';
import { readFile, writeFile } from '../../src/engine/files.js';
import { entry, heldSave, opened, write } from '../support/profile-editor.js';

const token = `ghp_${'a1B2'.repeat(9)}`;
const emptyField = { before: '', after: '' };

async function saved(editor: ProfileEditor): Promise<unknown> {
  return parse(await readFile(editor.file, 'utf8'));
}

function listed(editor: ProfileEditor): readonly unknown[] {
  return editor.entries.value.secrets.flatMap((row) => row.entry?.['name'] ?? []);
}

function add(editor: ProfileEditor, names: readonly string[]): Promise<void> {
  return editor.takeSecretNames(undefined, { names, problem: undefined, leftInField: '' });
}

test('names are read one a line or with commas or spaces between, each once and as GitHub keeps it', () => {
  expect(readTypedSecretNames(' npm_token,\r\nAPPLE_CERT  apple_cert\tKEY_2,', [])).toEqual({
    names: ['NPM_TOKEN', 'APPLE_CERT', 'KEY_2'],
    problem: undefined,
    leftInField: '',
  });
  expect(readPastedSecretNames('NPM_TOKEN\nKEY', emptyField, [])?.names).toEqual(['NPM_TOKEN', 'KEY']);
  expect(readPastedSecretNames(' NPM_TOKEN,\n', emptyField, [])).toBeUndefined();
  expect(readPastedSecretNames('_TOKEN KEY', { before: 'NPM', after: '_2' }, [])?.names).toEqual([
    'NPM_TOKEN',
    'KEY_2',
  ]);
  expect(readTypedSecretNames(' , ', [])).toEqual({ names: [], problem: undefined, leftInField: '' });
});

test('names on the list already stay in the field, and the others are added', () => {
  expect(readTypedSecretNames('npm_token KEY other', ['NPM_TOKEN', 'other'])).toEqual({
    names: ['KEY'],
    problem: 'NPM_TOKEN and OTHER are already on the list.',
    leftInField: 'NPM_TOKEN OTHER',
  });
});

test.each([
  ['MY-KEY', 'A secret name is letters, digits and underscores, and cannot start with a digit.', 'MY-KEY'],
  ['github_key', 'A secret name cannot start with GITHUB_, which GitHub keeps for itself.', 'github_key'],
  [
    'KEY\nTWO, THREE MY-KEY',
    "The 4th name can't be used, so none are added. A secret name is letters",
    'KEY TWO THREE MY-KEY',
  ],
])('the refused name %j stays in the field to correct', (typed, problem, leftInField) => {
  const read = readTypedSecretNames(typed, []);

  expect(read).toMatchObject({ names: [], leftInField });
  expect(read.problem).toContain(problem);
});

test.each([
  ["That looked like a GitHub token, so it wasn't kept.", token],
  ["That looked like a GitHub token, so it wasn't kept.", `API_KEY_${token}`],
  ["That looked like a GitHub token, so it wasn't kept.", `API_KEY${token.toUpperCase()}`],
  ['The 2nd name looked like a GitHub token, so none were kept.', `NPM_TOKEN, ${token}`],
  [
    "That looked like a private key, so it wasn't kept.",
    '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----',
  ],
])('a value is neither added, repeated nor left in the field: %s', (refusal, typed) => {
  const refused = {
    names: [],
    problem: `${refusal} List the secret's name here, never its value.`,
    leftInField: '',
  };
  expect(readPastedSecretNames(typed, emptyField, [])).toEqual(refused);
  expect(readTypedSecretNames(typed, [])).toEqual(refused);
});

test('a value is refused by the pasted text alone, and by what it makes with the text around it', () => {
  const id = ['AKIA', 'QWERTYUIOPASDFGH'].join('');
  for (const [pasted, before, after] of [
    [id, 'KEY', 'OLD'],
    [token.slice(4), 'MY_ghp_', ''],
  ] as const) {
    expect(readPastedSecretNames(pasted, { before, after }, [])).toMatchObject({ names: [], leftInField: '' });
  }
});

test('names are added and taken off the list until a save, which keeps those it does not touch', async () => {
  const editor = await opened({
    'web.yaml':
      'secrets: [{ name: NPM_TOKEN }, { name: KEY }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }] }]\n',
  });
  await add(editor, ['APPLE_CERT', 'APPLE_PASSWORD']);
  await editor.takeOut(entry(editor, 'secrets', 'NPM_TOKEN'));
  await editor.takeOut(entry(editor, 'secrets', 'APPLE_PASSWORD'));

  expect(listed(editor)).toEqual(['KEY', 'APPLE_CERT']);
  expect(entry(editor, 'secrets', 'APPLE_CERT').unsaved).toBe(true);
  await editor.save(write);

  expect(await saved(editor)).toEqual({
    secrets: [{ name: 'KEY' }, { name: 'APPLE_CERT' }],
    environments: [{ name: 'qa', secrets: [{ name: 'KEY' }] }],
  });
});

test('an environment keeps the names of its secrets with it, and none once the last goes', async () => {
  const editor = await opened({ 'web.yaml': 'environments: [{ name: qa, wait_timer: 5 }]\n' });
  const change = async (names: readonly string[]): Promise<unknown> => {
    const qa = entry(editor, 'environments', 'qa');
    await editor.changeEntry(qa, withSecretNames(qa.entry ?? {}, names));
    await editor.save(write);
    return saved(editor);
  };

  expect(await change(['KEY'])).toEqual({ environments: [{ name: 'qa', wait_timer: 5, secrets: [{ name: 'KEY' }] }] });
  expect(await change([])).toEqual({ environments: [{ name: 'qa', wait_timer: 5 }] });
});

test('adding a name that was taken off the list puts it back', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: npm_token }]\n' });
  await editor.takeOut(entry(editor, 'secrets', 'npm_token'));
  expect(editor.dirty.value).toBe(true);

  await add(editor, ['NPM_TOKEN']);

  expect(listed(editor)).toEqual(['npm_token']);
  expect(editor.dirty.value).toBe(false);
});

test('selected names go off the list together, and Undo brings them back', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: ONE }, { name: TWO }, { name: THREE }]\n' });
  editor.selectEntry(entry(editor, 'secrets', 'ONE'), true);
  editor.selectEntry(entry(editor, 'secrets', 'TWO'), true);

  await editor.takeOutAllIn('secrets');
  expect(listed(editor)).toEqual(['THREE']);
  await editor.undoBatch();

  expect(listed(editor)).toEqual(['ONE', 'TWO', 'THREE']);
  expect(editor.dirty.value).toBe(false);
});

test('a name kept as a draft applies once the profile is saved', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: NPM_TOKEN }]\n' });
  await add(editor, ['LATER']);
  await editor.save(write, 'draft');

  expect(await saved(editor)).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'LATER', draft: true }] });
  expect(entry(editor, 'secrets', 'LATER').inDraft).toBe('new');
  await editor.save(write);

  expect(await saved(editor)).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'LATER' }] });
});

test('a name that a sync adds too is on the list once, with nothing left to save', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: NPM_TOKEN }]\n' });
  await add(editor, ['KEY']);
  await writeFile(editor.file, 'secrets: [{ name: NPM_TOKEN }, { name: key }]\n');

  await editor.load();

  expect(listed(editor)).toEqual(['NPM_TOKEN', 'key']);
  expect(editor.problemsBlockingSave.value).toEqual([]);
  expect(editor.dirty.value).toBe(false);
});

test("one apply adds names to its profile's, which it can't take off", async () => {
  const editor = await opened({
    'base.yaml': 'secrets: [{ name: NPM_TOKEN }]\n',
    'web.yaml': 'apply_to: lunch/app\nextends: base.yaml\n',
  });
  await add(editor, ['KEY']);
  expect(entry(editor, 'secrets', 'NPM_TOKEN').source).toBe('base.yaml');
  expect(editor.entryListBatches.value.secrets.canBeTakenOut).toBe(1);

  await editor.save(write);

  expect(await saved(editor)).toMatchObject({ secrets: [{ name: 'KEY' }] });
});

test("a secret with a value is a problem that doesn't repeat it, and taking it out keeps the other names", async () => {
  const pasted = 'made-up-value-0123';
  const editor = await opened({
    'web.yaml': `secrets: [{ name: NPM_TOKEN }, { name: KEY, value: ${pasted} }, { name: OTHER }]\n`,
  });
  const [problem] = editor.configurationProblems.value;
  if (problem === undefined) {
    throw new Error('The value was accepted');
  }
  expect(problem).toMatchObject({ path: ['secrets', 1] });
  expect(problem.message).toContain('never its value');
  expect(editor.problemsBlockingSave.value.map(({ message }) => message).join()).not.toContain(pasted);

  await editor.removeInvalidConfiguration(problem);
  await editor.save(write);

  expect(parse(await readFile(editor.file, 'utf8'))).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'OTHER' }] });
});

test('a new name taken off and added again while a save writes it stays on the list', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: NPM_TOKEN }]\n' });
  await add(editor, ['KEY']);
  const finish = heldSave(editor);
  const written = editor.entries.value.secrets.find((row) => row.entry?.['name'] === 'KEY');
  if (written === undefined) {
    throw new Error('KEY was not added');
  }
  await editor.takeOut(written);
  await add(editor, ['key']);
  await finish();

  expect(editor.saveError.value).toBeUndefined();
  expect(listed(editor)).toEqual(['NPM_TOKEN', 'KEY']);
  expect(editor.dirty.value).toBe(false);
  expect(await saved(editor)).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'KEY' }] });
});

test('a name added again while a save takes it off is a change left to save', async () => {
  const editor = await opened({ 'web.yaml': 'secrets: [{ name: NPM_TOKEN }, { name: KEY }]\n' });
  await editor.takeOut(entry(editor, 'secrets', 'KEY'));
  const finish = heldSave(editor);
  await add(editor, ['KEY']);
  await finish();

  expect(await saved(editor)).toEqual({ secrets: [{ name: 'NPM_TOKEN' }] });
  expect(listed(editor)).toEqual(['NPM_TOKEN', 'KEY']);
  await editor.save(write);

  expect(await saved(editor)).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'KEY' }] });
});

test('a bad secret in an environment edited by hand is named by its place, never repeated', async () => {
  const pasted = 'made-up-value-0123';
  const editor = await opened({
    'web.yaml': `environments: [{ name: qa, secrets: [{ name: KEY }, { name: ${pasted} }] }]\n`,
  });
  const messages = editor.problemsBlockingSave.value.map(({ message }) => message);

  expect(messages.join('\n')).toContain("The 2nd secret can't be used. A secret name is letters");
  expect(messages.join('\n')).not.toContain(pasted);
});
