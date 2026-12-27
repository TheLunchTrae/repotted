import { type Signal, signal } from '@preact/signals';
import { listProfiles } from '@repotted/core';
import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import {
  answered,
  FakeFleet,
  FakeGitHub,
  liveEnvironment,
  liveRuleset,
} from '../../../core/tests/support/fake-github.js';
import { holdRequests } from '../../../core/tests/support/hold-requests.js';
import { Apply } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import {
  type Change,
  type SaveOptions,
  SharedPreferences,
  preferencesFile,
} from '../../src/app/preferences/shared-preferences.js';
import type { ProfileListing } from '../../src/app/profiles/profiles.js';
import { changedInView, reviewAssignedProfiles } from '../../src/app/repositories/profile-reviews.js';
import { profileVersion, RepositoryProfiles, tagsFor } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import * as files from '../../src/engine/files.js';
import { mkdir, rm, writeFile } from '../../src/engine/files.js';
import { memory, store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const folder = '/profiles';

async function profiles(texts: Readonly<Record<string, string>>): Promise<Signal<readonly ProfileListing[]>> {
  await mkdir(folder, { recursive: true });
  await writeFiles(texts, folder);
  return signal(await listProfiles(folder));
}

function assignmentsWith(
  preferences: ReturnType<typeof store>,
  listings: Signal<readonly ProfileListing[]> = signal([]),
): RepositoryProfiles {
  return new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
}

test('a shared environment edit marks the definition and the profiles that reference it changed without writing GitHub', async () => {
  const listings = await profiles({
    'production.yaml': 'kind: environment\nenvironments: [{ name: production, wait_timer: 5 }]\n',
    'service.yaml': 'references: { environments: [./production.yaml] }\nrepository: { has_wiki: false }\n',
  });
  const preferences = store();
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/direct', ['production.yaml']);
  assignments.setProfiles('lunch/service', ['service.yaml']);
  await assignments.check();
  for (const [repository, profile] of [
    ['lunch/direct', 'production.yaml'],
    ['lunch/service', 'service.yaml'],
  ] as const) {
    await assignments.recordApplied(repository, [{ profile, version: await profileVersion(`${folder}/${profile}`) }]);
    expect(assignments.status(repository)).toEqual({ kind: 'current' });
  }

  await writeFile(
    `${folder}/production.yaml`,
    'kind: environment\nenvironments: [{ name: production, wait_timer: 30 }]\n',
  );
  listings.value = await listProfiles(folder);
  await assignments.check();

  expect(assignments.status('lunch/direct')).toMatchObject({ kind: 'changed', changed: ['production.yaml'] });
  expect(assignments.status('lunch/service')).toMatchObject({ kind: 'changed', changed: ['service.yaml'] });
});

test('checking again after an apply is recorded works out no version of a profile that has not changed', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);
  await assignments.check();
  const digest = vi.spyOn(crypto.subtle, 'digest');

  await assignments.recordApplied('lunch/app', [
    { profile: 'base.yaml', version: await profileVersion(`${folder}/base.yaml`) },
  ]);
  await assignments.check();

  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(digest).not.toHaveBeenCalled();
});

test('a record kept for later is saved only over what was saved when its apply was written', async () => {
  const assignments = assignmentsWith(store());
  assignments.setProfiles('lunch/app', ['base.yaml']);
  assignments.setProfiles('lunch/api', ['base.yaml']);
  const whenWritten = { app: assignments.savedStateOf('lunch/app'), api: assignments.savedStateOf('lunch/api') };
  const older = [{ profile: 'base.yaml', version: 'older' }];
  await assignments.recordApplied('lunch/app', [{ profile: 'base.yaml', version: 'newer' }]);
  assignments.setProfiles('lunch/api', []);

  expect(
    await assignments.recordApplied('lunch/app', older, [], { notify: false, onlyOverSavedState: whenWritten.app }),
  ).toBe(true);
  expect(
    await assignments.recordAdded('lunch/api', 'added.yaml', 'older', [], {
      notify: false,
      onlyOverSavedState: whenWritten.api,
    }),
  ).toBe(true);
  expect(assignments.assignment('lunch/app')?.applied).toEqual([{ profile: 'base.yaml', version: 'newer' }]);
  expect(assignments.assignment('lunch/api')).toBeUndefined();

  const stillAsWritten = assignments.savedStateOf('lunch/app');
  await assignments.recordApplied('lunch/app', older, [], { notify: false, onlyOverSavedState: stillAsWritten });
  expect(assignments.assignment('lunch/app')?.applied).toEqual(older);
});

test('makes a short tag of each name that is its own and not that of own settings', () => {
  const tags = tagsFor([
    'npm-package.yaml',
    'npm-cli.yaml',
    'npm.yaml',
    'base.yaml',
    'web/base.yaml',
    'a-very-long-profile-name.yaml',
  ]);

  expect(Object.fromEntries(tags)).toEqual({
    'a-very-long-profile-name.yaml': 'a',
    'base.yaml': 'base',
    'npm-cli.yaml': 'npm',
    'npm-package.yaml': 'npm-package',
    'npm.yaml': 'npm2',
    'web/base.yaml': 'base2',
  });
  expect([...tagsFor(['own-rules.yaml', 'own.yaml']).values()]).toEqual(['own-rules', 'own2']);
  expect(tagsFor(['x/a.yaml', 'y/a.yaml', 'z/a.yaml']).get('z/a.yaml')).toBe('a3');
  expect(tagsFor(['documentation.yaml']).get('documentation.yaml')).toBe('documentatio');
});

