import { type Signal, signal } from '@preact/signals';
import { listProfiles } from '@repotted/core';
import { expect, test } from 'vitest';

import { FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { Apply } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { reviewSections } from '../../src/app/apply/comparison.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { writeFile } from '../../src/engine/files.js';
import { store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const folder = '/profiles';
const base = { file: `${folder}/base.yaml`, name: 'base', folder };

interface Uses {
  readonly folderProfiles?: readonly string[];
  readonly own?: readonly string[];
}

async function assignmentsOf(
  texts: Readonly<Record<string, string>>,
  uses: Readonly<Record<string, Uses>>,
  listings: Signal<Awaited<ReturnType<typeof listProfiles>>> = signal([]),
): Promise<RepositoryProfiles> {
  await writeFiles(texts, folder);
  const preferences = store({
    [repositoryFoldersKey]: Object.entries(uses).flatMap(([repository, { folderProfiles }]) =>
      folderProfiles === undefined
        ? []
        : [{ name: `Folder of ${repository}`, repositories: [repository], profiles: folderProfiles }],
    ),
    [repositoryProfilesKey]: Object.fromEntries(
      Object.entries(uses).map(([repository, { own = [] }]) => [repository, { profiles: own }]),
    ),
  });
  listings.value = await listProfiles(folder);
  return new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
}

function rows(apply: Apply): string[] {
  const state = apply.state.value;
  return state.kind === 'reviewed' ? state.sections.flatMap((section) => section.rows.map((row) => row.key)) : [];
}

const wikiAndProjectsOff = 'repository: { has_wiki: false, has_projects: false }\n';
const wikiOn = 'repository: { has_wiki: true }\n';

test('one profile applied by itself leaves a setting to the higher-priority profile that sets it otherwise', async () => {
  const github = new FakeGitHub();
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'docs.yaml': wikiOn },
    { 'lunch/app': { folderProfiles: ['base.yaml'], own: ['docs.yaml'] } },
  );
  const apply = new Apply(github, () => undefined, undefined, assignments);

  await apply.start('lunch/app', base);
  await apply.review();

  expect(rows(apply)).toEqual(['repository.has_projects']);
  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.skippedSettings : []).toMatchObject([
    {
      label: 'Wiki',
      value: 'Off',
      reason: 'Not applied: this repository gets it from docs, which applies after base.',
    },
  ]);
});

test('a profile the repository does not use applies as a whole, since it is added after the others', async () => {
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'docs.yaml': wikiOn },
    { 'lunch/app': { own: ['docs.yaml'] } },
  );
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.start('lunch/app', base);
  await apply.review();

  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki']);
  await apply.apply();
  expect(assignments.profilesOf('lunch/app')).toEqual(['docs.yaml', 'base.yaml']);
});

test('all profiles together show what is overridden under the change that a later profile makes', async () => {
  const assignments = await assignmentsOf(
    { 'base.yaml': 'repository: { has_wiki: false, has_projects: true }\n', 'docs.yaml': wikiAndProjectsOff },
    { 'lunch/app': { own: ['base.yaml', 'docs.yaml'] } },
  );
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.startFromProfiles(
    'lunch/app',
    assignments.profilesOf('lunch/app').map((path) => assignments.fileOf(path)),
  );
  await apply.review();

  const state = apply.state.value;
  const [section] = state.kind === 'reviewed' ? reviewSections(state.sections, state.skippedSettings) : [];
  expect(section?.rows.map((row) => [row.key, row.kind])).toEqual([
    ['repository.has_projects', 'changes'],
    ['repository.has_projects', 'skipped'],
    ['repository.has_wiki', 'changes'],
  ]);
});

test('a ruleset another profile overrides is left out whole and named', async () => {
  const assignments = await assignmentsOf(
    {
      'base.yaml': 'rulesets: [{ name: Main, enforcement: active }]\n',
      'docs.yaml': 'rulesets: [{ name: Main, enforcement: disabled }]\n',
    },
    { 'lunch/app': { own: ['base.yaml', 'docs.yaml'] } },
  );
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.start('lunch/app', base);
  await apply.review();

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? [state.sections, state.skippedSettings] : []).toMatchObject([
    [],
    [{ section: 'rulesets', label: 'Main', key: 'ruleset', about: { section: 'rulesets', key: 'Main' } }],
  ]);
});

