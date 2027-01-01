import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';
import { parse } from 'yaml';

import { editProfile, resolveProfile } from '../../src/profiles/profile.js';
import { batchMemberFile, createBatch, planBatch } from '../../src/staging/batch.js';
import { createStagedApply, editStagedApply, planStagedApply } from '../../src/staging/staged.js';
import { FakeGitHub, liveRuleset } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

vi.mock('#unknown-key-handling', () => ({ unknownKeyHandling: 'skipped' }));

const { directory, write } = await temporaryFolder();

test('a profile leaves out the value of an unknown key, and says which it was', async () => {
  const file = await write('typo.yaml', 'repository: { delete_branch_on_marge: true }\n');

  expect(await resolveProfile(file)).toMatchObject({
    profile: { repository: {} },
    unknown_keys: [
      {
        file,
        path: ['repository', 'delete_branch_on_marge'],
        key: 'delete_branch_on_marge',
        holdsSingleValue: true,
        suggestion: 'Did you mean "delete_branch_on_merge"?',
      },
    ],
  });
});

test('an edit removes unknown keys and keeps the rest', async () => {
  const file = await write('tidied.yaml', '# Header\nrepository: { has_wiki: true }\nmystery: 1\n');

  await editProfile(file, [{ path: ['repository', 'has_issues'], value: false }]);

  expect(await readFile(file, 'utf8')).toBe('# Header\nrepository: { has_wiki: true, has_issues: false }\n');
});

test('drafts leave out unknown keys, including names with dots, and retain known invalid values', async () => {
  const file = await write('drafts-dot.yaml', 'drafts:\n  repository: { "has.wiki": true, has_wiki: false }\n');
  expect((await resolveProfile(file)).drafts.repository).toEqual({ has_wiki: false });
  const inner = await write(
    'drafts-dot-inner.yaml',
    'drafts:\n  actions: { selected_actions: { "a.b": true, verified_allowed: invalid } }\n',
  );
  expect((await resolveProfile(inner)).drafts.actions).toEqual({ selected_actions: { verified_allowed: 'invalid' } });
});

test('a value under a misspelled key leaves a one-off apply when it starts and when it is edited', async () => {
  const file = path.join(directory, 'misspelled.yaml');
  const environments = [{ name: 'production', wait_timer: 5, secret: [{ name: 'NPM_TOKEN', value: 'abc' }] }];

  await createStagedApply(file, 'lunch/app', [], ['labels'], { environments });

  const created = await readFile(file, 'utf8');
  expect(created).not.toContain('abc');
  expect(parse(created)).toEqual({
    apply_to: 'lunch/app',
    authoritative: ['labels'],
    environments: [{ name: 'production', wait_timer: 5 }],
  });
  await writeFile(file, `${created}variables: [{ name: REGION, value: eu, secret: abc }]\n`);
  await editStagedApply(file, [{ path: ['repository', 'has_wiki'], value: false }]);
  expect(parse(await readFile(file, 'utf8'))).toEqual({
    apply_to: 'lunch/app',
    authoritative: ['labels'],
    environments: [{ name: 'production', wait_timer: 5 }],
    variables: [{ name: 'REGION', value: 'eu' }],
    repository: { has_wiki: false },
  });
});