test('a saved ownership section the app does not offer is dropped without losing other assignments', () => {
  const preferences = store({
    [repositoryProfilesKey]: {
      'lunch/app': { profiles: ['base.yaml'], authoritative: ['actions', 'autolinks', 'rulesets'] },
      'lunch/api': { profiles: ['base.yaml'] },
    },
  });
  const assignments = assignmentsWith(preferences);

  expect(assignments.authoritativeOf('lunch/app')).toEqual(['rulesets']);
  assignments.setProfiles('lunch/app', ['base.yaml']);

  expect(preferences.kept[repositoryProfilesKey]).toEqual({
    'lunch/app': { profiles: ['base.yaml'], authoritative: ['rulesets'] },
    'lunch/api': { profiles: ['base.yaml'] },
  });
});

test('keeps a list of profiles for each repository, by any case of its name, and forgets an empty one', () => {
  const preferences = store();
  const assignments = assignmentsWith(preferences);

  assignments.setProfiles('Lunch/App', ['base.yaml', 'web/node.yaml', 'base.yaml']);

  expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml', 'web/node.yaml']);
  expect(preferences.kept[repositoryProfilesKey]).toEqual({
    'lunch/app': { profiles: ['base.yaml', 'web/node.yaml'] },
  });
  expect(assignments.repositoriesWithProfiles.value).toEqual(['lunch/app']);

  assignments.setProfiles('lunch/app', []);

  expect(preferences.kept[repositoryProfilesKey]).toBeUndefined();
});

test('tells a repository given profiles from one that never was', () => {
  const assignments = assignmentsWith(store());
  assignments.setProfiles('Lunch/App', ['base.yaml']);

  expect(assignments.wasSetUp('lunch/app')).toBe(true);
  expect(assignments.wasSetUp('lunch/docs')).toBe(false);
  assignments.setProfiles('lunch/app', []);
  expect(assignments.wasSetUp('lunch/app')).toBe(false);
});

test('reads a hand-edited list that is not one as no profiles', () => {
  const preferences = store({ [repositoryProfilesKey]: { 'lunch/app': { profiles: 'base.yaml' } } });
  const assignments = assignmentsWith(preferences);

  expect(assignments.profilesOf('lunch/app')).toEqual([]);
});

test('inherits folder profiles before its own and notices moves made elsewhere without applying', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_projects: false }\n',
    'web.yaml': 'repository: { has_issues: false }\n',
  });
  const preferences = store({
    [repositoryFoldersKey]: [{ name: 'Packages', repositories: ['Lunch/App'], profiles: ['base.yaml', 'node.yaml'] }],
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['node.yaml', 'web.yaml']);

  expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml', 'node.yaml', 'web.yaml']);
  expect(assignments.repositoriesWithProfiles.value).toContain('lunch/app');
  await assignments.check();
  await assignments.recordApplied(
    'lunch/app',
    await Promise.all(
      assignments.profilesOf('lunch/app').map(async (profile) => ({
        profile,
        version: await profileVersion(`${folder}/${profile}`),
      })),
    ),
  );
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  preferences.update(repositoryFoldersKey, () => [
    { name: 'Sites', repositories: ['lunch/app'], profiles: ['web.yaml'] },
  ]);
  await assignments.check();

  expect(assignments.profilesOf('lunch/app')).toEqual(['web.yaml', 'node.yaml']);
  expect(assignments.status('lunch/app')).toMatchObject({
    kind: 'changed',
    removed: ['base.yaml'],
    reordered: true,
  });
});

test('records an apply of inherited profiles without copying them to the repository', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const preferences = store({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app'], profiles: ['base.yaml'] }],
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);
  await apply.startFromProfiles('lunch/app', [`${folder}/base.yaml`]);
  await apply.review();
  await apply.apply();
  await assignments.check();

  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(preferences.kept[repositoryProfilesKey]).toMatchObject({ 'lunch/app': { profiles: [] } });
  preferences.update(repositoryFoldersKey, () => undefined);
  expect(assignments.profilesOf('lunch/app')).toEqual([]);
});

test('a batch reviews folder then own layers and records only complete successful applies', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_projects: false }\n',
    'web.yaml': 'repository: { has_wiki: true }\n',
  });
  const names = ['lunch/app', 'lunch/api', 'lunch/web'];
  const preferences = store({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: names, profiles: ['base.yaml', 'node.yaml'] }],
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/web', ['web.yaml']);
  await assignments.check();
  const fakes = names.map((name) => new FakeGitHub({}, name));
  const github = new FakeFleet(fakes);
  const batch = new BatchApply(github, () => undefined, assignments);
  const apply = new Apply(github, () => undefined, undefined, assignments);
  const review = reviewAssignedProfiles(names, assignments, apply, batch);
  expect(review.path).toBe('/batch');
  await review.work;

  expect(batch.state.value.kind).toBe('reviewed');
  expect(fakes.flatMap((fake) => fake.calls).every((call) => call.method === 'GET')).toBe(true);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
  await batch.leaveOut('lunch/api', 'repository.has_wiki', true);
  const app = fakes[0];
  if (app !== undefined) {
    app.state.repository['has_wiki'] = false;
  }
  await batch.apply();

  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 1 });
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
  expect(assignments.status('lunch/api')).toEqual({ kind: 'not-applied' });
  expect(assignments.status('lunch/web')).toEqual({ kind: 'current' });
  expect(fakes[1]?.state.repository).toMatchObject({ has_wiki: true, has_projects: false });
  expect(fakes[2]?.state.repository).toMatchObject({ has_wiki: true, has_projects: false });
  expect(assignments.ownProfilesOf('lunch/web')).toEqual(['web.yaml']);
});