test('a batch of one profile does the same for each repository, by its own profiles', async () => {
  const github = new FakeFleet(['lunch/app', 'lunch/api'].map((name) => new FakeGitHub({}, name)));
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'docs.yaml': wikiOn },
    { 'lunch/app': { own: ['base.yaml', 'docs.yaml'] }, 'lunch/api': { own: ['docs.yaml', 'base.yaml'] } },
  );
  const batch = new BatchApply(github, () => undefined, assignments);

  await batch.start(['lunch/app', 'lunch/api'], base);

  expect(
    batch.members.value.map((member) => [
      member.repository,
      member.sections.flatMap((section) => section.rows.map((row) => row.key)),
    ]),
  ).toEqual([
    ['lunch/app', ['repository.has_projects']],
    ['lunch/api', ['repository.has_projects', 'repository.has_wiki']],
  ]);
});

test('a batch leaves out and names a repository whose other profiles cannot be read, and writes nothing to it', async () => {
  const github = new FakeFleet(['lunch/app', 'lunch/api'].map((name) => new FakeGitHub({}, name)));
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'broken.yaml': 'repository: [\n' },
    { 'lunch/app': { own: ['base.yaml', 'broken.yaml'] }, 'lunch/api': { own: ['base.yaml'] } },
  );
  const batch = new BatchApply(github, () => undefined, assignments);

  await batch.start(['lunch/app', 'lunch/api'], base);

  const state = batch.state.value;
  expect(state.kind === 'reviewed' ? state.leftOutReasons : []).toEqual([
    expect.stringMatching(/^lunch\/app: .*broken\.yaml/u),
  ]);
  expect(batch.members.value.map((member) => [member.repository, member.status])).toEqual([
    ['lunch/api', 'changes'],
    ['lunch/app', 'left-out'],
  ]);

  await batch.leaveOutRepository('lunch/app', false);
  const putBack = batch.state.value;
  expect(putBack.kind === 'reviewed' ? putBack.leftOutReasons : []).toHaveLength(1);
  expect(batch.members.value.find((member) => member.repository === 'lunch/app')?.status).toBe('left-out');

  await writeFile(`${folder}/broken.yaml`, wikiOn);
  await batch.leaveOutRepository('lunch/app', false);
  const readable = batch.members.value.find((member) => member.repository === 'lunch/app');
  expect(readable?.sections.flatMap((section) => section.rows.map((row) => row.key))).toEqual([
    'repository.has_projects',
  ]);

  assignments.setProfiles('lunch/app', ['base.yaml']);
  await batch.reviewAgain();
  const usesOnlyBase = batch.members.value.find((member) => member.repository === 'lunch/app');
  expect(usesOnlyBase?.sections.flatMap((section) => section.rows.map((row) => row.key))).toEqual([
    'repository.has_projects',
    'repository.has_wiki',
  ]);
});

test("a repository's own settings and a later profile both keep what they set, alone and in a batch", async () => {
  const github = new FakeFleet(['lunch/app', 'lunch/api'].map((name) => new FakeGitHub({}, name)));
  const assignments = await assignmentsOf(
    {
      'base.yaml': 'repository: { has_wiki: false, has_projects: false, has_issues: false }\n',
      'docs.yaml': wikiOn,
      'repositories/lunch/app.yaml': 'kind: repository\napply_to: lunch/app\nrepository: { has_projects: true }\n',
    },
    { 'lunch/app': { own: ['base.yaml', 'docs.yaml'] }, 'lunch/api': { own: ['base.yaml'] } },
  );
  const reasons = [
    'Not applied: this repository gets it from docs, which applies after base.',
    "Not applied: this repository's own settings set it, over base.",
  ];

  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.start('lunch/app', base);
  await apply.review();
  const state = apply.state.value;
  expect(rows(apply)).toEqual(['repository.has_issues']);
  expect(state.kind === 'reviewed' ? state.skippedSettings.map((row) => row.reason).toSorted() : []).toEqual(reasons);

  const batch = new BatchApply(github, () => undefined, assignments);
  await batch.start(['lunch/app', 'lunch/api'], base);
  const [app, api] = ['lunch/app', 'lunch/api'].map((name) =>
    batch.members.value.find((member) => member.repository === name),
  );
  expect(app?.sections.flatMap((section) => section.rows.map((row) => row.key))).toEqual(['repository.has_issues']);
  expect(app?.skippedSettings.map((row) => row.reason).toSorted()).toEqual(reasons);
  expect(api?.sections.flatMap((section) => section.rows)).toHaveLength(3);
});

