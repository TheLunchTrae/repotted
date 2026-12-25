import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { applyPlan } from '../../src/plan/apply.js';
import { createPlan } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import { ownSettingsPath, repositoryOfOwnSettingsPath } from '../../src/profiles/own-settings-path.js';
import { oneTimeSettings, readProfileImport } from '../../src/profiles/profile-export.js';
import {
  editOwnSettings,
  listProfiles,
  parseProfile,
  previewOwnSettings,
  resolveOwnSettings,
  resolveProfile,
  resolveProfilesTogether,
  stringifyProfile,
} from '../../src/profiles/profile.js';
import { isProfilePath } from '../../src/profiles/sync.js';
import { createStagedApply, editStagedApply, planStagedApply, saveStagedEdits } from '../../src/staging/staged.js';
import { FakeGitHub } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write: writeNamed } = await temporaryFolder();

function write(text: string): Promise<string> {
  return writeNamed(`${randomUUID()}.yaml`, text);
}

const lockdown = `
actions:
  allowed_actions: selected
  selected_actions:
    github_owned_allowed: true
    patterns_allowed: ['jdx/mise-action@*']
`;

const own = `
kind: repository
apply_to: lunch/app
actions:
  selected_actions:
    additional_patterns_allowed: ['octo/build@*', 'jdx/mise-action@*']
`;

const repo = { owner: 'lunch', name: 'app' };