test('an in-line batch can be marked as applied without writing settings', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: true }\n' });
  const names = ['lunch/app', 'lunch/api'];
  const assignments = assignmentsWith(
    store({
      [repositoryFoldersKey]: [{ name: 'Work', repositories: names, profiles: ['base.yaml'] }],
    }),
    listings,
  );
  await assignments.check();
  const fakes = names.map((name) => new FakeGitHub({}, name));
  const batch = new BatchApply(new FakeFleet(fakes), () => undefined, assignments);
  await batch.startFromProfiles(
    names.map((repository) => ({
      repository,
      files: [`${folder}/base.yaml`],
    })),
  );

  expect(batch.ready.value).toEqual([]);
  expect(batch.canRecordWithoutChanges.value).toBe(true);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
  const shown = new Set<string>();
  batch.state.subscribe((state) => {
    if (state.kind === 'applying') {
      const { writes, finished, total } = state.progress;
      shown.add(`${writes ? 'writing' : 'checking'} ${finished} of ${total}`);
    }
  });
  await batch.apply();
  expect([...shown]).toEqual(['checking 0 of 2', 'checking 1 of 2', 'checking 2 of 2']);

  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
  expect(names.map((name) => assignments.status(name))).toEqual([{ kind: 'current' }, { kind: 'current' }]);
  expect(fakes.flatMap((fake) => fake.calls).every((call) => call.method === 'GET')).toBe(true);
});

test('a move review that lands late cannot advance a newer apply from its edits', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const assignments = assignmentsWith(
    store({
      [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app'], profiles: ['base.yaml'] }],
    }),
    listings,
  );
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const write = files.writeFile;
  vi.spyOn(files, 'writeFile').mockImplementationOnce(async (...args) => {
    entered.resolve(undefined);
    await held.promise;
    return write(...args);
  });
  const github = new FakeFleet([new FakeGitHub(), new FakeGitHub({}, 'lunch/other')]);
  const apply = new Apply(github, () => undefined);
  const batch = new BatchApply(github, () => undefined);
  const late = reviewAssignedProfiles(['lunch/app'], assignments, apply, batch);
  await entered.promise;
  await apply.close();
  await apply.start('lunch/other', { file: `${folder}/base.yaml`, name: 'base', folder });
  expect(apply.state.value).toMatchObject({ kind: 'editing', repository: 'lunch/other' });

  held.resolve(undefined);
  await late.work;

  expect(apply.state.value).toMatchObject({ kind: 'editing', repository: 'lunch/other' });
});

test.each(['single', 'batch'] as const)(
  'a move opens its review while a %s write is queued, which carries on',
  async (kind) => {
    const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
    const assignments = assignmentsWith(
      store({
        [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app', 'lunch/api'], profiles: ['base.yaml'] }],
      }),
      listings,
    );
    let writing = false;
    const app = new FakeGitHub();
    const fleet = new FakeFleet([app, new FakeGitHub({}, 'lunch/api')]);
    const github = holdRequests(fleet, (method) => writing && method !== 'GET');
    const apply = new Apply(github, () => undefined);
    const batch = new BatchApply(github, () => undefined);
    const profile = { file: `${folder}/base.yaml`, name: 'base', folder };
    if (kind === 'single') {
      await apply.startReview('lunch/app', [profile.file]);
    } else {
      await batch.start(['lunch/app'], profile);
    }
    writing = true;
    const pending = kind === 'single' ? apply.apply() : batch.apply();
    await github.entered;

    writing = false;
    const review = reviewAssignedProfiles(['lunch/api'], assignments, apply, batch);
    expect(review.path).toBe('/apply');
    await review.work;
    expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/api' });

    github.release();
    await pending;
    expect(app.state.repository).toMatchObject({ has_wiki: false });
    expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/api' });
  },
);

test('tells a repository whose profiles changed since the last apply from one up to date', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_issues: true }\n',
  });
  const preferences = store();
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);

  expect(assignments.status('lunch/app')).toEqual({ kind: 'checking' });
  await assignments.check();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });

  await assignments.recordApplied('lunch/app', [
    { profile: 'base.yaml', version: await profileVersion(`${folder}/base.yaml`) },
    { profile: 'node.yaml', version: await profileVersion(`${folder}/node.yaml`) },
  ]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  await writeFile(`${folder}/node.yaml`, 'repository: { has_issues: false }\n');
  await assignments.check();
  expect(assignments.status('lunch/app')).toEqual({
    kind: 'changed',
    changed: ['node.yaml'],
    notApplied: [],
    removed: [],
    reordered: false,
  });

  assignments.setProfiles('lunch/app', ['node.yaml', 'base.yaml']);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', reordered: true });
});

test('a draft or a comment changes no version, since neither changes what applies', async () => {
  await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const before = await profileVersion(`${folder}/base.yaml`);

  await writeFile(
    `${folder}/base.yaml`,
    '# Kept for every repository.\nrepository: { has_wiki: false }\ndrafts:\n  repository: { has_projects: false }\n',
  );

  expect(await profileVersion(`${folder}/base.yaml`)).toBe(before);
});

test('names a profile that is gone or cannot be read, which stops an apply of the list', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'broken.yaml': 'repository: { has_wiki: maybe }\n',
  });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'gone.yaml', 'broken.yaml']);

  expect(assignments.status('lunch/app')).toEqual({
    kind: 'missing',
    missing: ['gone.yaml'],
    unreadable: ['broken.yaml'],
  });
});

test("an apply of a repository's own profiles records each one's version, and one of another profile can add it", async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_projects: false }\n',
  });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined, undefined, assignments);

  await apply.start('lunch/app', { file: `${folder}/base.yaml`, name: 'base', folder });
  await apply.review();
  expect(apply.state.value).toMatchObject({ assignment: { kind: 'add', profileName: 'base' } });
  await apply.apply();

  await assignments.check();
  expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml']);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  await apply.start('lunch/app', { file: `${folder}/node.yaml`, name: 'node', folder });
  await apply.review();
  apply.addToRepositoryProfiles.value = false;
  await apply.apply();

  expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml']);

  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);
  await assignments.check();
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', notApplied: ['node.yaml'] });
  await apply.startFromProfiles(
    'lunch/app',
    assignments.profilesOf('lunch/app').map((profilePath) => assignments.fileOf(profilePath)),
  );
  await apply.review();
  expect(apply.state.value).toMatchObject({ assignment: { kind: 'own' } });
  // The node profile was applied once already, so the repository has what the two set.
  expect(apply.canApply.value).toBe(false);
  expect(apply.canRecordWithoutChanges.value).toBe(true);

  await apply.apply();

  expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 0 });
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test('an apply of a profile kept outside the profiles folder offers nothing to add', async () => {
  await profiles({});
  await mkdir('/built-in', { recursive: true });
  await writeFile('/built-in/protect.yaml', 'repository: { has_wiki: false }\n');
  const assignments = assignmentsWith(store());
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);

  await apply.start('lunch/app', { file: '/built-in/protect.yaml', name: 'protect', folder: '/built-in' });
  await apply.review();
  await apply.apply();

  expect(assignments.profilesOf('lunch/app')).toEqual([]);
});