describe('a plan', () => {
  const live = { rulesets: [liveRuleset(1, 'Main')] };

  test('warns about each and removes none of what it would have listed', async () => {
    const profile = await write(
      'skipped.yaml',
      'rulset: [{ name: Main }]\nrepository: { mystery: 1, has_wiki: false }\n',
    );
    const staged = path.join(directory, 'skipped-apply.yaml');
    await createStagedApply(staged, 'lunch/app', [profile]);

    const { plan } = await planStagedApply(new FakeGitHub(live), staged);

    expect(plan.changes.map(({ section }) => section)).toEqual(['repository']);
    expect(plan.warnings).toEqual([
      { message: `Skipped rulset in skipped.yaml, a key Repotted doesn't know. Did you mean "rulesets"?` },
      { message: `Skipped repository.mystery in skipped.yaml, a key Repotted doesn't know.` },
    ]);
  });

  test.each([
    ['an unknown section', 'rulset: [{ name: Main }]\n', 'rulset in owned.yaml. Did you mean "rulesets"?'],
    [
      'an unknown key in an owned section',
      'rulesets: [{ name: Main, mystery: 1 }]\n',
      'rulesets[0].mystery in owned.yaml.',
    ],
    [
      'the section in the wrong place',
      'repository:\n  has_wiki: false\n  rulesets: [{ name: Main }]\n',
      'repository.rulesets in owned.yaml. Did you mean "rulesets" at the top level?',
    ],
    ['the section under drafts', 'drafts: { rulesets: [{ name: Main }] }\n', 'drafts.rulesets in owned.yaml.'],
    [
      'a list under a name of its own',
      'repository: { settings: { branch_rules: [{ name: Main }] } }\n',
      'repository.settings in owned.yaml.',
    ],
    [
      'a map in place of the list',
      'repository: { rulesets: { Main: { enforcement: active } } }\n',
      'repository.rulesets in owned.yaml.',
    ],
    ['an empty section in the wrong place', 'repository: { rulesets: }\n', 'repository.rulesets in owned.yaml.'],
    ['text in place of the list', 'repository: { rulset: Main }\n', 'repository.rulset in owned.yaml.'],
    ['a misspelled section in an entry', 'labels: [{ name: bug, rulset: [] }]\n', 'labels[0].rulset in owned.yaml.'],
  ])('refuses full ownership with %s', async (what, text, named) => {
    const profile = await write('owned.yaml', text);
    const staged = path.join(directory, `owned with ${what}.yaml`);
    await createStagedApply(staged, 'lunch/app', [profile], ['rulesets']);
    const github = new FakeGitHub(live);
    const read = vi.spyOn(github, 'request');

    await expect(planStagedApply(github, staged)).rejects.toThrow(
      `Full ownership of rulesets deletes what no profile lists, and Repotted doesn't know the key ${named}`,
    );
    expect(read).not.toHaveBeenCalled();
  });

  test('takes full ownership of a section when the unknown key is in another', async () => {
    const profile = await write('elsewhere.yaml', 'repository: { mystery: 1 }\nrulesets: [{ name: Other }]\n');
    const staged = path.join(directory, 'elsewhere-apply.yaml');
    await createStagedApply(staged, 'lunch/app', [profile], ['rulesets']);

    const { plan } = await planStagedApply(new FakeGitHub(live), staged);

    expect(plan.changes.map(({ action, target }) => `${action} ${target}`)).toContain('delete Main');
  });

  test('refuses full ownership when a profile that is left out of this apply has the key', async () => {
    const applied = await write('applied.yaml', 'rulesets: [{ name: Other }]\n');
    const leftOut = await write('left-out.yaml', 'rulset: [{ name: Main }]\n');
    const staged = path.join(directory, 'partial-apply.yaml');
    await createStagedApply(staged, 'lunch/app', [applied], ['rulesets']);
    await editStagedApply(staged, [{ assignedProfiles: [applied, leftOut] }]);

    await expect(planStagedApply(new FakeGitHub(live), staged)).rejects.toThrow(
      `Repotted doesn't know the key rulset in left-out.yaml`,
    );
  });

  test('is made again for a batch once a profile that is left out of its apply gets such a key', async () => {
    const applied = await write('batch/applied.yaml', 'rulesets: [{ name: Other }]\n');
    const leftOut = await write('batch/left-out.yaml', 'rulesets: [{ name: Another }]\n');
    const folder = path.join(directory, 'batch/applies');
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [applied] });
    await editStagedApply(await batchMemberFile(folder, 'lunch/app'), [
      { authoritative: ['rulesets'] },
      { assignedProfiles: [applied, leftOut] },
    ]);
    const github = new FakeGitHub(live);
    const earlier = await planBatch(github, folder);
    expect(earlier.failures).toEqual([]);

    await writeFile(leftOut, 'rulesets: [{ name: Another }]\nrulset: [{ name: Main }]\n');

    const again = await planBatch(github, folder, earlier);

    expect(again.plans).toEqual([]);
    expect(again.failures[0]?.error.message).toContain('the key rulset in left-out.yaml');
  });
});