describe("a repository's own settings", () => {
  test('apply over its profiles and add to their allowed patterns', async () => {
    const github = new FakeGitHub();
    const profile = await write(`${lockdown}repository: { has_wiki: false, has_projects: false }\n`);
    const settings = await write(`${own}repository: { has_wiki: true }\n`);
    const file = path.join(directory, `${randomUUID()}.yaml`);
    await createStagedApply(file, 'lunch/app', [profile, settings]);

    const { plan, staged } = await planStagedApply(github, file);
    expect(plan.desired.repository).toEqual({ has_wiki: true, has_projects: false });
    expect(staged.sources.repository).toEqual({ has_wiki: settings, has_projects: profile });
    await applyPlan(github, parsePlan(JSON.parse(JSON.stringify(plan))));

    expect(github.writes.find((write) => write.path.endsWith('/selected-actions'))?.body).toEqual({
      github_owned_allowed: true,
      patterns_allowed: ['jdx/mise-action@*', 'octo/build@*'],
    });
    expect((await planStagedApply(github, file)).plan.changes).toEqual([]);

    await editStagedApply(file, [{ exclude: 'actions.selected_actions.additional_patterns_allowed', excluded: true }]);
    const without = (await planStagedApply(github, file)).plan;
    expect(without.changes[0]?.fields).toEqual([
      {
        field: 'selected_actions.patterns_allowed',
        from: ['jdx/mise-action@*', 'octo/build@*'],
        to: ['jdx/mise-action@*'],
      },
    ]);
  });

  test("add to GitHub's own list when no profile sets one, and to a list they set themselves", async () => {
    const github = new FakeGitHub();
    const { profile } = await resolveProfile(await write(own));
    const patterns = async (): Promise<unknown> =>
      github.request('GET', '/repos/lunch/app/actions/permissions/selected-actions');

    expect((await createPlan(github, repo, profile)).warnings[0]?.cause).toBe('not_applicable');

    await applyPlan(
      github,
      await createPlan(github, repo, {
        actions: { allowed_actions: 'selected', selected_actions: { patterns_allowed: ['lunch/*'] } },
      }),
    );
    await applyPlan(github, await createPlan(github, repo, profile));
    expect(await patterns()).toMatchObject({ patterns_allowed: ['lunch/*', 'octo/build@*', 'jdx/mise-action@*'] });

    const both = { ...profile, actions: { selected_actions: { ...profile.actions?.selected_actions } } };
    both.actions.selected_actions.patterns_allowed = ['dinner/*'];
    await applyPlan(github, await createPlan(github, repo, both));
    expect(await patterns()).toMatchObject({ patterns_allowed: ['dinner/*', 'octo/build@*', 'jdx/mise-action@*'] });
  });

  test('apply to no other repository, whatever the case of its name', async () => {
    const { profile } = await resolveProfile(await write(own));

    await expect(createPlan(new FakeGitHub(), repo, { ...profile, apply_to: 'Lunch/App' })).resolves.toBeDefined();
    await expect(createPlan(new FakeGitHub(), { owner: 'lunch', name: 'site' }, profile)).rejects.toThrow(
      'The own settings of lunch/app apply to no other repository, so they cannot apply to lunch/site',
    );
  });

  test('come after every profile', async () => {
    const profile = await write(lockdown);
    const settings = await write(own);

    expect((await resolveProfilesTogether([profile, settings])).profile.apply_to).toBe('lunch/app');
    await expect(resolveProfilesTogether([settings, profile])).rejects.toThrow(
      'apply over every profile, so it must come last',
    );
  });

  test('count toward what full ownership keeps, with or without profiles', async () => {
    const github = new FakeGitHub();
    const ruleset = (name: string): string =>
      `{ name: ${name}, target: branch, enforcement: active, bypass_actors: [], rules: [{ type: deletion }] }`;
    const seed = await write(`rulesets: [${ruleset('Mine')}, ${ruleset('Stray')}]\n`);
    await applyPlan(github, await createPlan(github, repo, (await resolveProfile(seed)).profile));
    const settings = await write(`kind: repository\napply_to: lunch/app\nrulesets: [${ruleset('Mine')}]\n`);
    const file = path.join(directory, `${randomUUID()}.yaml`);
    await createStagedApply(file, 'lunch/app', [settings], ['rulesets']);

    expect(
      (await planStagedApply(github, file)).plan.changes.map((change) => `${change.action} ${change.target}`),
    ).toEqual(['delete Stray']);
  });

  test.each([
    ['no repository', 'kind: repository\nrepository: { has_wiki: true }\n', 'must name the repository'],
    ['a draft', `${own}drafts: { repository: { has_wiki: true } }\n`, 'cannot hold drafts'],
    ['a draft entry', `${own}rulesets: [{ name: Main, draft: true }]\n`, 'cannot hold drafts'],
    ['a profile that names a repository', 'apply_to: lunch/app\n', "Only a repository's own settings"],
    [
      'a profile that adds patterns',
      'actions: { selected_actions: { additional_patterns_allowed: [octo/*] } }\n',
      "Only a repository's own settings can add",
    ],
  ])('are refused with %s', async (_name, text, message) => {
    await expect(resolveProfile(await write(text))).rejects.toThrow(message);
  });

  test('cannot be a reusable definition or an import', async () => {
    const settings = await write(own);
    const referencing = await write(`references: { rulesets: [./${path.basename(settings)}] }\n`);

    await expect(resolveProfile(referencing)).rejects.toThrow('is not a reusable rulesets definition');
    expect(() => oneTimeSettings(readProfileImport(own))).toThrow("holds one repository's own settings");
  });

  test('read back from the text of what they give', async () => {
    const { profile } = await resolveProfile(await write(own));

    expect((await parseProfile(stringifyProfile(profile), directory)).profile).toEqual(profile);
  });

  test('are listed with their repository, even when they do not resolve', async () => {
    const folder = path.join(directory, 'listed');
    await mkdir(path.join(folder, 'repositories/lunch'), { recursive: true });
    await writeFile(path.join(folder, 'repositories/lunch/App.yaml'), own);
    await writeFile(
      path.join(folder, 'repositories/lunch/site.yaml'),
      'kind: repository\napply_to: lunch/site\nmerge: 3\n',
    );

    expect(
      (await listProfiles(folder)).map(({ kind, repository, problem }) => ({ kind, repository, ok: problem === null })),
    ).toEqual([
      { kind: 'repository', repository: 'lunch/app', ok: true },
      { kind: 'repository', repository: 'lunch/site', ok: false },
    ]);
  });

  test('list as any file with a problem when they name no repository', async () => {
    const folder = path.join(directory, randomUUID());
    await mkdir(folder);
    await writeFile(path.join(folder, 'nobody.yaml'), 'kind: repository\nrepository: { has_wiki: true }\n');
    await writeFile(path.join(folder, 'spaced.yaml'), own.replace('lunch/app', "'lunch/app '"));

    const [nobody, spaced] = await listProfiles(folder);
    expect(nobody?.kind).toBeUndefined();
    expect(nobody?.problem).toContain('must name the repository');
    expect(spaced).toMatchObject({ kind: 'repository', repository: 'lunch/app' });
    expect(spaced?.problem).not.toBeNull();
  });
});