const twoProfiles = {
  'base.yaml': 'repository: { has_wiki: false }\n',
  'node.yaml': 'repository: { has_projects: false }\nlabels:\n  - name: bug\n    color: d73a4a\n',
};

async function appliedTogether(
  assignments: RepositoryProfiles,
  github: FakeGitHub,
  profilePaths: readonly string[],
): Promise<Apply> {
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.startFromProfiles(
    'lunch/app',
    profilePaths.map((profilePath) => assignments.fileOf(profilePath)),
  );
  await apply.review();
  return apply;
}

test('a profile taken out of the list since the last apply counts as a change', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);
  await (await appliedTogether(assignments, new FakeGitHub(), ['base.yaml', 'node.yaml'])).apply();
  await assignments.check();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  assignments.setProfiles('lunch/app', ['base.yaml']);

  expect(assignments.status('lunch/app')).toEqual({
    kind: 'changed',
    changed: [],
    notApplied: [],
    removed: ['node.yaml'],
    reordered: false,
  });
});

test('a profile that stops resolving after it was listed shows as unreadable, not as still being checked', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);
  await writeFile(`${folder}/node.yaml`, 'references: { rulesets: [gone.yaml] }\n');

  await assignments.check();

  expect(assignments.status('lunch/app')).toEqual({ kind: 'missing', missing: [], unreadable: ['node.yaml'] });
});

test('only the newest check of the versions counts', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);

  const older = assignments.check();
  // One more profile to read, so the newer check ends after the older one.
  assignments.setProfiles('lunch/api', ['base.yaml', 'node.yaml']);
  const newer = assignments.check();
  await older;

  expect(assignments.status('lunch/app')).toEqual({ kind: 'checking' });
  await newer;
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
});

test('an apply that leaves a change out records no versions, and a profile added that way counts as not applied', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);
  const apply = await appliedTogether(assignments, new FakeGitHub(), ['base.yaml', 'node.yaml']);

  await apply.leaveOut('labels/bug', true);
  expect(apply.state.value).toMatchObject({ assignment: { kind: 'own', recordsVersions: false } });
  await apply.apply();
  await assignments.check();

  expect(assignments.assignment('lunch/app')?.applied).toBeUndefined();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });

  assignments.setProfiles('lunch/app', []);
  const single = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);
  await single.start('lunch/app', { file: `${folder}/node.yaml`, name: 'node', folder });
  await single.review();
  await single.leaveOut('labels/bug', true);
  await single.apply();
  await assignments.check();

  expect(assignments.profilesOf('lunch/app')).toEqual(['node.yaml']);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
});

test('a profile counts as applied though GitHub refuses to list its secrets, unlike anything it could change', async () => {
  const listings = await profiles({
    'base.yaml':
      'repository: { has_wiki: false }\nsecrets: [{ name: KEY }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }] }]\n',
  });
  const refused = answered(403, 'Resource not accessible by integration');
  const reviewed = async (...refusedReads: readonly string[]): Promise<Apply> => {
    const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
    assignments.setProfiles('lunch/app', ['base.yaml']);
    const github = new FakeGitHub({ environments: [liveEnvironment('qa')] });
    for (const read of refusedReads) {
      github.fail(`GET /repos/lunch/app/${read}`, refused);
    }
    const apply = new Apply(github, () => undefined, undefined, assignments);
    await apply.startFromProfiles('lunch/app', [`${folder}/base.yaml`]);
    await apply.review();
    return apply;
  };

  const secretsRefused = await reviewed('environments/qa/secrets', 'actions/secrets');
  expect(secretsRefused.state.value).toMatchObject({ assignment: { kind: 'own', recordsVersions: true } });
  const environmentsRefused = await reviewed('environments');
  expect(environmentsRefused.state.value).toMatchObject({ assignment: { kind: 'own', recordsVersions: false } });
});

test('an apply with a one-off edit records no versions', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);
  await apply.startFromProfiles('lunch/app', [`${folder}/base.yaml`]);

  await apply.editor.value?.addEntry('labels', { name: 'docs', color: '0075ca' });
  await apply.review();

  expect(apply.state.value).toMatchObject({ assignment: { kind: 'own', recordsVersions: false } });
  expect(apply.canRecordWithoutChanges.value).toBe(false);
  await apply.apply();
  expect(assignments.assignment('lunch/app')?.applied).toBeUndefined();
});

test('an apply of the profiles in another order, or of some of them, records nothing', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);

  const reordered = await appliedTogether(assignments, new FakeGitHub(), ['node.yaml', 'base.yaml']);
  expect(reordered.state.value).toMatchObject({ assignment: { kind: 'none' } });
  await reordered.apply();
  const some = new Apply(new FakeGitHub(), () => undefined, undefined, assignments);
  await some.start('lunch/app', { file: `${folder}/base.yaml`, name: 'base', folder });
  await some.review();
  expect(some.state.value).toMatchObject({ assignment: { kind: 'none' } });
  await some.apply();

  expect(assignments.assignment('lunch/app')).toEqual({ profiles: ['base.yaml', 'node.yaml'] });
});

