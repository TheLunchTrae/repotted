import { expect, test, vi } from 'vitest';
import { parse } from 'yaml';

import { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { Apply } from '../../src/app/apply/apply.js';
import { type NewProfile, Profiles } from '../../src/app/profiles/profiles.js';
import { readFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { entry } from '../support/profile-editor.js';
import { listed, writeFiles } from '../support/profile-files.js';

const root = '/profiles/browser';
const library = 'definitions/variable';
const token = `ghp_${'a1B2'.repeat(9)}`;

function newVariable(name: string, value: string, saidNotToBeSecret = false): NewProfile {
  return {
    name: name.toUpperCase(),
    definitionKind: 'variable',
    targetName: name,
    variable: { value, saidNotToBeSecret },
    folder: library,
    start: { kind: 'empty' },
    ownerType: undefined,
  };
}

async function setup(texts: Readonly<Record<string, string>> = {}, github = new FakeGitHub()): Promise<Profiles> {
  await writeFiles(texts);
  const profiles = new Profiles(github, memory(), () => undefined);
  await profiles.refresh();
  return profiles;
}

async function savedAt(path: string): Promise<unknown> {
  return parse(await readFile(`${root}/${path}`, 'utf8'));
}

test('a new variable is saved with its value, named as GitHub names it, and listed with both', async () => {
  const profiles = await setup();

  expect(await profiles.create(newVariable('apple_team_id', '42'))).toBeUndefined();

  expect(await savedAt(`${library}/APPLE_TEAM_ID.yaml`)).toEqual({
    kind: 'variable',
    variables: [{ name: 'APPLE_TEAM_ID', value: '42' }],
  });
  expect(listed(profiles, 'APPLE_TEAM_ID').variable).toEqual({ name: 'APPLE_TEAM_ID', value: '42' });
  expect(profiles.libraryTree('variable').count).toBe(1);
});

test('a new variable needs a name GitHub takes, a value, and an answer about one that looks like a secret', async () => {
  const profiles = await setup();

  expect(await profiles.create(newVariable('', 'x'))).toBe('Give the variable a name.');
  expect(await profiles.create(newVariable('GITHUB_TEAM', 'x'))).toContain('GITHUB_');
  expect(await profiles.create(newVariable('TEAM', ''))).toBe('Give the variable a value.');
  const refused = await profiles.create(newVariable('TEAM', token));
  expect(refused).toContain('looks like a GitHub token');
  expect(refused).not.toContain(token);
  expect(profiles.listings.value).toEqual([]);
  expect(await profiles.create(newVariable('TEAM', token, true))).toBeUndefined();
});

test('a capture of a value that looks like a secret saves nothing until it is said not to be one', async () => {
  const profiles = await setup({}, new FakeGitHub({ variables: [{ name: 'KEY', value: token }] }));
  const { start: _start, ...variable } = newVariable('KEY', '');
  const failed = async (value: string, saidNotToBeSecret: boolean) => {
    profiles.captures.dismissFailed();
    profiles.capture('lunch/app', { ...variable, variable: { value, saidNotToBeSecret } }, () => undefined);
    await vi.waitFor(() => expect(profiles.captures.underWay.value).toEqual([]));
    return profiles.captures.list.value[0];
  };

  const capture = await failed('', false);
  expect(capture?.valueLikeSecret).toBe(token);
  const refused = capture?.progress.problem;
  expect(refused).toContain('KEY was not saved. This looks like a GitHub token.');
  expect(refused).not.toContain(token);
  expect(profiles.listings.value).toEqual([]);

  expect((await failed('another value', true))?.valueLikeSecret).toBe(token);
  expect(await failed(token, true)).toBeUndefined();
  expect(listed(profiles, 'KEY')).toMatchObject({ variable: { value: token }, owner_type: null });
});

test('importing a variable opens it in its library and asks about a value that looks like a secret', async () => {
  const profiles = await setup();
  const text = `kind: variable\nvariables: [{ name: KEY, value: ${token} }]\n`;

  expect(await profiles.startImport('KEY.yaml', text, 'variable')).toBeUndefined();
  expect(await profiles.saveImport('KEY', library)).toBe('Fix the problems shown.');
  expect(await profiles.saveImport('KEY', library, 'draft')).toBe('Fix the problems shown.');
  await profiles.importing.value!.editor!.sayWhetherSecret(token, false);
  expect(await profiles.saveImport('KEY', library)).toBeUndefined();
  expect(await savedAt(`${library}/KEY.yaml`)).toEqual(parse(text));
});

test.each(['reusable', 'inside'] as const)(
  'an imported profile asks about a secret in a definition it carries, kept %s',
  async (choice) => {
    const profiles = await setup();
    const reference = `${library}/KEY.yaml`;
    const text = [
      `references: { variables: [${reference}] }`,
      'bundled:',
      `  ${reference}: { kind: variable, variables: [{ name: KEY, value: ${token} }] }`,
      '',
    ].join('\n');
    await profiles.startImport('web.yaml', text);
    expect(await profiles.chooseImport(choice)).toBeUndefined();

    expect(await profiles.saveImport('web', '')).toBe('Fix the problems shown.');
    await profiles.importing.value!.editor!.sayWhetherSecret(token, false);
    expect(await profiles.saveImport('web', '')).toBeUndefined();
    expect(listed(profiles, 'web').problem).toBeNull();
  },
);

test('a one-time apply from a file goes on to its review once its secret is answered', async () => {
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.startFromImport('lunch/app', 'web.yaml', `variables: [{ name: KEY, value: ${token} }]\n`);
  await apply.review();
  expect(apply.state.value.kind).toBe('editing');

  await apply.editor.value!.sayWhetherSecret(token, false);
  await apply.review();
  expect(apply.state.value.kind).toBe('reviewed');
  await apply.backToEdits();
  expect(apply.holdsInvalidEdits.value).toBe(false);
});

const team = { [`${library}/TEAM.yaml`]: "kind: variable\nvariables: [{ name: TEAM, value: 'A1' }]\n" };

test('an unsaved link from an environment keeps the variable from being deleted', async () => {
  const profiles = await setup({ ...team, 'web.yaml': 'environments: [{ name: qa }]\n' });
  await profiles.select(listed(profiles, 'web'));
  const editor = profiles.editor.value!;
  await editor.changeEntry(entry(editor, 'environments', 'qa'), {
    name: 'qa',
    references: { variables: [`${library}/TEAM.yaml`] },
  });

  expect(profiles.dependents(listed(profiles, 'TEAM')).map(({ name }) => name)).toEqual(['web']);
  expect(await profiles.remove([listed(profiles, 'TEAM')])).toMatch(/references/u);
});

test('an unsaved link in an environment from the library keeps the variable from being deleted', async () => {
  const profiles = await setup({
    ...team,
    'definitions/environment/qa.yaml': 'kind: environment\nenvironments: [{ name: qa, wait_timer: 5 }]\n',
    'web.yaml': 'references: { environments: [definitions/environment/qa.yaml] }\n',
  });
  await profiles.select(listed(profiles, 'web'));
  const editor = profiles.editor.value!;
  const qa = entry(editor, 'environments', 'qa');
  expect(qa.source).toBe('qa.yaml');
  await editor.changeEntry(qa, { ...qa.entry, references: { variables: [`${library}/TEAM.yaml`] } });

  expect(profiles.dependents(listed(profiles, 'TEAM')).map(({ name }) => name)).toEqual(['web']);
  await editor.resetEntry(entry(editor, 'environments', 'qa'));
  expect(profiles.dependents(listed(profiles, 'TEAM'))).toEqual([]);
});

test('an unsaved link in own settings that were never saved keeps the variable from being deleted', async () => {
  const profiles = await setup(team);
  await profiles.openOwnSettings('lunch/app', `${root}/repositories/lunch/app.yaml`, () => []);
  const editor = profiles.ownSettingsEditor('lunch/app')!;
  await editor.setReferences({ variables: [`../../${library}/TEAM.yaml`] });

  expect(await profiles.remove([listed(profiles, 'TEAM')])).toBe(
    "Remove the references in lunch/app's own settings first.",
  );
  await editor.setReferences({});
  expect(await profiles.remove([listed(profiles, 'TEAM')])).toBeUndefined();
});

test("a repository's own settings can link a shared variable", async () => {
  const profiles = await setup(team);
  const file = `${root}/repositories/lunch/app.yaml`;
  await profiles.openOwnSettings('lunch/app', file, () => []);
  const editor = profiles.ownSettingsEditor('lunch/app')!;
  expect(editor.sharedDefinitions).toBe('link variables');
  await editor.setReferences({ variables: [`../../${library}/TEAM.yaml`] });
  await profiles.saveOwnSettings('lunch/app');

  expect(editor.saveError.value).toBeUndefined();
  expect(entry(editor, 'variables', 'TEAM')).toMatchObject({ entry: { value: 'A1' }, source: 'TEAM.yaml' });
});

test('a new variable saved as shared too suits any owner, whatever the profile is for', async () => {
  const profiles = await setup({ 'web.yaml': 'owner_type: organization\n' });
  await profiles.select(listed(profiles, 'web'));
  const editor = profiles.editor.value!;
  editor.setReusable('variables', await editor.addEntry('variables', { name: 'TEAM', value: 'A1' }), 'TEAM');
  await profiles.save();

  expect(editor.saveError.value).toBeUndefined();
  expect(await savedAt(`${library}/TEAM.yaml`)).toEqual({
    kind: 'variable',
    variables: [{ name: 'TEAM', value: 'A1' }],
  });
  expect(await savedAt('web.yaml')).toEqual({
    owner_type: 'organization',
    references: { variables: [`${library}/TEAM.yaml`] },
  });
});