describe('saving the edits of an apply that has own settings to its profile', () => {
  async function apply(profiles: readonly string[]): Promise<string> {
    const file = path.join(directory, `${randomUUID()}.yaml`);
    await createStagedApply(file, 'lunch/app', profiles);
    return file;
  }

  test('writes them to the one profile under the own settings', async () => {
    const profile = await write(lockdown);
    const file = await apply([profile, await write(own)]);
    await editStagedApply(file, [{ path: ['repository', 'has_wiki'], value: false }]);

    await saveStagedEdits(file);

    expect(await readFile(profile, 'utf8')).toContain('has_wiki: false');
    expect(await readFile(file, 'utf8')).not.toContain('has_wiki');
  });

  test('is refused for a value the own settings would override', async () => {
    const profile = await write(lockdown);
    const settings = `${own}repository: { has_wiki: true }\nlabels: [{ name: Bug, color: ff0000 }]\n`;
    const file = await apply([profile, await write(settings)]);
    await editStagedApply(file, [
      { path: ['repository', 'has_wiki'], value: false },
      { path: ['repository', 'has_issues'], value: false },
      { list: 'labels', name: 'bug', entry: { name: 'bug', color: '00ff00' } },
    ]);

    await expect(saveStagedEdits(file)).rejects.toThrow('Cannot save repository.has_wiki, labels/bug to a profile');
    expect(await readFile(profile, 'utf8')).toBe(lockdown);
  });

  test.each([
    ['{ absent: true }', { path: ['pages', 'build_type'], value: 'workflow' }],
    ['{ build_type: workflow }', { path: ['pages', 'absent'], value: true }],
  ])('is refused between a Pages site and none, with %s in the own settings', async (pages, edit) => {
    const profile = await write(lockdown);
    const file = await apply([profile, await write(`${own}pages: ${pages}\n`)]);
    await editStagedApply(file, [edit]);

    await expect(saveStagedEdits(file)).rejects.toThrow(`Cannot save ${edit.path.join('.')} to a profile`);
    expect(await readFile(profile, 'utf8')).toBe(lockdown);
  });

  test('is refused with no profile under them', async () => {
    await expect(saveStagedEdits(await apply([await write(own)]))).rejects.toThrow('has no profile to save edits to');
  });
});

test('own settings have one place for each repository', () => {
  expect(repositoryOfOwnSettingsPath(ownSettingsPath('Lunch/app.js'))).toBe('Lunch/app.js');
  expect(repositoryOfOwnSettingsPath('Apps/repositories/lunch/app.yaml')).toBeUndefined();
});

test('own settings of a repository whose name starts with a dot are kept where a sync takes them', () => {
  expect(ownSettingsPath('lunch/.github')).toBe('repositories/lunch/+.github.yaml');
  expect(isProfilePath(ownSettingsPath('lunch/.github'))).toBe(true);
  expect(repositoryOfOwnSettingsPath(ownSettingsPath('lunch/.github'))).toBe('lunch/.github');
});

describe('editing own settings', () => {
  test('shows each value over the profiles and writes only the file', async () => {
    const profile = await write(`${lockdown}repository: { has_wiki: false }\n`);
    const settings = await write('# Kept\nkind: repository\napply_to: lunch/app\n');

    const target = { file: settings, repository: 'lunch/app', profiles: [profile] };

    const before = await resolveOwnSettings(target);
    expect(before.profile.repository).toEqual({ has_wiki: false });
    expect(before.sources.repository).toEqual({ has_wiki: profile });

    const edits = [
      { path: ['actions', 'selected_actions', 'additional_patterns_allowed'], value: ['octo/build@*'] },
      { path: ['repository', 'has_wiki'], value: true },
    ];
    const preview = await previewOwnSettings(target, edits);
    expect(preview.profile.actions?.selected_actions).toMatchObject({
      patterns_allowed: ['jdx/mise-action@*'],
      additional_patterns_allowed: ['octo/build@*'],
    });

    const after = await editOwnSettings(target, edits);
    expect(after.chain).toEqual([settings, profile]);
    expect(await readFile(settings, 'utf8')).toBe(`# Kept
kind: repository
apply_to: lunch/app
actions:
  selected_actions:
    additional_patterns_allowed:
      - octo/build@*
repository:
  has_wiki: true
`);
    expect(await readFile(profile, 'utf8')).toContain('has_wiki: false');
  });

  test('makes the file with its first setting and takes it away with its last', async () => {
    const file = path.join(directory, 'made', ownSettingsPath('lunch/app'));
    const settings = { file, repository: 'lunch/app', profiles: [] };
    const wiki = (value: boolean | undefined) => [{ path: ['repository', 'has_wiki'], value }];

    expect((await resolveOwnSettings(settings)).profile).toEqual({ apply_to: 'lunch/app' });
    await previewOwnSettings(settings, wiki(true));
    await expect(readFile(file)).rejects.toThrow('ENOENT');

    await editOwnSettings(settings, wiki(true));
    expect(await readFile(file, 'utf8')).toBe('kind: repository\napply_to: lunch/app\nrepository:\n  has_wiki: true\n');

    await editOwnSettings(settings, wiki(undefined));
    await expect(readFile(file)).rejects.toThrow('ENOENT');
  });

  test("refuses another repository's file", async () => {
    await expect(
      resolveOwnSettings({ file: await write(own), repository: 'lunch/site', profiles: [] }),
    ).rejects.toThrow("not for lunch/site's own settings");
  });
});
