import { type Signal, signal } from '@preact/signals';
import { listProfiles } from '@repotted/core';
import { afterEach, expect, test } from 'vitest';

import type { Confirmation } from '../../src/app/notifications.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import type { ProfileListing } from '../../src/app/profiles/profiles.js';
import { ApplyAfterSave } from '../../src/app/repositories/apply-after-save.js';
import { profileVersion, RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { mkdir, rm, writeFile } from '../../src/engine/files.js';

const folder = '/profiles';

afterEach(async () => {
  await rm('/', { recursive: true });
});

interface Opened {
  readonly applyAfterSave: ApplyAfterSave;
  readonly assignments: RepositoryProfiles;
  readonly said: Confirmation[];
  readonly saves: { count: number };
  readonly page: { canAsk: boolean };
  readonly markApplied: (...repositories: string[]) => Promise<void>;
  readonly save: (name: string, text: string) => Promise<void>;
}

async function open(
  texts: Readonly<Record<string, string>>,
  start: { readonly folders?: unknown; readonly repositories: Readonly<Record<string, object>> },
  inView: readonly string[],
): Promise<Opened> {
  await mkdir(`${folder}/repositories/lunch`, { recursive: true });
  for (const [name, text] of Object.entries(texts)) {
    await writeFile(`${folder}/${name}`, text);
  }
  const listings: Signal<readonly ProfileListing[]> = signal(await listProfiles(folder));
  const values = signal<Record<string, unknown>>({
    [repositoryFoldersKey]: start.folders,
    [repositoryProfilesKey]: start.repositories,
  });
  const saves = { count: 0 };
  const preferences = {
    read: (key: string) => values.value[key],
    save: (key: string, change: (current: unknown) => unknown): Promise<boolean> => {
      saves.count += 1;
      values.value = { ...values.value, [key]: change(values.value[key]) };
      return Promise.resolve(true);
    },
  };
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  const said: Confirmation[] = [];
  const page = { canAsk: true };
  const applyAfterSave = new ApplyAfterSave(assignments, preferences, {
    repositoriesInView: () => inView.map((name) => ({ full_name: name })),
    canAsk: () => page.canAsk,
    say: (confirmation) => said.push(confirmation),
  });
  return {
    applyAfterSave,
    assignments,
    said,
    saves,
    page,
    markApplied: async (...repositories) => {
      for (const repository of repositories) {
        await assignments.recordApplied(
          repository,
          await Promise.all(
            assignments.profilesOf(repository).map(async (profile) => ({
              profile,
              version: await profileVersion(`${folder}/${profile}`),
            })),
          ),
          assignments.authoritativeOf(repository),
        );
      }
      saves.count = 0;
    },
    save: async (name, text) => {
      const before = await applyAfterSave.readRepositories();
      await writeFile(`${folder}/${name}`, text);
      listings.value = await listProfiles(folder);
      await applyAfterSave.offerApply(name.replace('.yaml', ''), before);
      await assignments.check();
    },
  };
}

const wiki = (on: boolean): string => `repository: { has_wiki: ${on} }\n`;

test('a save asks to apply to the repositories that get something new, through their folder or by themselves', async () => {
  const { applyAfterSave, save, markApplied } = await open(
    { 'base.yaml': wiki(true), 'other.yaml': 'repository: { has_issues: true }\n' },
    {
      folders: [{ name: 'Apps', repositories: ['Lunch/App'], profiles: ['base.yaml'] }],
      repositories: {
        'lunch/api': { profiles: ['base.yaml'] },
        'lunch/docs': { profiles: ['other.yaml'] },
        'lunch/out-of-view': { profiles: ['base.yaml'] },
      },
    },
    ['Lunch/App', 'lunch/api', 'lunch/docs'],
  );
  await markApplied('Lunch/App', 'lunch/api', 'lunch/docs', 'lunch/out-of-view');

  await save('base.yaml', wiki(false));

  expect(applyAfterSave.offer.value).toEqual({
    profileName: 'base',
    repositories: [
      { name: 'lunch/api', folder: undefined },
      { name: 'Lunch/App', folder: 'Apps' },
    ],
    kept: [],
  });
});

test('a repository that gets the setting from a later profile is not asked about, and stays up to date', async () => {
  const { applyAfterSave, assignments, save, markApplied, said, saves } = await open(
    { 'base.yaml': wiki(true), 'docs.yaml': wiki(true) },
    {
      repositories: {
        'lunch/api': { profiles: ['base.yaml'] },
        'lunch/docs': { profiles: ['base.yaml', 'docs.yaml'] },
      },
    },
    ['lunch/api', 'lunch/docs'],
  );
  await markApplied('lunch/api', 'lunch/docs');

  await save('base.yaml', wiki(false));

  expect(applyAfterSave.offer.value).toMatchObject({
    repositories: [{ name: 'lunch/api' }],
    kept: [{ repository: 'lunch/docs', setting: 'Wiki', from: 'docs' }],
  });
  expect(assignments.status('lunch/docs')).toEqual({ kind: 'current' });
  expect(assignments.status('lunch/api')).toMatchObject({ kind: 'changed', changed: ['base.yaml'] });
  expect(saves.count).toBe(1);
  expect(said).toEqual([]);
});

test('a save that only changes what later profiles override asks nothing and says why', async () => {
  const { applyAfterSave, save, markApplied, said } = await open(
    { 'base.yaml': wiki(true), 'docs.yaml': wiki(true) },
    { repositories: { 'lunch/docs': { profiles: ['base.yaml', 'docs.yaml'] } } },
    ['lunch/docs'],
  );
  await markApplied('lunch/docs');

  await save('base.yaml', wiki(false));

  expect(applyAfterSave.offer.value).toBeUndefined();
  expect(said).toEqual([
    { message: "base saved. There's nothing new to apply.", detail: 'lunch/docs gets “Wiki” from docs.' },
  ]);
});

test("a save that a repository's own settings override asks nothing and says so", async () => {
  const { applyAfterSave, assignments, save, markApplied, said } = await open(
    {
      'base.yaml': wiki(true),
      'repositories/lunch/docs.yaml': `kind: repository\napply_to: lunch/docs\n${wiki(true)}`,
    },
    { repositories: { 'lunch/docs': { profiles: ['base.yaml'] } } },
    ['lunch/docs'],
  );
  await markApplied('lunch/docs');

  await save('base.yaml', wiki(false));

  expect(applyAfterSave.offer.value).toBeUndefined();
  expect(said.map((confirmation) => confirmation.detail)).toEqual(['lunch/docs gets “Wiki” from its own settings.']);
  expect(assignments.status('lunch/docs')).toEqual({ kind: 'current' });
});

test('a repository with an earlier change still to apply keeps showing it', async () => {
  const { assignments, applyAfterSave, save, markApplied } = await open(
    { 'base.yaml': wiki(true), 'docs.yaml': wiki(true) },
    { repositories: { 'lunch/docs': { profiles: ['base.yaml', 'docs.yaml'] } } },
    ['lunch/docs'],
  );
  await markApplied('lunch/docs');
  await save('base.yaml', 'repository: { has_wiki: true, has_issues: false }\n');
  applyAfterSave.offer.value = undefined;

  await save('base.yaml', 'repository: { has_wiki: false, has_issues: false }\n');

  expect(applyAfterSave.offer.value).toBeUndefined();
  expect(assignments.status('lunch/docs')).toMatchObject({ kind: 'changed' });
});

test('a setting taken out gives nothing to apply, unless full ownership of its section removes an entry', async () => {
  const labels = 'labels: [{ name: bug, color: ff0000 }]\n';
  const { applyAfterSave, assignments, save, markApplied } = await open(
    { 'base.yaml': `${wiki(true)}${labels}` },
    {
      repositories: {
        'lunch/api': { profiles: ['base.yaml'] },
        'lunch/docs': { profiles: ['base.yaml'], authoritative: ['labels'] },
      },
    },
    ['lunch/api', 'lunch/docs'],
  );
  await markApplied('lunch/api', 'lunch/docs');

  await save('base.yaml', wiki(true));

  expect(applyAfterSave.offer.value?.repositories.map((repository) => repository.name)).toEqual(['lunch/docs']);
  expect(assignments.status('lunch/api')).toEqual({ kind: 'current' });
});

test('a save that puts back what was last applied asks nothing', async () => {
  const { applyAfterSave, assignments, save, markApplied } = await open(
    { 'base.yaml': wiki(true) },
    { repositories: { 'lunch/api': { profiles: ['base.yaml'] } } },
    ['lunch/api'],
  );
  await markApplied('lunch/api');
  await save('base.yaml', wiki(false));
  applyAfterSave.offer.value = undefined;

  await save('base.yaml', wiki(true));

  expect(applyAfterSave.offer.value).toBeUndefined();
  expect(assignments.status('lunch/api')).toEqual({ kind: 'current' });
});

test('a saved definition asks about the repositories of the profiles that reference it', async () => {
  const environment = (minutes: number): string =>
    `kind: environment\nenvironments: [{ name: production, wait_timer: ${minutes} }]\n`;
  const { applyAfterSave, save, markApplied } = await open(
    { 'production.yaml': environment(5), 'service.yaml': 'references: { environments: [./production.yaml] }\n' },
    { repositories: { 'lunch/api': { profiles: ['service.yaml'] } } },
    ['lunch/api'],
  );
  await markApplied('lunch/api');

  await save('production.yaml', environment(30));

  expect(applyAfterSave.offer.value).toMatchObject({
    profileName: 'production',
    repositories: [{ name: 'lunch/api' }],
  });
});

test('a save that ends after its page was left asks nothing, and a repository missing a profile is not asked about', async () => {
  const { applyAfterSave, page, save } = await open(
    { 'base.yaml': wiki(true) },
    {
      repositories: { 'lunch/api': { profiles: ['base.yaml'] }, 'lunch/app': { profiles: ['base.yaml', 'gone.yaml'] } },
    },
    ['lunch/api', 'lunch/app'],
  );

  page.canAsk = false;
  await save('base.yaml', wiki(false));
  expect(applyAfterSave.offer.value).toBeUndefined();

  page.canAsk = true;
  await save('base.yaml', wiki(true));
  expect(applyAfterSave.offer.value?.repositories.map((repository) => repository.name)).toEqual(['lunch/api']);
});