test('an apply GitHub refuses partway, or one of a repository that changed since the review, records nothing', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);

  const refusing = new FakeGitHub().fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);
  const refused = await appliedTogether(assignments, refusing, ['base.yaml', 'node.yaml']);
  await refused.apply();
  expect(refused.state.value).toMatchObject({ kind: 'reviewed' });
  await refused.close();

  const changing = new FakeGitHub();
  const stale = await appliedTogether(assignments, changing, ['base.yaml', 'node.yaml']);
  changing.state.repository['has_projects'] = false;
  await stale.apply();
  expect(stale.state.value).toMatchObject({ kind: 'reviewed' });

  expect(assignments.assignment('lunch/app')).toEqual({ profiles: ['base.yaml', 'node.yaml'] });
});

test('an apply recorded after its repository stopped using any profile adds nothing back', async () => {
  const listings = await profiles(twoProfiles);
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);
  const apply = await appliedTogether(assignments, new FakeGitHub(), ['base.yaml']);

  assignments.setProfiles('lunch/app', []);
  await apply.apply();

  expect(assignments.assignment('lunch/app')).toBeUndefined();
});

test('an apply that skips a setting GitHub refused to show records no versions, since granting access can change it', async () => {
  const listings = await profiles({ 'base.yaml': 'actions:\n  max_cache_retention_days: 30\n' });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);
  const refusing = new FakeGitHub().fail(
    'GET /repos/lunch/app/actions/cache/retention-limit',
    answered(402, 'Please ensure your account has a valid payment method on file to access this service.'),
  );

  const apply = await appliedTogether(assignments, refusing, ['base.yaml']);

  expect(apply.state.value).toMatchObject({ assignment: { kind: 'own', recordsVersions: false } });
  expect(apply.canRecordWithoutChanges.value).toBe(false);
});

test('ownership belongs to each repository and survives refresh independently of its applied baseline', async () => {
  const listings = await profiles({ 'base.yaml': 'rulesets: []\n' });
  const preferences = store();
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml'], ['rulesets']);
  assignments.setProfiles('lunch/api', ['base.yaml']);
  const versions = [{ profile: 'base.yaml', version: await profileVersion(`${folder}/base.yaml`) }];
  await assignments.recordApplied('lunch/app', versions, ['rulesets']);
  await assignments.check();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });

  assignments.setProfiles('lunch/app', ['base.yaml'], ['environments']);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', ownershipChanged: true, changed: [] });
  const refreshed = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  await refreshed.check();
  expect(refreshed.authoritativeOf('LUNCH/APP')).toEqual(['environments']);
  expect(refreshed.authoritativeOf('lunch/api')).toEqual([]);
  expect(refreshed.status('lunch/app')).toMatchObject({ kind: 'changed', ownershipChanged: true });

  assignments.setProfiles('lunch/app', ['base.yaml'], []);
  expect(assignments.authoritativeOf('lunch/app')).toEqual([]);
  assignments.setProfiles('lunch/app', []);
  expect(assignments.assignment('lunch/app')).toBeUndefined();
});

