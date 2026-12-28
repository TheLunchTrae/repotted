import { type GitHub, GitHubError } from '@repotted/core';
import { expect, test } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { BranchPreview, type PreviewState } from '../../src/app/profiles/branch-preview.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { mkdir, readdir, rm, writeFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';

const base = 'repository:\n  has_wiki: false\nlabels:\n  - name: bug\n    color: d73a4a\n';
const rules = 'kind: ruleset\nrulesets:\n  - name: Main\n    enforcement: active\n';
const web = 'references:\n  rulesets: [../rules.yaml]\nmerge:\n  allow_squash_merge: true\n';
const site = 'merge:\n  allow_rebase_merge: false\n';

function repository(): FakeGitRepository {
  const github = new FakeGitRepository();
  github.write({
    'profiles/base.yaml': base,
    'profiles/rules.yaml': rules,
    'profiles/teams/web.yaml': web,
    'profiles/site.yaml': site,
  });
  return github;
}

async function setUp(github: FakeGitRepository): Promise<{ profiles: Profiles; preview: BranchPreview }> {
  const profiles = new Profiles(github, memory(), () => undefined);
  expect(await profiles.connect('lunch/config', 'profiles', false)).toBeUndefined();
  return { profiles, preview: new BranchPreview(github, profiles, () => undefined) };
}

function ready(state: PreviewState): Extract<PreviewState, { kind: 'ready' }> {
  if (state.kind !== 'ready') {
    throw new Error(`Expected a ready preview, got ${JSON.stringify(state)}`);
  }
  return state;
}

test('shows what a branch changes in each profile, including those that change only through a definition they reference', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write(
    {
      'profiles/base.yaml':
        'repository:\n  has_wiki: true\nlabels:\n  - name: bug\n    color: ffffff\n  - name: docs\n',
      'profiles/new.yaml': 'merge:\n  allow_squash_merge: false\n',
      'profiles/rules.yaml': rules.replace('active', 'evaluate'),
      'profiles/site.yaml': null,
    },
    { branch: 'agent/wiki' },
  );

  await preview.open('agent/wiki');
  const state = ready(preview.state.value);
  expect(state).toMatchObject({
    branch: 'agent/wiki',
    defaultBranch: 'main',
    commitsBehindDefaultBranch: 0,
    localProfilesOlderThanDefaultBranch: false,
    profilesChangedSinceLastSync: [],
    changedFilesTruncated: false,
    unchangedProfileCount: 0,
  });
  expect(state.changedProfiles.map((profile) => [profile.path, profile.status])).toEqual([
    ['base.yaml', 'changed'],
    ['new.yaml', 'added'],
    ['rules.yaml', 'changed'],
    ['site.yaml', 'removed'],
    ['teams/web.yaml', 'through-reference'],
  ]);
  const [changed, added, , removed, through] = state.changedProfiles;
  expect(changed?.sections).toEqual([
    {
      section: 'repository',
      title: 'Repository',
      rows: [
        {
          kind: 'changes',
          label: 'Wiki',
          key: 'repository.has_wiki',
          before: 'Off',
          after: 'On',
          fromOtherFile: undefined,
        },
      ],
    },
    {
      section: 'labels',
      title: 'Labels',
      rows: [
        {
          kind: 'changes',
          label: 'bug',
          key: 'color',
          before: 'd73a4a',
          after: 'ffffff',
          fromOtherFile: undefined,
        },
        {
          kind: 'adds',
          label: 'docs',
          key: 'new label',
          before: 'Not set',
          after: 'Added',
          fields: [],
          fromOtherFile: undefined,
        },
      ],
    },
  ]);
  expect(changed?.changedFileText).toEqual({
    before: base,
    after: expect.stringContaining('has_wiki: true') as unknown,
  });
  expect(added?.sections.flatMap((section) => section.rows.map((row) => [row.key, row.kind]))).toEqual([
    ['merge.allow_squash_merge', 'adds'],
  ]);
  expect(removed).toMatchObject({
    fileOnBranch: undefined,
    sections: [],
    changedFileText: { before: site, after: '' },
  });
  expect(through?.changedFileText).toBeUndefined();
  expect(through?.sections.flatMap((section) => section.rows.map((row) => [row.key, row.fromOtherFile]))).toEqual([
    ['enforcement', 'rules.yaml'],
  ]);
  expect(through?.fileOnBranch).toBe(`${state.branchProfilesFolder}/teams/web.yaml`);
});