test('own settings that a sync brings in during an apply are never left out of it', async () => {
  const github = new FakeFleet(['lunch/app', 'lunch/api'].map((name) => new FakeGitHub({}, name)));
  const listings = signal<Awaited<ReturnType<typeof listProfiles>>>([]);
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'docs.yaml': wikiOn },
    { 'lunch/app': { own: ['docs.yaml'] }, 'lunch/api': {} },
    listings,
  );
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.start('lunch/app', base);
  await apply.review();
  const batch = new BatchApply(github, () => undefined, assignments);
  await batch.start(['lunch/app', 'lunch/api'], base);

  await writeFiles(
    { 'repositories/lunch/app.yaml': 'kind: repository\napply_to: lunch/app\nrepository: { has_projects: true }\n' },
    folder,
  );
  listings.value = await listProfiles(folder);

  await apply.apply();
  expect(apply.state.value.kind).toBe('failed');
  await apply.reviewAgain();
  expect(rows(apply)).toEqual(['repository.has_wiki']);
  const startedOver = apply.state.value;
  expect(startedOver.kind === 'reviewed' ? startedOver.notice : '').toContain('this apply started over');

  await batch.reviewAgain();
  const state = batch.state.value;
  expect(state.kind === 'reviewed' ? state.leftOutReasons : []).toEqual([
    'lunch/app: Its own settings changed since this batch started. Start a new one to apply to it.',
  ]);
  expect(batch.members.value.map((member) => [member.repository, member.status])).toEqual([
    ['lunch/api', 'changes'],
    ['lunch/app', 'left-out'],
  ]);
});

test('a profile that is not in the profiles folder overrides nothing, and the review says so', async () => {
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff },
    { 'lunch/app': { own: ['base.yaml', 'deleted.yaml'] } },
  );
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.start('lunch/app', base);
  await apply.review();

  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki']);
  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.warnings.map((note) => note.text) : []).toEqual([
    "deleted isn't in your profiles, so this apply can't leave out what it would override.",
  ]);
});

test('an apply under review follows a change to the profiles its repository uses, and keeps its one-off edits', async () => {
  const github = new FakeGitHub();
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'docs.yaml': wikiOn, 'other.yaml': 'repository: { has_issues: false }\n' },
    { 'lunch/app': { own: ['base.yaml', 'other.yaml'] } },
  );
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.start('lunch/app', base);
  await apply.review();
  await apply.leaveOut('repository.has_projects', true);
  expect(rows(apply)).toEqual(['repository.has_wiki']);

  assignments.setProfiles('lunch/app', ['base.yaml', 'docs.yaml']);
  await apply.apply();
  expect(apply.state.value.kind).toBe('failed');
  expect(github.writes).toEqual([]);

  await apply.reviewAgain();
  expect(rows(apply)).toEqual([]);
});

test('an apply of all the profiles a repository uses says that it started over when they changed', async () => {
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
  });
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'other.yaml': 'repository: { has_issues: false }\n' },
    { 'lunch/app': { own: ['base.yaml'] } },
  );
  assignments.setProfiles('lunch/app', ['base.yaml'], ['labels']);
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.start('lunch/app', base);
  await apply.setAuthoritative([]);
  await apply.review();
  await apply.leaveOut('repository.has_projects', true);
  expect(rows(apply)).toEqual(['repository.has_wiki']);

  assignments.setProfiles('lunch/app', ['base.yaml', 'other.yaml']);
  await apply.apply();
  expect(apply.state.value.kind).toBe('failed');
  await apply.reviewAgain();

  expect(rows(apply)).toEqual([
    'repository.has_issues',
    'repository.has_projects',
    'repository.has_wiki',
    'label removed',
  ]);
  expect(apply.state.value).toMatchObject({
    leftOut: [],
    notice:
      "The repository's profiles, variables or ownership changed, so this apply started over. What you had left out, edited or changed about full ownership is back as it was saved.",
  });
});

test('profiles of the same name are told apart by their folders', async () => {
  const assignments = await assignmentsOf(
    { 'base.yaml': wikiAndProjectsOff, 'apps/base.yaml': wikiOn },
    { 'lunch/app': { own: ['base.yaml', 'apps/base.yaml'] } },
  );
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.start('lunch/app', base);
  await apply.review();

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.skippedSettings.map((row) => row.reason) : []).toEqual([
    'Not applied: this repository gets it from apps/base, which applies after base.',
  ]);
});