test('a batch owns the complete inherited combination independently per repository and detects live drift', async () => {
  const listings = await profiles({
    'base.yaml': 'rulesets: [{ name: Main }]\n',
    'service.yaml': 'rulesets: [{ name: Release }]\n',
  });
  const preferences = store({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app', 'lunch/api'], profiles: ['base.yaml'] }],
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['service.yaml'], ['rulesets']);
  assignments.setProfiles('lunch/api', ['service.yaml']);
  await assignments.check();
  const app = new FakeGitHub({
    rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Release'), liveRuleset(3, 'Legacy')],
  });
  const api = new FakeGitHub(
    { rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Release'), liveRuleset(3, 'Legacy')] },
    'lunch/api',
  );
  const batch = new BatchApply(new FakeFleet([app, api]), () => undefined, assignments);
  const members = ['lunch/app', 'lunch/api'].map((repository) => ({
    repository,
    files: assignments.profilesOf(repository).map((path) => assignments.fileOf(path)),
  }));
  await batch.startFromProfiles(members);
  expect(batch.members.value.map((member) => [member.repository, member.changes, member.authoritative])).toEqual([
    ['lunch/app', 1, ['rulesets']],
    ['lunch/api', 0, []],
  ]);
  expect(app.writes).toEqual([]);
  await batch.apply();
  expect(app.state.rulesets.map((rule) => rule.name)).toEqual(['Main', 'Release']);
  expect(api.state.rulesets.map((rule) => rule.name)).toEqual(['Main', 'Release', 'Legacy']);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(assignments.status('lunch/api')).toEqual({ kind: 'current' });

  app.state.rulesets.push(liveRuleset(4, 'Manual'));
  await batch.startFromProfiles(members);
  expect(batch.members.value.find((member) => member.repository === 'lunch/app')?.sections).toMatchObject([
    { rows: [{ label: 'Manual', kind: 'removes' }] },
  ]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test.each(['browser', 'repository'] as const)(
  'a batch confirms once after every repository and its %s records finish',
  async (destination) => {
    const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
    const names = ['lunch/app', 'lunch/api'];
    const initial = Object.fromEntries(names.map((name) => [name, { profiles: ['base.yaml'] }]));
    const browser = memory({ [repositoryProfilesKey]: initial });
    const config = new FakeGitRepository();
    config.write({ [`profiles/${preferencesFile}`]: JSON.stringify(browser.kept) });
    let holdRecords = false;
    const records = holdRequests(config, () => holdRecords);
    const confirm = vi.fn();
    const preferences = new SharedPreferences(records, browser, () => undefined, confirm);
    if (destination === 'repository') {
      await preferences.use({ kind: 'repository', repository: 'lunch/config', path: 'profiles' });
    }
    const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
    await assignments.check();
    const fleet = new FakeFleet(names.map((name) => new FakeGitHub({}, name)));
    let applying = false;
    const github = holdRequests(fleet, (_method, path) => applying && path === '/repos/lunch/api');
    const batch = new BatchApply(github, () => undefined, assignments, confirm);
    await batch.start(['lunch/app', 'lunch/api'], { file: `${folder}/base.yaml`, name: 'base' });
    applying = true;
    holdRecords = true;
    const work = batch.apply();
    try {
      await vi.waitFor(() => expect(assignments.status('lunch/app')).toEqual({ kind: 'current' }));
      expect(confirm).not.toHaveBeenCalled();
      github.release();
      if (destination === 'repository') {
        await vi.waitFor(() =>
          expect(batch.state.value).toMatchObject({
            kind: 'applying',
            results: [{ finished: true }, { finished: true }],
          }),
        );
        expect(confirm).not.toHaveBeenCalled();
      }
    } finally {
      github.release();
      records.release();
      await work;
    }
    expect(confirm).toHaveBeenCalledExactlyOnceWith(2);
    expect(assignments.status('lunch/api')).toEqual({ kind: 'current' });
  },
);

test('a batch keeps successful records without confirming a failed repository or refused storage', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const names = ['lunch/app', 'lunch/api'];
  const initial = Object.fromEntries(names.map((name) => [name, { profiles: ['base.yaml'] }]));
  const confirm = vi.fn();
  const browser = memory({ [repositoryProfilesKey]: initial });
  const preferences = new SharedPreferences(new FakeGitRepository(), browser, () => undefined, confirm);
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  await assignments.check();
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const batch = new BatchApply(new FakeFleet([app, api]), () => undefined, assignments, confirm);
  const profile = { file: `${folder}/base.yaml`, name: 'base' };
  await batch.start(names, profile);
  api.fail('PATCH /repos/lunch/api', answered(422, 'Validation Failed'), 1);
  await batch.apply();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(assignments.status('lunch/api')).toEqual({ kind: 'not-applied' });
  expect(confirm).not.toHaveBeenCalled();

  await batch.reviewAgain();
  browser.refuses = true;
  await batch.apply();
  expect(api.state.repository['has_wiki']).toBe(false);
  expect(assignments.status('lunch/api')).toEqual({ kind: 'not-applied' });
  expect(confirm).not.toHaveBeenCalled();
});

test('one-time ownership overrides never change the saved assignment or mark it applied', async () => {
  const listings = await profiles({ 'base.yaml': 'rulesets: []\n' });
  const preferences = store();
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml'], ['rulesets']);
  await assignments.check();
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Keep')] });
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.startFromProfiles('lunch/app', [`${folder}/base.yaml`]);
  await apply.setAuthoritative([]);
  await apply.review();
  expect(apply.state.value).toMatchObject({
    kind: 'reviewed',
    plan: { changes: [] },
    assignment: { recordsVersions: false },
  });
  expect(apply.canRecordWithoutChanges.value).toBe(false);
  expect(assignments.authoritativeOf('lunch/app')).toEqual(['rulesets']);
  expect(github.writes).toEqual([]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
});

test.each(['single', 'batch'] as const)(
  'changing ownership during %s revalidation refuses every write',
  async (kind) => {
    const listings = await profiles({ 'base.yaml': 'rulesets: []\n' });
    const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
    assignments.setProfiles('lunch/app', ['base.yaml'], ['rulesets']);
    const fake = new FakeGitHub({ rulesets: [liveRuleset(1, 'Keep')] });
    let hold = false;
    const github = holdRequests(fake, (method) => hold && method === 'GET');
    const apply = new Apply(github, () => undefined, undefined, assignments);
    const batch = new BatchApply(github, () => undefined, assignments);
    const profileFiles = [`${folder}/base.yaml`];
    if (kind === 'single') {
      await apply.startReview('lunch/app', profileFiles);
    } else {
      await batch.startFromProfiles([{ repository: 'lunch/app', files: profileFiles }]);
    }
    hold = true;
    const applying = kind === 'single' ? apply.apply() : batch.apply();
    await github.entered;
    assignments.setProfiles('lunch/app', ['base.yaml'], []);
    github.release();
    await applying;
    expect(fake.writes).toEqual([]);
    if (kind === 'single') {
      expect(apply.state.value.kind).toBe('failed');
      if (apply.state.value.kind === 'failed') {
        expect(apply.state.value.message).toContain('assignment changed');
      }
      await apply.reviewAgain();
      expect(apply.state.value).toMatchObject({ kind: 'reviewed', plan: { changes: [] } });
    } else {
      expect(batch.state.value).toMatchObject({ kind: 'applied', left: 1, results: [{ finished: false }] });
      if (batch.state.value.kind === 'applied') {
        expect(batch.state.value.results[0]?.said).toContain('assignment changed');
      }
    }
  },
);

test('marking an unchanged assignment as applied rechecks live drift before recording its baseline', async () => {
  const listings = await profiles({ 'base.yaml': 'rulesets: []\n' });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml'], ['rulesets']);
  await assignments.check();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.startReview('lunch/app', [`${folder}/base.yaml`]);
  expect(apply.canRecordWithoutChanges.value).toBe(true);
  github.state.rulesets.push(liveRuleset(1, 'Manual'));
  await apply.apply();
  expect(apply.state.value).toMatchObject({
    kind: 'reviewed',
    sections: [{ rows: [{ label: 'Manual', kind: 'removes' }] }],
  });
  expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
  expect(github.writes).toEqual([]);
});

test('an owned empty assignment can remove all entries and removal stops future enforcement', async () => {
  const assignments = assignmentsWith(store());
  assignments.setProfiles('lunch/app', [], ['rulesets']);
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Old')] });
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.startReview('lunch/app', []);
  await apply.apply();
  expect(github.state.rulesets).toEqual([]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  assignments.setProfiles('lunch/app', [], []);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'none' });
});

test('missing definitions change assignment status and block authoritative review', async () => {
  const listings = await profiles({
    'policy.yaml': 'kind: actions-policy\nactions_policies: [{ name: Release, enforcement: active }]\n',
    'service.yaml': 'references: { actions_policies: [policy.yaml] }\n',
  });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['service.yaml'], ['rulesets']);
  await rm(`${folder}/policy.yaml`);
  listings.value = await listProfiles(folder);
  await assignments.check();
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'missing', unreadable: ['service.yaml'] });
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Preserve')] });
  const apply = new Apply(github, () => undefined, undefined, assignments);
  await apply.startReview('lunch/app', [`${folder}/service.yaml`]);
  expect(apply.state.value.kind).toBe('failed');
  await apply.apply();
  expect(github.writes).toEqual([]);
});

test.each(['single', 'batch'] as const)(
  'a %s review cannot record source versions read after its plan changed',
  async (kind) => {
    const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
    const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
    assignments.setProfiles('lunch/app', ['base.yaml']);
    const fake = new FakeGitHub();
    let liveWasRead = false;
    const github = {
      request: async (...args: Parameters<FakeGitHub['request']>): Promise<unknown> => {
        liveWasRead = true;
        return fake.request(...args);
      },
    };
    const versions = await import('../../src/app/repositories/repository-profiles.js');
    const readVersion = versions.profileVersion;
    vi.spyOn(versions, 'profileVersion').mockImplementation(async (file) => {
      if (liveWasRead) {
        await writeFile(`${folder}/base.yaml`, 'repository: { has_wiki: true }\n');
      }
      return readVersion(file);
    });
    const profileFiles = [`${folder}/base.yaml`];
    if (kind === 'single') {
      const apply = new Apply(github, () => undefined, undefined, assignments);
      await apply.startReview('lunch/app', profileFiles);
      expect(apply.state.value.kind).toBe('failed');
      if (apply.state.value.kind === 'failed') {
        expect(apply.state.value.message).toContain('profiles or variables changed during review');
      }
    } else {
      const batch = new BatchApply(github, () => undefined, assignments);
      await batch.startFromProfiles([{ repository: 'lunch/app', files: profileFiles }]);
      expect(batch.state.value.kind).toBe('failed');
      if (batch.state.value.kind === 'failed') {
        expect(batch.state.value.message).toContain('profiles or variables changed during review');
      }
    }
    expect(assignments.assignment('lunch/app')?.applied).toBeUndefined();
    expect(fake.writes).toEqual([]);
  },
);

test('a batch can show an unrelated profile review after a late source loss, but cannot apply it', async () => {
  const listings = await profiles({
    'assigned.yaml': 'repository: { has_projects: false }\n',
    'once.yaml': 'repository: { has_wiki: false }\n',
  });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['assigned.yaml']);
  const fake = new FakeGitHub();
  const github = holdRequests(fake, (_method, path) => path.startsWith('/user/installations'));
  const batch = new BatchApply(github, () => undefined, assignments);
  const reviewing = batch.start(['lunch/app'], { file: `${folder}/once.yaml`, name: 'once' });
  await github.entered;
  await rm(`${folder}/once.yaml`);
  github.release();
  await reviewing;

  expect(batch.state.value.kind).toBe('reviewed');
  expect(batch.members.value).toMatchObject([{ repository: 'lunch/app', status: 'changes' }]);
  expect(batch.addOffer.value).toBeUndefined();
  await batch.apply();

  const state = batch.state.value;
  expect(state).toMatchObject({ kind: 'applied', results: [{ repository: 'lunch/app', finished: false }] });
  expect(assignments.ownProfilesOf('lunch/app')).toEqual(['assigned.yaml']);
  if (state.kind === 'applied') {
    expect(state.results[0]?.said).toContain('Cannot read profile');
  }
  expect(assignments.assignment('lunch/app')?.applied).toBeUndefined();
  expect(fake.writes).toEqual([]);
});