test('shows what an entry that the branch adds holds, and nothing the profile leaves unset', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write(
    {
      'profiles/base.yaml': `${base}environments:
  - name: production
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }
    branch_policies: [{ name: main }, { name: v*, type: tag }]
    variables: [{ name: REGION, value: eu }]
    secrets: [{ name: TOKEN }]
rulesets:
  - name: Tags
    target: tag
    enforcement: disabled
    bypass_actors: [{ actor_type: RepositoryRole, actor_id: 5, bypass_mode: always }]
    rules: [{ type: deletion }]
`,
    },
    { branch: 'agent/entries' },
  );

  await preview.open('agent/entries');
  const [changed] = ready(preview.state.value).changedProfiles;
  const added = changed?.sections.flatMap(({ rows }) =>
    rows.map((row) => [`${row.label} | ${row.key}`, row.fields?.map(({ key, value }) => `${key}: ${value}`)]),
  );
  expect(added).toEqual([
    [
      'Tags | new ruleset',
      [
        'target: tag',
        'enforcement: disabled',
        'bypass_actors: Repository admin (always)',
        'rules[deletion]: Restrict deletions',
      ],
    ],
    [
      'production | new environment',
      [
        'deployment_branch_policy.protected_branches: Off',
        'deployment_branch_policy.custom_branch_policies: On',
        'branch_policies: branch main, tag v*',
        'variables[REGION]: eu',
        'secrets: TOKEN',
      ],
    ],
  ]);
});

test('shows an entry that the branch deletes from repositories as deleted there, and one it stops deleting', async () => {
  const github = repository();
  github.write({ 'profiles/base.yaml': `${base}  - { name: stale, absent: true }\n  - { name: old, absent: true }\n` });
  const { preview } = await setUp(github);
  github.write(
    {
      'profiles/base.yaml':
        'repository:\n  has_wiki: false\nlabels:\n  - { name: bug, absent: true }\n  - { name: old, color: ffffff }\n  - { name: wontfix, absent: true }\n',
      'profiles/site.yaml': `${site}autolinks: [{ key_prefix: X-, absent: true }]\n`,
    },
    { branch: 'feature' },
  );

  await preview.open('feature');
  const rows = ready(preview.state.value).changedProfiles.map((profile) =>
    profile.sections.flatMap((section) =>
      section.rows.map((row) => [row.kind, row.label, row.key, row.before, row.after]),
    ),
  );
  expect(rows).toEqual([
    [
      ['removes', 'bug', 'label deleted from repositories', 'Set', 'Deleted'],
      ['changes', 'old', 'label no longer deleted', 'Deleted', 'Set'],
      ['changes', 'stale', 'label no longer deleted', 'Deleted', 'Not set'],
      ['removes', 'wontfix', 'label deleted from repositories', 'Not set', 'Deleted'],
    ],
    [['removes', 'X-', 'autolink deleted from repositories', 'Not set', 'Deleted']],
  ]);
});

test('follows a profile the branch moves, and says why one that no longer loads fails', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write(
    {
      'profiles/site.yaml': null,
      'profiles/sites/site.yaml': site,
      'profiles/teams/web.yaml': 'references:\n  rulesets: [../gone.yaml]\n',
    },
    { branch: 'feature' },
  );

  await preview.open('feature');
  const state = ready(preview.state.value);
  expect(state.changedProfiles.map((profile) => [profile.path, profile.status, profile.movedFromPath])).toEqual([
    ['sites/site.yaml', 'renamed', 'site.yaml'],
    ['teams/web.yaml', 'changed', undefined],
  ]);
  expect(state.changedProfiles[0]?.sections).toEqual([]);
  expect(state.changedProfiles[1]?.problemOnBranch).toContain('gone.yaml');
  expect(state.unchangedProfileCount).toBe(2);
});

