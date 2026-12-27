import { declaredReferences, exportProfile, readProfileImport, resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { saveStagedImport, stageProfileImport } from '../../src/app/profiles/profile-import.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { readFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { entry, field } from '../support/profile-editor.js';
import { listed, writeFiles } from '../support/profile-files.js';

const root = '/profiles/browser';

const texts = {
  'definitions/variable/TEAM.yaml': "kind: variable\nvariables: [{ name: TEAM, value: 'A1' }]\n",
  'definitions/variable/KEY.yaml': "kind: variable\nvariables: [{ name: KEY, value: 'k' }]\n",
  'definitions/environment/production.yaml':
    'kind: environment\nenvironments: [{ name: production, wait_timer: 5, references: { variables: [../variable/TEAM.yaml] } }]\n',
  'apps/web.yaml': [
    'references:',
    '  environments: [../definitions/environment/production.yaml]',
    '  variables: [../definitions/variable/KEY.yaml]',
    'variables:',
    "  - { name: TYPED, value: '1' }",
    "  - { name: LATER, draft: true, value: '2' }",
    'environments:',
    '  - name: preview',
    '    references: { variables: [../definitions/variable/TEAM.yaml] }',
    "    variables: [{ name: OWN, value: 'o' }]",
    '',
  ].join('\n'),
};

const web = `${root}/apps/web.yaml`;

async function setup(): Promise<Profiles> {
  await writeFiles(texts);
  const profiles = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await profiles.refresh();
  await profiles.select(listed(profiles, 'web'));
  return profiles;
}

async function savedWeb(): Promise<unknown> {
  return parse(await readFile(web, 'utf8'));
}

test('a shared variable is a definition, not a profile', async () => {
  const profiles = await setup();
  expect(profiles.definitions.value.map((listing) => listing.name).toSorted()).toEqual(['KEY', 'TEAM', 'production']);
  expect(profiles.tree.value.count).toBe(1);
  expect(profiles.foldersIn(undefined)).toEqual(['apps']);
});

test('a save of settings, references and environments keeps variables and the links to them, and finishes a draft of one', async () => {
  const profiles = await setup();
  const before = z.record(z.string(), z.unknown()).parse(parse(texts['apps/web.yaml']));
  const editor = profiles.editor.value!;

  await editor.set(field('repository.has_wiki'), false);
  await editor.setReferences({ ...editor.references.value, rulesets: undefined });
  const preview = entry(editor, 'environments', 'preview');
  await editor.changeEntry(preview, { ...preview.entry, wait_timer: 7 });
  await profiles.save();

  expect(editor.saveError.value).toBeUndefined();
  expect(await savedWeb()).toEqual({
    ...before,
    repository: { has_wiki: false },
    variables: [
      { name: 'TYPED', value: '1' },
      { name: 'LATER', value: '2' },
    ],
    environments: [
      {
        name: 'preview',
        references: { variables: ['../definitions/variable/TEAM.yaml'] },
        variables: [{ name: 'OWN', value: 'o' }],
        wait_timer: 7,
      },
    ],
  });
});

test('changing a reusable environment in the profile keeps its links, from the profile’s folder', async () => {
  const profiles = await setup();
  const editor = profiles.editor.value!;
  const production = entry(editor, 'environments', 'production');
  expect(production.source).toBe('production.yaml');

  await editor.changeEntry(production, { ...production.entry, wait_timer: 9 });
  await profiles.save();

  expect(await savedWeb()).toMatchObject({
    environments: [
      { name: 'preview' },
      { name: 'production', wait_timer: 9, references: { variables: ['../definitions/variable/TEAM.yaml'] } },
    ],
  });
});

test('an environment saved as reusable takes its links along', async () => {
  const profiles = await setup();
  const editor = profiles.editor.value!;
  const qa = {
    name: 'qa',
    references: { variables: ['../definitions/variable/TEAM.yaml'] },
    variables: [{ name: 'OWN', value: 'o' }],
  };
  editor.setReusable('environments', await editor.addEntry('environments', qa), 'testing');
  await profiles.save();

  expect(editor.saveError.value).toBeUndefined();
  expect(parse(await readFile(`${root}/definitions/environment/testing.yaml`, 'utf8'))).toEqual({
    kind: 'environment',
    environments: [
      {
        name: 'qa',
        references: { variables: ['../variable/TEAM.yaml'] },
        variables: [{ name: 'OWN', value: 'o' }],
      },
    ],
  });
});

test('a shared variable that an environment uses cannot be deleted, and is followed when it moves', async () => {
  const profiles = await setup();
  const team = listed(profiles, 'TEAM');
  expect(
    profiles
      .dependents(team)
      .map((listing) => listing.name)
      .toSorted(),
  ).toEqual(['production', 'web']);
  expect(await profiles.remove([team])).toMatch(/references/u);

  const editor = profiles.editor.value!;
  const preview = entry(editor, 'environments', 'preview');
  await editor.changeEntry(preview, { ...preview.entry, wait_timer: 7 });
  expect(await profiles.move([team], 'definitions/variable/apple')).toBeUndefined();

  const moved = '../definitions/variable/apple/TEAM.yaml';
  expect(declaredReferences(await readFile(web, 'utf8'))).toContain(moved);
  expect(declaredReferences(await readFile(`${root}/definitions/environment/production.yaml`, 'utf8'))).toEqual([
    '../variable/apple/TEAM.yaml',
  ]);
  expect(entry(editor, 'environments', 'preview')).toMatchObject({ outOfDate: false, unsaved: true });
  await profiles.save();
  expect(editor.saveError.value).toBeUndefined();
  expect(await savedWeb()).toMatchObject({
    environments: [{ name: 'preview', wait_timer: 7, references: { variables: [moved] } }],
  });
  expect((await resolveProfile(web)).profile.environments?.map((each) => each.name)).toEqual(['production', 'preview']);
});

test.each([
  ['with none of its definitions there', {}, undefined],
  ['over a variable of that name with another value', { 'definitions/variable/TEAM.yaml': 'other' }, 'taken'],
])('an exported profile imports its variables to their library %s', async (_, there, state) => {
  await writeFiles(texts, '/exported');
  const before = await resolveProfile('/exported/apps/web.yaml');
  const imported = readProfileImport(await exportProfile('/exported/apps/web.yaml'));
  const folder = `/imported-${state ?? 'new'}`;
  await writeFiles(
    Object.fromEntries(
      Object.entries(there).map(([name, value]) => [
        name,
        `kind: variable\nvariables: [{ name: TEAM, value: ${value} }]\n`,
      ]),
    ),
    folder,
  );
  const names = state === 'taken' ? { '../definitions/variable/TEAM.yaml': 'TEAM imported' } : {};
  const options = { folder, staging: '/imports', destination: `${folder}/deep/er/web.yaml`, imported, names };

  const staged = await stageProfileImport({ ...options, choice: 'reusable' });
  expect((await resolveProfile(staged.file)).profile).toEqual(before.profile);
  await saveStagedImport(staged, `${folder}/web.yaml`);

  expect((await resolveProfile(`${folder}/web.yaml`)).profile).toEqual(before.profile);
  expect(declaredReferences(await readFile(`${folder}/definitions/environment/production.yaml`, 'utf8'))).toEqual([
    state === 'taken' ? '../variable/TEAM imported.yaml' : '../variable/TEAM.yaml',
  ]);

  const again = await stageProfileImport({ ...options, choice: 'reusable' });
  expect(again.definitions.map((definition) => definition.state)).toEqual(['same', 'same', 'same']);
});
