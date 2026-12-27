import { resolveStagedApply } from '@repotted/core';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { stagedStore } from '../../src/app/apply/apply.js';
import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { nameSoundsLikeSecret, variableNameProblem } from '../../src/app/profile-editor/variables.js';
import { readFile } from '../../src/engine/files.js';
import { entry, opened, write } from '../support/profile-editor.js';

const token = `ghp_${'a1B2'.repeat(9)}`;
const otherToken = `ghp_${'c3D4'.repeat(9)}`;

async function saved(editor: ProfileEditor): Promise<unknown> {
  return parse(await readFile(editor.file, 'utf8'));
}

test('a value that looks like a secret holds back both saves until it is said not to be one', async () => {
  const editor = await opened({ 'web.yaml': "variables: [{ name: TEAM, value: 'A1' }]\n" });
  await editor.changeEntry(entry(editor, 'variables', 'TEAM'), { name: 'TEAM', value: token });

  const row = entry(editor, 'variables', 'TEAM');
  expect(row).toMatchObject({ applyProblemField: 'value' });
  expect(row.applyProblem).toContain('looks like a GitHub token');
  expect(row.applyProblem).not.toContain(token);
  expect(editor.canSave.value).toBe(false);
  expect(editor.canSaveAsDraft.value).toBe(false);
  expect(editor.draftProblem.value).toContain('looks like a secret');

  await editor.sayWhetherSecret(token, false);
  expect(editor.canSave.value).toBe(true);
  expect(editor.canSaveAsDraft.value).toBe(true);
  expect(editor.secretCheckOf(row, token)?.saidNotToBeSecret).toBe(true);

  await editor.changeEntry(entry(editor, 'variables', 'TEAM'), { name: 'TEAM', value: otherToken });
  expect(editor.canSave.value).toBe(false);

  await editor.changeEntry(entry(editor, 'variables', 'TEAM'), { name: 'TEAM', value: token });
  await editor.sayWhetherSecret(token, true);
  expect(editor.canSave.value).toBe(false);
  await editor.sayWhetherSecret(token, false);
  await editor.save(write);
  expect(await saved(editor)).toEqual({ variables: [{ name: 'TEAM', value: token }] });
});

test('a value that is saved already never holds back a save', async () => {
  const editor = await opened({
    'web.yaml': `variables: [{ name: KEY, value: ${token} }]\nenvironments: [{ name: qa, variables: [{ name: KEY, value: ${token} }] }]\n`,
  });
  await editor.changeEntry(entry(editor, 'variables', 'KEY'), { name: 'KEY_ID', value: token });
  const qa = entry(editor, 'environments', 'qa');
  await editor.changeEntry(qa, { ...qa.entry, wait_timer: 5 });

  expect(editor.problemsBlockingSave.value).toEqual([]);
  expect(editor.canSave.value).toBe(true);
});

test('problems with the variables of an environment name the field they are in', async () => {
  const editor = await opened({ 'web.yaml': 'environments: [{ name: qa }]\n' });
  const problemWith = async (variables: unknown): Promise<unknown> => {
    await editor.changeEntry(entry(editor, 'environments', 'qa'), { name: 'qa', variables });
    return entry(editor, 'environments', 'qa').applyProblemField;
  };
  const team = { name: 'TEAM', value: 'A1' };

  expect(await problemWith([team, { name: '' }])).toBe('variable-1-name');
  expect(await problemWith([team, { name: 'KEY' }])).toBe('variable-1-value');
  expect(await problemWith([team, { name: 'team', value: 'x' }])).toBe('variable-1-name');
  expect(await problemWith([{ name: 'GITHUB_KEY', value: 'x' }])).toBe('variable-0-name');
  expect(await problemWith([team, { name: 'KEY', value: token }])).toBe('variable-1-value');
  expect(editor.canSaveAsDraft.value).toBe(false);
  expect(await problemWith([team, { name: 'KEY', absent: true }])).toBeUndefined();
});

test('a broken link to a variable is taken out alone', async () => {
  const editor = await opened({
    'TEAM.yaml': "kind: variable\nvariables: [{ name: TEAM, value: 'A1' }]\n",
    'web.yaml':
      'environments: [{ name: other }, { name: qa, wait_timer: 5, references: { variables: [TEAM.yaml, GONE.yaml] } }]\n',
  });
  const [problem] = editor.configurationProblems.value;
  await editor.removeInvalidConfiguration(problem!);

  expect(editor.configurationProblems.value).toEqual([]);
  await editor.save(write);
  expect(await saved(editor)).toEqual({
    environments: [{ name: 'other' }, { name: 'qa', wait_timer: 5, references: { variables: ['TEAM.yaml'] } }],
  });
});

test('one apply takes the value of a shared variable, over the one it has', async () => {
  const editor = await opened({
    'base.yaml': "variables: [{ name: TEAM, value: 'A1' }]\n",
    'web.yaml': 'apply_to: lunch/app\nextends: base.yaml\n',
  });
  await editor.copySharedVariable({ name: 'TEAM', value: 'B2' });
  await editor.copySharedVariable({ name: 'KEY', value: token });

  expect(editor.canSave.value).toBe(true);
  await editor.save(write);
  expect(await saved(editor)).toMatchObject({
    variables: [
      { name: 'TEAM', value: 'B2' },
      { name: 'KEY', value: token },
    ],
  });
});

test('an environment of one apply can link a shared variable', async () => {
  await opened(
    { 'definitions/variable/TEAM.yaml': "kind: variable\nvariables: [{ name: TEAM, value: 'A1' }]\n" },
    'definitions/variable/TEAM.yaml',
  );
  const editor = await opened({ 'web.yaml': 'apply_to: lunch/app\n' });
  await editor.addEntry('environments', {
    name: 'qa',
    references: { variables: ['definitions/variable/TEAM.yaml'] },
  });
  await editor.save(write);

  expect(editor.saveError.value).toBeUndefined();
  expect((await resolveStagedApply(editor.file)).profile.environments).toEqual([
    { name: 'qa', variables: [{ name: 'TEAM', value: 'A1' }] },
  ]);
});

test('a file being added is asked about though nothing in it changed', async () => {
  const text = `apply_to: lunch/app\nvariables: [{ name: KEY, value: ${token} }]\n`;
  const editor = await opened({ 'web.yaml': text }, 'web.yaml', {
    ...stagedStore,
    fileBeingAdded: { variablesBeside: [{ name: 'CARRIED', value: otherToken }] },
  });

  expect(editor.problemsBlockingSave.value.map((problem) => problem.name).toSorted()).toEqual(['CARRIED', 'KEY']);
  expect(editor.canSaveNewFile.value).toBe(false);
  await editor.sayWhetherSecret(token, false);
  expect(editor.cannotGoOnToReview.value).toBe(true);
  await editor.sayWhetherSecret(otherToken, false);
  expect(editor.cannotGoOnToReview.value).toBe(false);
  expect(editor.canSaveNewFile.value).toBe(true);
});

test.each([
  ['APPLE_TEAM_ID', undefined, false],
  ['APP_STORE_TOKEN', undefined, true],
  ['github_team', 'GITHUB_', false],
  ['MY-KEY', 'letters, digits and underscores', false],
])('the name %s', (name, problem, soundsLikeSecret) => {
  expect(nameSoundsLikeSecret(name)).toBe(soundsLikeSecret);
  if (problem === undefined) {
    expect(variableNameProblem(name)).toBeUndefined();
  } else {
    expect(variableNameProblem(name)).toContain(problem);
  }
});