test('says when the profiles here are older than the default branch, and how far behind the branch is', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write({ 'profiles/new.yaml': site }, { branch: 'feature' });
  github.write({ 'profiles/site.yaml': 'merge: {}\n' });

  await preview.open('feature');
  expect(ready(preview.state.value)).toMatchObject({
    localProfilesOlderThanDefaultBranch: true,
    commitsBehindDefaultBranch: 1,
  });
  expect(ready(preview.state.value).changedProfiles.map((profile) => profile.path)).toEqual(['new.yaml']);
});

test('still shows the branch when it can not tell whether the profiles here are older', async () => {
  const github = repository();
  const { profiles } = await setUp(github);
  github.write({ 'profiles/new.yaml': site }, { branch: 'feature' });
  github.write({ 'profiles/site.yaml': 'merge: {}\n' });
  let comparisons = 0;
  const withoutSecondComparison: GitHub = {
    request: (method, path, body) => {
      comparisons += path.includes('/compare/') ? 1 : 0;
      return path.includes('/compare/') && comparisons === 2
        ? Promise.reject(new GitHubError(502, 'Bad Gateway'))
        : github.request(method, path, body);
    },
  };
  const preview = new BranchPreview(withoutSecondComparison, profiles, () => undefined);

  await preview.open('feature');

  expect(ready(preview.state.value)).toMatchObject({
    localProfilesOlderThanDefaultBranch: false,
    commitsBehindDefaultBranch: 1,
  });
  expect(ready(preview.state.value).changedProfiles.map((profile) => profile.path)).toEqual(['new.yaml']);
});

test('takes the profiles here for current when the default branch changed only other files', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write({ 'profiles/new.yaml': site }, { branch: 'feature' });
  github.write({ 'README.md': 'Our setup\n', 'profiles/.repotted-preferences.json': '{}\n' });

  await preview.open('feature');
  expect(ready(preview.state.value).localProfilesOlderThanDefaultBranch).toBe(false);
});

const preferencesPath = 'profiles/.repotted-preferences.json';

function preferences(values: Record<string, unknown>): Record<string, string> {
  return { [preferencesPath]: `${JSON.stringify(values)}\n` };
}

test('names what the branch itself changes in the shared preferences', async () => {
  const github = repository();
  github.write(preferences({ 'hidden-repositories': ['lunch/old'] }));
  const { preview } = await setUp(github);
  github.write(
    preferences({
      'hidden-repositories': ['lunch/old'],
      'repository-profiles': { 'lunch/app': { profiles: ['base.yaml'], authoritative: ['rulesets'] } },
    }),
    { branch: 'feature' },
  );
  github.write(preferences({ 'hidden-repositories': [] }));

  await preview.open('feature');
  expect(ready(preview.state.value)).toMatchObject({
    changedSharedPreferences: { names: ['assigned profiles', 'full section ownership'] },
    changedProfiles: [],
    unchangedProfileCount: 4,
  });
});

test('says nothing of shared preferences that hold the same in another layout', async () => {
  const github = repository();
  github.write(preferences({ 'hidden-repositories': ['lunch/old'] }));
  const { preview } = await setUp(github);
  github.write({ [preferencesPath]: '{ "hidden-repositories": ["lunch/old"] }' }, { branch: 'feature' });

  await preview.open('feature');
  expect(ready(preview.state.value).changedSharedPreferences).toBeUndefined();
});

test('names what a branch that deletes or moves the shared preferences takes away', async () => {
  const github = repository();
  const kept = preferences({ 'hidden-repositories': ['lunch/old'] });
  github.write(kept);
  const { preview } = await setUp(github);
  github.write({ [preferencesPath]: null }, { branch: 'deleted' });
  github.write({ [preferencesPath]: null, 'profiles/old.json': kept[preferencesPath] ?? '' }, { branch: 'moved' });

  for (const branch of ['deleted', 'moved']) {
    await preview.open(branch);
    expect(ready(preview.state.value).changedSharedPreferences).toEqual({ names: ['hidden repositories'] });
  }
});