test('changed repositories are those applied before their own or folder profiles changed', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const preferences = store({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: ['Lunch/Site'], profiles: ['base.yaml'] }],
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/api', ['base.yaml']);
  assignments.setProfiles('lunch/docs', []);

  await assignments.check();
  const version = await profileVersion(`${folder}/base.yaml`);
  await assignments.recordApplied('lunch/api', [{ profile: 'base.yaml', version }]);
  await assignments.recordApplied('lunch/site', [{ profile: 'base.yaml', version }]);
  expect(assignments.changedRepositories.value).toEqual([]);

  await writeFile(`${folder}/base.yaml`, 'repository: { has_wiki: true }\n');
  await assignments.check();
  expect(assignments.changedRepositories.value).toEqual(['lunch/api', 'lunch/site']);
});

test('a batch of one profile adds it to each repository that applies it, unless it is a one-time apply', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_projects: false }\n',
  });
  const names = ['lunch/app', 'lunch/api', 'lunch/web'];
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/web', ['node.yaml']);
  await assignments.check();
  const fakes = names.map((name) => new FakeGitHub({}, name));
  const api = fakes[1];
  if (api !== undefined) {
    api.state.repository['has_wiki'] = false;
  }
  const batch = new BatchApply(new FakeFleet(fakes), () => undefined, assignments);
  const base = { file: `${folder}/base.yaml`, name: 'base', folder };
  await batch.start(names, base);

  expect(batch.addOffer.value).toBe('base');
  await batch.leaveOut('lunch/web', 'repository.has_wiki', true);
  await batch.apply();

  const version = await profileVersion(`${folder}/base.yaml`);
  expect(assignments.ownProfilesOf('lunch/app')).toEqual(['base.yaml']);
  expect(assignments.assignment('lunch/app')?.applied).toEqual([{ profile: 'base.yaml', version }]);
  // Already in line, it applies all the profile sets, so it has that version applied.
  expect(assignments.assignment('lunch/api')?.applied).toEqual([{ profile: 'base.yaml', version }]);
  // Applied with a change left out, the profile is added as not applied yet.
  expect(assignments.ownProfilesOf('lunch/web')).toEqual(['node.yaml', 'base.yaml']);
  expect(assignments.assignment('lunch/web')?.applied).toEqual([]);

  const once = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  const oneTime = new BatchApply(new FakeFleet(names.map((name) => new FakeGitHub({}, name))), () => undefined, once);
  await oneTime.start(names, base);
  oneTime.addToRepositoryProfiles.value = false;
  await oneTime.apply();
  expect(oneTime.state.value).toMatchObject({ kind: 'applied', left: 0 });
  expect(once.repositoriesWithProfiles.value).toEqual([]);
});

