import { type Signal, signal } from '@preact/signals';
import { listProfiles } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import type { ProfileListing } from '../../src/app/profiles/profiles.js';
import { profileVersion, RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { type AppliedVersion, repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { rm } from '../../src/engine/files.js';
import { statusSentence } from '../../src/views/repositories/repository-profiles.js';
import { store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const folder = '/profiles';
const library = 'definitions/variable';
const team = `${library}/TEAM.yaml`;
const key = `${library}/KEY.yaml`;
const account = `${library}/ACCOUNT.yaml`;
const place = 'repositories/lunch/app.yaml';

function variable(name: string, value: string): string {
  return `kind: variable\nvariables: [{ name: ${name}, value: ${value} }]\n`;
}

const texts = {
  [team]: variable('TEAM', 'shared'),
  [key]: variable('KEY', 'k1'),
  [account]: variable('ACCOUNT', 'a1'),
  'base.yaml': 'repository: { has_wiki: false }\n',
  'node.yaml': `references: { variables: [${team}] }\nvariables: [{ name: NODE, value: "26" }, { name: OLD, absent: true }]\n`,
};

async function using(
  preferences: Readonly<Record<string, unknown>>,
  more: Readonly<Record<string, string>> = {},
): Promise<{
  readonly kept: ReturnType<typeof store>;
  readonly assignments: RepositoryProfiles;
  readonly listings: Signal<readonly ProfileListing[]>;
}> {
  await rm(folder, { recursive: true, force: true });
  await writeFiles({ ...texts, ...more }, folder);
  const kept = store(preferences);
  const listings = signal(await listProfiles(folder));
  const assignments = new RepositoryProfiles(kept, { listings, listed: signal(true), folder: signal(folder) });
  await assignments.check();
  return { kept, assignments, listings };
}

test('a repository shows the value that wins for each variable, and where it comes from', async () => {
  const { assignments } = await using(
    {
      [repositoryFoldersKey]: [{ name: 'Apps', repositories: ['lunch/app'], profiles: ['node.yaml', team, key] }],
      [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml', account] } },
    },
    { [place]: 'kind: repository\napply_to: lunch/app\nvariables: [{ name: key, value: mine }]\n' },
  );

  expect(assignments.variablesOf('lunch/app')).toEqual([
    { name: 'NODE', value: '26', from: { profile: 'node.yaml' } },
    { name: 'OLD', value: undefined, from: { profile: 'node.yaml' } },
    { name: 'TEAM', value: 'shared', from: 'folder' },
    { name: 'ACCOUNT', value: 'a1', from: 'shared' },
    { name: 'KEY', value: 'mine', from: 'own-settings' },
  ]);
});

test("a repository's secrets are listed with what lists them, and an environment's go with the last profile that has it", async () => {
  const environment = 'definitions/environment/store.yaml';
  const { assignments } = await using(
    { [repositoryProfilesKey]: { 'lunch/app': { profiles: ['ci.yaml', 'ios.yaml'] } } },
    {
      'ci.yaml':
        'secrets: [{ name: npm_token }, { name: LATER, draft: true }]\nenvironments: [{ name: QA, secrets: [{ name: OLD }] }, { name: gone, secrets: [{ name: KEY }] }]\n',
      'ios.yaml':
        'secrets: [{ name: NPM_TOKEN }, { name: CERT }]\nenvironments: [{ name: qa, secrets: [{ name: CERT }] }, { name: gone, absent: true }]\n',
      [environment]: 'kind: environment\nenvironments: [{ name: store, secrets: [{ name: ASC_KEY }] }]\n',
      [place]: `kind: repository\napply_to: lunch/app\nreferences: { environments: [../../${environment}] }\nsecrets: [{ name: CERT }, { name: MINE }]\n`,
    },
  );

  expect(assignments.secretsOf('lunch/app')).toEqual([
    {
      environment: undefined,
      secrets: [
        { name: 'NPM_TOKEN', from: { profile: 'ci.yaml' } },
        { name: 'CERT', from: { profile: 'ios.yaml' } },
        { name: 'MINE', from: 'own-settings' },
      ],
    },
    { environment: 'qa', secrets: [{ name: 'CERT', from: { profile: 'ios.yaml' } }] },
    { environment: 'store', secrets: [{ name: 'ASC_KEY', from: 'shared' }] },
  ]);
  expect(assignments.secretsOf('lunch/api')).toEqual([]);
});

test('a shared variable that the own settings link shows as shared', async () => {
  const { assignments } = await using(
    {},
    { [place]: `kind: repository\napply_to: lunch/app\nreferences: { variables: [../../${team}] }\n` },
  );

  expect(assignments.variablesOf('lunch/app')).toEqual([{ name: 'TEAM', value: 'shared', from: 'shared' }]);
});

test('a shared variable shows its value before its file is read, and as missing once its file is gone', async () => {
  const { assignments, listings } = await using({});
  await assignments.setVariables('lunch/app', [team]);

  expect(assignments.variablesOf('lunch/app')).toEqual([{ name: 'TEAM', value: 'shared', from: 'shared' }]);

  await rm(`${folder}/${team}`);
  listings.value = await listProfiles(folder);
  await assignments.check();

  expect(assignments.variablesOf('lunch/app')).toEqual([
    { name: 'TEAM', value: undefined, from: 'shared', isMissing: true },
  ]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'missing', missing: [team], unreadable: [] });
  expect(statusSentence(assignments.status('lunch/app'), assignments)).toBe(
    'TEAM is no longer in your variables. Remove or put back each one before applying.',
  );
});

test('saving the profiles or the variables of a repository keeps the other, what was applied, and ownership', async () => {
  const applied = [{ profile: 'base.yaml', version: 'v1' }];
  const { kept, assignments } = await using({
    [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml', team], authoritative: ['labels'], applied } },
  });
  const saved = (): unknown => kept.kept[repositoryProfilesKey];

  assignments.setProfiles('lunch/app', ['node.yaml', 'base.yaml']);
  expect(saved()).toEqual({
    'lunch/app': { profiles: ['node.yaml', 'base.yaml', team], authoritative: ['labels'], applied },
  });
  await assignments.setVariables('lunch/app', [key]);
  expect(saved()).toEqual({
    'lunch/app': { profiles: ['node.yaml', 'base.yaml', key], authoritative: ['labels'], applied },
  });
  assignments.setProfiles('lunch/app', [], []);
  expect(saved()).toEqual({ 'lunch/app': { profiles: [key], applied } });
  await assignments.setVariables('lunch/app', []);
  expect(saved()).toBeUndefined();
});

test('adding variables to several repositories is one save, and leaves out what each has', async () => {
  const { kept, assignments } = await using({
    [repositoryFoldersKey]: [{ name: 'Apps', repositories: ['lunch/docs'], profiles: [team] }],
    [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml', team] } },
  });
  const save = vi.spyOn(kept, 'save');

  const outcomes = [
    [team, 'already-there'],
    [key, 'added'],
  ];
  expect([...assignments.outcomesOfAddingVariables('lunch/app', [team, key])]).toEqual(outcomes);
  expect([...assignments.outcomesOfAddingVariables('lunch/docs', [team, key])]).toEqual(outcomes);
  await assignments.addVariables(['Lunch/App', 'lunch/docs', 'lunch/api'], [team, key]);

  expect(save).toHaveBeenCalledOnce();
  expect(kept.kept[repositoryProfilesKey]).toEqual({
    'lunch/app': { profiles: ['base.yaml', team, key] },
    'lunch/docs': { profiles: [key] },
    'lunch/api': { profiles: [team, key] },
  });
});

test('a changed variable marks a repository that has only variables, in words about variables', async () => {
  const { assignments, listings } = await using({ [repositoryProfilesKey]: { 'lunch/app': { profiles: [team] } } });
  const versions: AppliedVersion[] = [{ profile: team, version: await profileVersion(`${folder}/${team}`) }];
  await assignments.recordApplied('lunch/app', versions);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  await writeFiles({ [team]: variable('TEAM', 'new') }, folder);
  listings.value = await listProfiles(folder);
  await assignments.check();

  expect(assignments.changedRepositories.value).toEqual(['lunch/app']);
  expect(statusSentence(assignments.status('lunch/app'), assignments)).toBe('TEAM changed since the last apply.');
  expect(assignments.nounsOf([team])).toEqual({ noun: 'variable', nouns: 'variables' });
});

test('a listed file is a variable by its kind, wherever it is kept', async () => {
  const { assignments } = await using(
    {},
    {
      'shared/REGION.yaml': variable('REGION', 'eu'),
      [`${library}/kindless.yaml`]: 'repository: { has_wiki: true }\n',
    },
  );

  expect(
    ['shared/REGION.yaml', `${library}/kindless.yaml`, `${library}/GONE.yaml`].map(assignments.isVariable),
  ).toEqual([true, false, true]);
});

test('variables take no tag from a profile', async () => {
  const { assignments } = await using({}, { 'team.yaml': 'repository: { has_wiki: true }\n' });

  expect([...assignments.tags.value.keys()]).toEqual(['base.yaml', 'node.yaml', 'team.yaml']);
  expect(assignments.tagOf('team.yaml')).toBe('team');
});