test('says that the shared preferences change without naming what when a version of them cannot be read', async () => {
  const github = repository();
  github.write(preferences({}));
  const { preview } = await setUp(github);
  github.write({ [preferencesPath]: 'not JSON\n' }, { branch: 'feature' });

  await preview.open('feature');
  expect(ready(preview.state.value).changedSharedPreferences).toEqual({ names: [] });
});

test('looks for a change to the shared preferences when GitHub lists only some of the files', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  const many = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`docs/${index}.md`, `${index}\n`]));
  github.write({ ...many, ...preferences({ 'hidden-repository-owners': ['octo'] }) }, { branch: 'feature' });

  await preview.open('feature');
  expect(ready(preview.state.value)).toMatchObject({
    changedFilesTruncated: true,
    changedSharedPreferences: { names: ['hidden owners'] },
  });
});

test('opening the same branch again reads nothing, and a refresh reads it again', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write({ 'profiles/new.yaml': site }, { branch: 'feature' });
  await preview.open('feature');
  const reads = github.calls.length;

  await preview.open('feature');
  expect(github.calls).toHaveLength(reads);

  github.write({ 'profiles/other.yaml': site }, { branch: 'feature' });
  await preview.refresh();
  expect(ready(preview.state.value).changedProfiles.map((profile) => profile.path)).toEqual(['new.yaml', 'other.yaml']);
});

test('a later preview wins over a slower one, and each keeps only its own files', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write({ 'profiles/a.yaml': site }, { branch: 'a' });
  github.write({ 'profiles/b.yaml': site }, { branch: 'b' });

  await Promise.all([preview.open('a'), preview.open('b')]);
  const state = ready(preview.state.value);
  expect(state.branch).toBe('b');
  expect(
    await readdir('/preview', { withFileTypes: true }).then((entries) => entries.map((entry) => entry.name)),
  ).toEqual([state.branchProfilesFolder.split('/')[2]]);

  await preview.close();
  expect(preview.state.value).toEqual({ kind: 'idle' });
  expect(await readdir('/preview', { withFileTypes: true })).toEqual([]);
});

test('a branch that cannot be read fails with why, and keeps no files', async () => {
  const github = repository();
  const { preview } = await setUp(github);

  await preview.open('nope');
  expect(preview.state.value).toEqual({
    kind: 'failed',
    branch: 'nope',
    message: 'lunch/config has no branch named nope, or Repotted cannot read it.',
  });
  expect(await readdir('/preview', { withFileTypes: true })).toEqual([]);

  github.write({ 'profiles/new.yaml': site }, { branch: 'nope' });
  await preview.refresh();
  expect(ready(preview.state.value).changedProfiles).toHaveLength(1);
});

test('needs profiles kept in a repository', async () => {
  const github = repository();
  const profiles = new Profiles(github, memory(), () => undefined);
  const preview = new BranchPreview(github, profiles, () => undefined);

  await preview.open('feature');
  expect(preview.state.value).toMatchObject({
    kind: 'failed',
    message: expect.stringContaining('GitHub repository') as unknown,
  });
});

test('lists the branches to preview, without the default one', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  github.write({ 'profiles/a.yaml': site }, { branch: 'feature' });

  await preview.listBranches('lunch/config');
  expect(preview.branches.value).toEqual({
    kind: 'listed',
    defaultBranch: 'main',
    branches: ['feature'],
    moreBranchesThanListed: false,
  });
});