test('a batch of one profile every repository is in line with can be marked as applied to add it', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: true }\n' });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  const fakes = ['lunch/app', 'lunch/api'].map((name) => new FakeGitHub({}, name));
  const batch = new BatchApply(new FakeFleet(fakes), () => undefined, assignments);
  await batch.start(['lunch/app', 'lunch/api'], { file: `${folder}/base.yaml`, name: 'base', folder });

  expect(batch.canRecordWithoutChanges.value).toBe(true);
  batch.addToRepositoryProfiles.value = false;
  expect(batch.canRecordWithoutChanges.value).toBe(false);
  batch.addToRepositoryProfiles.value = true;
  await batch.apply();

  expect(assignments.repositoriesWithProfiles.value).toEqual(['lunch/app', 'lunch/api']);
  await assignments.check();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(fakes.flatMap((fake) => fake.calls).every((call) => call.method === 'GET')).toBe(true);
});

test('a batch adds its profile with one confirmation, quietly, and none when a save fails', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false }\n' });
  const names = ['lunch/app', 'lunch/api'];
  const kept = store();
  const notified: boolean[] = [];
  let saving = true;
  const preferences = {
    read: kept.read,
    readSaved: kept.readSaved,
    save: (key: string, change: Change, { notify = true }: SaveOptions = {}): Promise<boolean> => {
      notified.push(notify);
      kept.update(key, change);
      return Promise.resolve(saving);
    },
  };
  const base = { file: `${folder}/base.yaml`, name: 'base', folder };
  for (const failing of [false, true]) {
    const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
    saving = !failing;
    notified.length = 0;
    const confirm = vi.fn();
    const batch = new BatchApply(
      new FakeFleet(names.map((name) => new FakeGitHub({}, name))),
      () => undefined,
      assignments,
      confirm,
    );
    await batch.start(names, base);
    await batch.apply();

    expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
    expect(notified).toEqual([false, false]);
    expect(confirm).toHaveBeenCalledTimes(failing ? 0 : 1);
  }
});

test('a batch adds its profile only to repositories that use none of it, and selects the add again on each start', async () => {
  const listings = await profiles({ 'base.yaml': 'repository: { has_wiki: false, has_projects: false }\n' });
  const names = ['lunch/app', 'lunch/site'];
  const assignments = assignmentsWith(
    store({ [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/site'], profiles: ['base.yaml'] }] }),
    listings,
  );
  await assignments.check();
  const fakes = names.map((name) => new FakeGitHub({}, name));
  for (const fake of fakes) {
    fake.state.repository['has_projects'] = false;
  }
  const batch = new BatchApply(new FakeFleet(fakes), () => undefined, assignments);
  const base = { file: `${folder}/base.yaml`, name: 'base', folder };
  await batch.start(names, base);
  batch.addToRepositoryProfiles.value = false;
  await batch.start(names, base);
  expect(batch.addToRepositoryProfiles.value).toBe(true);

  // With the change left out, the add has no version, so marking them applied would not be true.
  await batch.everywhere('repository.has_wiki', true);
  expect(batch.ready.value).toEqual([]);
  expect(batch.canRecordWithoutChanges.value).toBe(false);
  await batch.everywhere('repository.has_wiki', false);
  await batch.apply();

  expect(assignments.ownProfilesOf('lunch/app')).toEqual(['base.yaml']);
  expect(assignments.ownProfilesOf('lunch/site')).toEqual([]);
});

test('changed repositories in view keep to the list, and leave out ones still being checked or missing a profile', async () => {
  const listings = await profiles({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'node.yaml': 'repository: { has_projects: false }\n',
  });
  const assignments = new RepositoryProfiles(store(), { listings, listed: signal(true), folder: signal(folder) });
  assignments.setProfiles('lunch/app', ['base.yaml']);
  assignments.setProfiles('lunch/hidden', ['base.yaml']);
  assignments.setProfiles('lunch/broken', ['base.yaml', 'gone.yaml']);
  await assignments.check();
  for (const repository of ['lunch/app', 'lunch/hidden', 'lunch/broken']) {
    await assignments.recordApplied(repository, [{ profile: 'base.yaml', version: 'an older version' }]);
  }
  const inView = [{ full_name: 'Lunch/App' }, { full_name: 'Lunch/Broken' }];

  expect(changedInView(assignments, inView)).toEqual(['Lunch/App']);

  assignments.setProfiles('lunch/app', ['base.yaml', 'node.yaml']);
  expect(changedInView(assignments, inView)).toEqual([]);
  await assignments.check();
  expect(changedInView(assignments, inView)).toEqual(['Lunch/App']);
});

test('the folder profiles of every repository are found without comparing each name to every other', () => {
  const names = Array.from({ length: 600 }, (_, index) => `Lunch/repository-${index}`);
  const assignments = new RepositoryProfiles(
    store({
      [repositoryFoldersKey]: [
        { name: 'First', repositories: names, profiles: ['first.yaml'] },
        { name: 'Second', repositories: names, profiles: ['second.yaml'] },
      ],
    }),
    { listings: signal([]), listed: signal(true), folder: signal(folder) },
  );

  const lowerCased = vi.spyOn(String.prototype, 'toLowerCase');
  const inherited = new Set(names.flatMap((name) => assignments.inheritedProfilesOf(name.toUpperCase())));

  expect([...inherited]).toEqual(['first.yaml']);
  expect(lowerCased.mock.calls.length).toBeLessThan(10 * names.length);
});