test('leaves out a profile broken alike on both sides, and names files by their path among the profiles', async () => {
  const github = repository();
  github.write({ 'profiles/bad.yaml': 'repository: { has_wiki: broken }\n' });
  const { preview } = await setUp(github);
  github.write(
    { 'profiles/new.yaml': site, 'profiles/worse.yaml': 'references: { rulesets: [missing.yaml] }\n' },
    { branch: 'feature' },
  );

  await preview.open('feature');
  const state = ready(preview.state.value);
  expect(state.changedProfiles.map((profile) => profile.path)).toEqual(['new.yaml', 'worse.yaml']);
  expect(state.changedProfiles[1]?.problemOnBranch).toContain('missing.yaml');
  expect(state.changedProfiles[1]?.problemOnBranch).not.toContain('/preview');
});

test('says when a profile that is broken on the default branch loads on the branch', async () => {
  const github = repository();
  github.write({ 'profiles/bad.yaml': 'repository: { has_wiki: broken }\n' });
  const { preview } = await setUp(github);
  github.write({ 'profiles/bad.yaml': site }, { branch: 'feature' });

  await preview.open('feature');
  const [fixed] = ready(preview.state.value).changedProfiles;
  expect(fixed).toMatchObject({ path: 'bad.yaml', status: 'changed', problemOnBranch: undefined });
  expect(fixed?.problemFixedByBranch).toContain('bad.yaml');
  expect(fixed?.problemFixedByBranch).not.toContain('/preview');
});

test('refuses a profile on the branch that references a file outside the profiles', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  await mkdir('/profiles/browser', { recursive: true });
  await writeFile('/profiles/browser/secret.yaml', rules);
  github.write(
    { 'profiles/evil.yaml': 'references: { rulesets: [../../../../profiles/browser/secret.yaml] }\n' },
    { branch: 'feature' },
  );

  await preview.open('feature');
  const [evil] = ready(preview.state.value).changedProfiles;
  expect(evil).toMatchObject({
    path: 'evil.yaml',
    problemOnBranch: 'It references a file outside the profiles folder.',
    sections: [],
  });
});

test('names the profiles changed here since the last sync, which it starts from', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  const copy = '/profiles/github/lunch/config/@profiles';
  await writeFile(`${copy}/base.yaml`, 'repository:\n  has_wiki: true\n');
  await rm(`${copy}/site.yaml`);
  await writeFile(`${copy}/mine.yaml`, site);
  github.write({ 'profiles/new.yaml': site }, { branch: 'feature' });

  await preview.open('feature');
  expect(ready(preview.state.value)).toMatchObject({
    localProfilesOlderThanDefaultBranch: false,
    profilesChangedSinceLastSync: ['base.yaml', 'mine.yaml', 'site.yaml'],
  });
});

test('says when GitHub has more branches than one page lists', async () => {
  const github = repository();
  const { preview } = await setUp(github);
  for (let index = 0; index < 100; index += 1) {
    github.write({ 'profiles/a.yaml': `labels: []\n# ${index}\n` }, { branch: `b${String(index).padStart(3, '0')}` });
  }

  await preview.listBranches('lunch/config');
  expect(preview.branches.value).toMatchObject({ kind: 'listed', moreBranchesThanListed: true });
});

test('the names of secrets read as listed or not, in an environment too', async () => {
  const github = repository();
  github.write({
    'profiles/base.yaml': 'secrets: [{ name: OLD }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }] }]\n',
  });
  const { preview } = await setUp(github);
  github.write(
    {
      'profiles/base.yaml':
        'secrets: [{ name: NPM_TOKEN }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }, { name: CERT }] }]\n',
    },
    { branch: 'agent/secrets' },
  );

  await preview.open('agent/secrets');

  const [base] = ready(preview.state.value).changedProfiles;
  expect(
    base?.sections.flatMap(({ title, rows }) => rows.map((row) => [title, row.label, row.key, row.before, row.after])),
  ).toEqual([
    ['Environments', 'qa: CERT', 'new secret name', 'Not listed', 'Listed'],
    ['Secrets', 'NPM_TOKEN', 'new secret name', 'Not listed', 'Listed'],
    ['Secrets', 'OLD', 'secret name removed', 'Listed', 'Not listed'],
  ]);
});
