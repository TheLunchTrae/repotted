import { applyPlan, createPlan, parseRepo } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import {
  answered,
  FakeGitHub,
  installedAccount,
  liveEnvironment,
  liveRuleset,
} from '../../../core/tests/support/fake-github.js';
import {
  type CompareRow,
  compareSections,
  Comparison,
  draftNote,
  linkedReviewNote,
  reviewNote,
  reviewOfPlan,
  reviewOfWarnings,
  reviewSections,
} from '../../src/app/apply/comparison.js';
import { mkdir, writeFile } from '../../src/engine/files.js';

const profile = { file: '/profiles/web.yaml', name: 'web' };

async function saved(text: string): Promise<void> {
  await mkdir('/profiles', { recursive: true });
  await writeFile(profile.file, text);
}

function rows(comparison: Comparison): string[] {
  return comparison.shown.value.flatMap((section) =>
    section.rows.map((row) => `${section.title} | ${row.label} | ${row.key} | ${row.now} -> ${row.wanted}`),
  );
}

function failure(comparison: Comparison): string {
  const state = comparison.state.value;
  return state.kind === 'failed' ? state.message : '';
}

const text = `repository:
  has_wiki: false
  has_issues: true
actions:
  allowed_actions: selected
  selected_actions:
    github_owned_allowed: true
labels:
  - name: bug
    color: d73a4a
  - name: old
    absent: true
drafts:
  repository:
    has_projects: false
`;

test('a comparison says what the profile would change, by section, and leaves out what matches and its drafts', async () => {
  await saved(text);
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'old', color: 'ffffff', description: null, default: false }],
  });
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(comparison.state.value).toMatchObject({ kind: 'compared', repository: 'lunch/app', profileName: 'web' });
  expect(rows(comparison)).toEqual([
    'Repository | Wiki | repository.has_wiki | On -> Off',
    'Actions | Allowed actions | actions.allowed_actions | All -> Selected',
    'Actions | Actions by GitHub | actions.selected_actions.github_owned_allowed | Not set -> On',
    'Labels | old | label deleted | On GitHub -> Deleted',
    'Labels | bug | new label | Not on GitHub -> Created',
  ]);
  expect(comparison.state.value).toMatchObject({ skippedDrafts: ['“Projects” in Repository'] });
  expect(comparison.counts.value).toEqual({
    differences: 5,
    locked: 0,
    matches: 1,
    missingSecrets: 0,
    fillerSecrets: 0,
  });
  // GitHub didn't say which installations the account has, so nothing is locked and there is nowhere to send them.
  expect(comparison.state.value).toMatchObject({ appAccess: undefined });
  expect(github.calls.every((call) => call.method === 'GET')).toBe(true);
});

test('a comparison skips a key Repotted does not know, and says so', async () => {
  await saved('repository: { has_wikki: true, has_issues: false }\n');
  const comparison = new Comparison(new FakeGitHub(), () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(rows(comparison)).toEqual(['Repository | Issues | repository.has_issues | On -> Off']);
  expect(comparison.state.value).toMatchObject({
    warnings: [`Skipped repository.has_wikki in web.yaml, a key Repotted doesn't know. Did you mean "has_wiki"?`],
  });
});

test('the search and the filter narrow the differences, and a new comparison clears them', async () => {
  await saved(text);
  const github = new FakeGitHub({
    account: installedAccount({ administration: 'write' }),
  });
  const comparison = new Comparison(github, () => undefined);
  await comparison.compare('lunch/app', profile);

  comparison.search.value = 'has_wiki';
  expect(rows(comparison)).toEqual(['Repository | Wiki | repository.has_wiki | On -> Off']);
  comparison.search.value = 'labels bug';
  expect(rows(comparison)).toEqual(['Labels | bug | new label | Not on GitHub -> Created']);

  comparison.search.value = '';
  comparison.showOnlyLockedDifferences.value = true;
  // The installation was granted Administration, which settings need, and not Issues, which labels need.
  expect(comparison.shown.value.map((section) => section.title)).toEqual(['Labels']);
  expect(comparison.shown.value[0]?.rows[0]?.lockReason).toBe('Needs Issues write');
  expect(comparison.counts.value).toEqual({
    differences: 4,
    locked: 1,
    matches: 1,
    missingSecrets: 0,
    fillerSecrets: 0,
  });
  expect(comparison.state.value).toMatchObject({
    appAccess: { settings: 'https://github.com/settings/installations/1' },
  });

  // Comparing again reads the profile as it is saved by then.
  await saved('repository:\n  has_wiki: false\n');
  await comparison.again();
  expect(comparison.showOnlyLockedDifferences.value).toBe(false);
  expect(comparison.search.value).toBe('');
  expect(rows(comparison)).toEqual(['Repository | Wiki | repository.has_wiki | On -> Off']);
});

test("a profile for the other kind of owner can't be compared, and says how to use its settings there", async () => {
  await saved('owner_type: organization\nrepository:\n  has_wiki: false\n');
  const comparison = new Comparison(new FakeGitHub({ ownerType: 'User' }), () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(comparison.state.value).toMatchObject({ kind: 'failed' });
  expect(failure(comparison)).toContain('make a copy of the profile');
});

test('a comparison that fails says why by the profile’s name, and a refused sign-in is reported', async () => {
  await saved('repository:\n  has_wiki: 5\n');
  const signedOut = vi.fn();
  const github = new FakeGitHub();
  const comparison = new Comparison(github, signedOut);

  await comparison.compare('lunch/app', profile);
  expect(comparison.state.value).toMatchObject({ kind: 'failed' });
  expect(failure(comparison)).toContain('web is not a valid profile');
  expect(signedOut).not.toHaveBeenCalled();

  await saved('repository:\n  has_wiki: false\n');
  github.fail('GET /repos/lunch/app', answered(401, 'Bad credentials'));
  await comparison.compare('lunch/app', profile);
  expect(comparison.state.value).toMatchObject({ kind: 'failed', message: 'Bad credentials' });
  expect(signedOut).toHaveBeenCalledOnce();
});

test('a slower comparison never replaces a later one, and one put away shows nothing when it lands', async () => {
  await saved('repository:\n  has_wiki: false\n');
  await writeFile('/profiles/other.yaml', 'repository:\n  has_issues: false\n');
  const comparison = new Comparison(new FakeGitHub(), () => undefined);

  const first = comparison.compare('lunch/app', profile);
  const second = comparison.compare('lunch/app', { file: '/profiles/other.yaml', name: 'other' });
  await Promise.all([first, second]);
  expect(comparison.state.value).toMatchObject({ kind: 'compared', profileName: 'other' });

  const third = comparison.compare('lunch/app', profile);
  comparison.close();
  await third;
  expect(comparison.state.value).toEqual({ kind: 'idle' });
});

test('a secret that is set is a match, and a missing one always shows but is no difference', async () => {
  await saved(
    'secrets: [{ name: NPM_TOKEN }, { name: DEPLOY_KEY }]\nenvironments: [{ name: qa, secrets: [{ name: DEPLOY_KEY }] }]\n',
  );
  const github = new FakeGitHub({
    secrets: [{ name: 'DEPLOY_KEY', updated_at: '2026-10-04T12:00:00Z' }],
    environments: [liveEnvironment('qa')],
  });
  const comparison = new Comparison(github, () => undefined);
  const shown = (): unknown =>
    comparison.shown.value
      .find((section) => section.section === 'secrets')
      ?.matches.map((row) => [row.label, row.key, row.value]);

  await comparison.compare('lunch/app', profile);

  expect(comparison.counts.value).toEqual({
    differences: 0,
    locked: 0,
    matches: 2,
    missingSecrets: 2,
    fillerSecrets: 0,
  });
  const missing = [
    ['NPM_TOKEN', 'secret', 'Not set on GitHub'],
    ['DEPLOY_KEY', 'secret in qa', 'Not set on GitHub'],
  ];
  expect(shown()).toEqual(missing);
  comparison.showOnlyDifferences.value = false;
  expect(shown()).toEqual([missing[0], ['DEPLOY_KEY', 'secret', 'Set on GitHub Oct 4, 2026'], missing[1]]);
});

test("a repository's secret matches though an environment lacks one of the same name", async () => {
  await saved('secrets: [{ name: KEY }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }] }]\n');
  const github = new FakeGitHub({ secrets: [{ name: 'KEY', updated_at: '2026-11-02T08:30:00Z' }] });
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(comparison.state.value).toMatchObject({
    matching: [
      {
        title: 'Secrets',
        rows: [
          { label: 'KEY', key: 'secret', secret: 'set' },
          { label: 'KEY', key: 'secret in qa', secret: 'missing' },
        ],
      },
    ],
  });
});

type Changes = Parameters<typeof compareSections>[0]['changes'];

function compared(changes: Changes, locks: ReadonlyMap<number, string> = new Map()): string[] {
  const plan = { repository: 'lunch/app', desired: {}, changes, secrets: [], skipped: [], warnings: [] };
  return compareSections(plan, locks).flatMap((section) =>
    section.rows.map(
      (row: CompareRow) =>
        `${row.kind} | ${row.label} | ${row.key} | ${row.now} -> ${row.wanted}${row.lockReason === undefined ? '' : ` | ${row.lockReason}`}`,
    ),
  );
}

const request = { method: 'PUT', path: '/repos/lunch/app/x' } as const;

test('a Pages site made or deleted whole is one difference', () => {
  expect(
    compared(
      [{ section: 'pages', action: 'delete', target: 'pages', fields: [], request }],
      new Map([[0, 'Needs Pages write']]),
    ),
  ).toEqual(['removes | GitHub Pages site | pages | On GitHub -> Deleted | Needs Pages write']);
});

const wholeRuleset = {
  name: 'Main',
  target: 'branch' as const,
  enforcement: 'disabled' as const,
  bypass_actors: [
    { actor_type: 'Team', actor_id: 4, bypass_mode: 'pull_request' as const },
    { actor_type: 'DeployKey', actor_id: null, bypass_mode: 'always' as const },
  ],
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH', 'release/*'], exclude: [] } },
  rules: [
    { type: 'deletion' },
    {
      type: 'required_status_checks',
      parameters: { required_status_checks: [{ context: 'test' }, { context: 'lint', integration_id: 15 }] },
    },
  ],
};

async function newEntryRows(desired: Parameters<typeof createPlan>[2]): Promise<Record<string, unknown>> {
  const plan = await createPlan(new FakeGitHub({ settings: { '/pages': null } }), parseRepo('lunch/app'), desired);
  return Object.fromEntries(
    compareSections(plan, new Map()).flatMap((section) =>
      section.rows.map((row) => [
        `${row.label} | ${row.key} | ${row.wanted}`,
        row.fields?.map(({ key, value }) => `${key}: ${value}`),
      ]),
    ),
  );
}

test('a new ruleset is one row that says what it holds', async () => {
  expect(await newEntryRows({ rulesets: [wholeRuleset, { name: 'Bare' }] })).toEqual({
    'Main | new ruleset | Created': [
      'target: branch',
      'enforcement: disabled',
      'bypass_actors: Team 4 (pull requests only), Deploy keys (always)',
      'conditions.ref_name.include: ~DEFAULT_BRANCH, release/*',
      'rules[deletion]: Restrict deletions',
      'rules[required_status_checks]: Require status checks to pass',
      'rules[required_status_checks].parameters.strict_required_status_checks_policy: Off',
      'rules[required_status_checks].parameters.required_status_checks: test, lint (App 15)',
    ],
    'Bare | new ruleset | Created': ['target: branch', 'enforcement: active', 'rules: None', 'conditions: None'],
  });
});

test('a new ruleset says when its conditions name nothing, and which actor of any type can bypass it', async () => {
  const rules = [{ type: 'deletion' }];
  expect(
    await newEntryRows({
      rulesets: [
        { name: 'Unnamed', rules, conditions: { ref_name: {} } },
        {
          name: 'Push',
          target: 'push',
          rules,
          bypass_actors: [{ actor_type: 'User', actor_id: 7, bypass_mode: 'always' }],
        },
      ],
    }),
  ).toEqual({
    'Unnamed | new ruleset | Created': [
      'target: branch',
      'enforcement: active',
      'conditions: None',
      'rules[deletion]: Restrict deletions',
    ],
    'Push | new ruleset | Created': [
      'target: push',
      'enforcement: active',
      'bypass_actors: User 7 (always)',
      'rules[deletion]: Restrict deletions',
    ],
  });
});

test('a new environment, Actions policy, label, autolink and Pages site say what they hold', async () => {
  expect(
    await newEntryRows({
      pages: { build_type: 'legacy', source: { branch: 'main', path: '/docs' } },
      autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example/<num>' }],
      actions_policies: [
        {
          name: 'Approved',
          rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['push', 'pull_request'] } }],
        },
      ],
      environments: [
        {
          name: 'production',
          wait_timer: 15,
          reviewers: [
            { type: 'User', id: 7 },
            { type: 'Team', id: 4 },
          ],
          variables: [{ name: 'REGION', value: 'eu' }],
        },
      ],
      labels: [{ name: 'bug', color: 'd73a4a', description: '' }],
    }),
  ).toEqual({
    'GitHub Pages site | pages | Created': [
      'pages.build_type: A branch',
      'pages.source.branch: main',
      'pages.source.path: /docs',
    ],
    'JIRA- | new autolink | Created': ['url_template: https://jira.example/<num>', 'is_alphanumeric: On'],
    'Approved | new Actions policy | Created': [
      'enforcement: active',
      'rules[restrict_action_events]: On',
      'rules[restrict_action_events].parameters.allowed_events: push, pull_request',
    ],
    'production | new environment | Created': [
      'wait_timer: 15',
      'prevent_self_review: Off',
      'can_admins_bypass: On',
      'reviewers: User 7, Team 4',
    ],
    'production: REGION | new variable | eu': [],
    'bug | new label | Created': ['color: d73a4a'],
  });
});

test('a review notes a new ruleset that is not active or can be bypassed, and no ruleset that is only changed', async () => {
  const notesOf = async (github: FakeGitHub, rulesets: Parameters<typeof createPlan>[2]['rulesets']) =>
    reviewOfPlan(await createPlan(github, parseRepo('lunch/app'), { rulesets }), new Map(), []).warnings;

  expect(
    await notesOf(new FakeGitHub(), [wholeRuleset, { name: 'Trial', enforcement: 'evaluate' }, { name: 'Plain' }]),
  ).toEqual([
    {
      text: 'New ruleset "Main" is disabled, so it blocks nothing',
      about: { section: 'rulesets', key: 'Main' },
    },
    {
      text: 'New ruleset "Main" can be bypassed by Team 4 (pull requests only) and Deploy keys (always)',
      about: { section: 'rulesets', key: 'Main' },
    },
    {
      text: 'New ruleset "Trial" only evaluates, so it reports what it would block and blocks nothing',
      about: { section: 'rulesets', key: 'Trial' },
    },
  ]);
  expect(await notesOf(new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] }), [wholeRuleset])).toEqual([]);
});

test("an environment's branch policy is what is made or removed, not the environment", () => {
  const policy = (name: string, type: 'branch' | 'tag', action: 'create' | 'delete'): Changes[number] => ({
    section: 'environments',
    action,
    target: 'prod',
    fields: [],
    request,
    entry: { name: 'prod', branch_policy: { name, type } },
  });

  expect(compared([policy('release/*', 'branch', 'delete'), policy('v*', 'tag', 'create')])).toEqual([
    'removes | prod: release/* | branch policy deleted | On GitHub -> Deleted',
    'adds | prod: v* | new tag policy | Not on GitHub -> Created',
  ]);
});

test('a variable of a repository or an environment is a row with its value', () => {
  const changed = {
    action: 'update',
    fields: [{ field: 'value', from: 'old', to: 'new' }],
    target: 'TEAM',
    request,
  } as const;
  const created = { action: 'create', fields: [{ field: 'value', to: 'new' }], target: 'TEAM', request } as const;
  const inProduction = { name: 'production', variable: { name: 'TEAM' } };
  expect(
    compared([
      { ...changed, section: 'variables', entry: { name: 'TEAM' } },
      { ...created, section: 'variables', entry: { name: 'KEY' } },
      { ...changed, section: 'environments', entry: inProduction },
      { ...created, section: 'environments', entry: inProduction },
      { ...created, action: 'delete', fields: [], section: 'environments', entry: inProduction },
    ]),
  ).toEqual([
    'changes | TEAM | value | old -> new',
    'adds | KEY | new variable | Not on GitHub -> new',
    'changes | production: TEAM | value | old -> new',
    'adds | production: TEAM | new variable | Not on GitHub -> new',
    'removes | production: TEAM | variable deleted | On GitHub -> Deleted',
  ]);
});

test("a changed entry is a row for each thing that differs, down to one rule's number", () => {
  const rule = (count: number): unknown => ({
    type: 'pull_request',
    parameters: { required_approving_review_count: count, dismiss_stale_reviews_on_push: true },
  });
  expect(
    compared([
      {
        section: 'rulesets',
        action: 'update',
        target: 'Main',
        request,
        entry: { name: 'Main' },
        fields: [
          { field: 'enforcement', from: 'evaluate', to: 'active' },
          { field: 'rules', from: [{ type: 'deletion' }, rule(1)], to: [rule(2), { type: 'non_fast_forward' }] },
        ],
      },
    ]),
  ).toEqual([
    'changes | Main | enforcement | evaluate -> active',
    'removes | Main | rules[deletion] | {"type":"deletion"} -> Not set',
    'changes | Main | rules[pull_request].parameters.required_approving_review_count | 1 -> 2',
    'adds | Main | rules[non_fast_forward] | Not set -> {"type":"non_fast_forward"}',
  ]);
});

test('an autolink GitHub has to remake is one change to it, and a group of settings is a row for each', () => {
  const autolink = (action: 'create' | 'delete'): Changes[number] => ({
    section: 'autolinks',
    action,
    target: 'JIRA-',
    request,
    entry: { name: 'JIRA-' },
    fields: action === 'delete' ? [] : [{ field: 'url_template', from: 'https://old/<num>', to: 'https://new/<num>' }],
  });
  expect(compared([autolink('delete'), autolink('create')], new Map([[0, 'Needs Administration write']]))).toEqual([
    'changes | JIRA- | url_template | https://old/<num> -> https://new/<num> | Needs Administration write',
  ]);

  expect(
    compared([
      {
        section: 'pages',
        action: 'update',
        target: 'pages',
        request,
        fields: [{ field: 'source', from: { branch: 'main', path: '/' }, to: { branch: 'main', path: '/docs' } }],
      },
    ]),
  ).toEqual(['changes | Folder | pages.source.path | / (root) -> /docs']);
});

test('an App that is not installed on the repository locks every difference and offers to install it', async () => {
  await saved('repository:\n  has_wiki: false\n');
  const github = new FakeGitHub({ account: { login: 'lunch', name: null, repositories: [], installations: [] } });
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(comparison.state.value).toMatchObject({ kind: 'compared', appAccess: 'install' });
  expect(comparison.shown.value[0]?.rows[0]?.lockReason).toBe('Needs the GitHub App installed on this repository');
});

test('a failure names a definition it references by its file beside the profile, not by where the browser keeps it', async () => {
  await saved('references: { rulesets: [base.yaml] }\n');
  const comparison = new Comparison(new FakeGitHub(), () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(failure(comparison)).toContain('base.yaml');
  expect(failure(comparison)).not.toContain('/profiles/');

  await mkdir('/profiles/teams', { recursive: true });
  await writeFile('/profiles/teams/api.yaml', 'references: { rulesets: [../base.yaml] }\n');
  await comparison.compare('lunch/app', { file: '/profiles/teams/api.yaml', name: 'teams/api', folder: '/profiles' });
  expect(failure(comparison)).toContain('base.yaml');
  expect(failure(comparison)).not.toContain('/profiles/');
});

function matches(comparison: Comparison): string[] {
  return comparison.shown.value.flatMap((section) =>
    section.matches.map((row) => `${section.title} | ${row.label} | ${row.key} | ${row.value ?? 'whole'}`),
  );
}

test('what matches is folded away at first, and shows with the differences when asked for', async () => {
  await saved(`repository:
  has_wiki: false
  has_issues: true
merge:
  allow_squash_merge: true
actions:
  allowed_actions: selected
  selected_actions:
    github_owned_allowed: true
    verified_allowed: false
labels:
  - name: bug
    color: d73a4a
  - name: kept
    color: ffffff
  - name: gone
    absent: true
`);
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'kept', color: 'ffffff', description: null, default: false }],
    actions: { enabled: true, allowed_actions: 'selected' },
    selected: { github_owned_allowed: false, verified_allowed: false, patterns_allowed: [] },
  });
  const comparison = new Comparison(github, () => undefined);
  await comparison.compare('lunch/app', profile);

  expect(matches(comparison)).toEqual([]);
  expect(comparison.counts.value).toMatchObject({ differences: 3, matches: 5 });

  comparison.showOnlyDifferences.value = false;
  // A label the profile removes that is already gone is neither a difference nor a match.
  expect(matches(comparison)).toEqual([
    'Repository | Issues | repository.has_issues | On',
    'Merge | Allow squash merging | merge.allow_squash_merge | On',
    'Actions | Allowed actions | actions.allowed_actions | Selected',
    'Actions | Actions by verified creators | actions.selected_actions.verified_allowed | Off',
    'Labels | kept | label | whole',
  ]);
  // A section with only matches shows too, in the profile's order.
  expect(comparison.shown.value.map((section) => section.title)).toEqual(['Repository', 'Merge', 'Actions', 'Labels']);

  comparison.search.value = 'squash';
  expect(matches(comparison)).toEqual(['Merge | Allow squash merging | merge.allow_squash_merge | On']);
  expect(rows(comparison)).toEqual([]);
});

test('what the comparison left out, or makes whole, is not said to need no change', async () => {
  await saved(`repository:
  has_wiki: true
actions:
  allowed_actions: all
  selected_actions:
    verified_allowed: true
  oidc_customization_sub:
    use_default: true
    include_claim_keys: [repo]
pages:
  build_type: workflow
  https_enforced: true
labels:
  - name: bug
    color: d73a4a
`);
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'bug', color: 'd73a4a', description: null, default: false }],
  });
  github.fail('GET /repos/lunch/app/labels', answered(403, 'Resource not accessible by integration'));
  github.state.settings['/actions/oidc/customization/sub'] = { use_default: true };
  const comparison = new Comparison(github, () => undefined);
  await comparison.compare('lunch/app', profile);
  comparison.showOnlyDifferences.value = false;

  // The selected actions don't apply while all are allowed, GitHub ignores
  // the claim keys with the default subject, the Pages site is new, so none
  // of its settings is there yet, and the labels couldn't be read.
  expect(rows(comparison)).toContain('Pages | GitHub Pages site | pages | Not on GitHub -> Created');
  expect(matches(comparison)).toEqual([
    'Repository | Wiki | repository.has_wiki | On',
    'Actions | Allowed actions | actions.allowed_actions | All',
    'Actions | Use the default subject claim | actions.oidc_customization_sub.use_default | On',
  ]);
});

test('a ruleset whose bypass list GitHub hides is not said to need no change, and only the list is said to be left out', async () => {
  await saved('rulesets: [{ name: Main, bypass_actors: [] }, { name: Tags, enforcement: active }]\n');
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Tags')] });
  github.state.viewer = { ...github.state.viewer, admin: false };
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', profile);
  comparison.showOnlyDifferences.value = false;

  expect(matches(comparison)).toEqual(['Rulesets | Tags | ruleset | whole']);
  expect(comparison.state.value).toMatchObject({
    warnings: [
      'Skipped “Bypass list” of ruleset "Main": GitHub reports who can bypass "Main" only to those who can change it',
    ],
  });
});

test("the choice to show what needs no change stays for the next comparison, and Can't change hides it", async () => {
  await saved('repository:\n  has_wiki: true\n  has_issues: false\n');
  const comparison = new Comparison(new FakeGitHub(), () => undefined);
  await comparison.compare('lunch/app', profile);
  comparison.showOnlyDifferences.value = false;

  await comparison.again();
  expect(matches(comparison)).toEqual(['Repository | Wiki | repository.has_wiki | On']);

  comparison.showOnlyLockedDifferences.value = true;
  expect(matches(comparison)).toEqual([]);
});

test('review notes and drafts name each setting by its label, not its profile key', async () => {
  await saved(`merge:
  allow_merge_commit: false
  merge_commit_message: PR_TITLE
actions:
  enabled: false
  allowed_actions: selected
drafts:
  repository:
    has_projects: false
  actions:
    selected_actions:
      github_owned_allowed: true
  security:
    security_and_analysis:
      secret_scanning:
        status: enabled
  custom_properties:
    cost_center: web
  unset:
    - repository.has_wiki
`);
  const comparison = new Comparison(new FakeGitHub(), () => undefined);

  await comparison.compare('lunch/app', profile);

  expect(comparison.state.value).toMatchObject({
    warnings: [
      'Skipped “Merge commit message” in Merge: it does not apply while “Allow merge commits” is off',
      'Skipped “Allowed actions” in Actions: it only applies while Actions is enabled',
    ],
    skippedDrafts: [
      '“Projects” in Repository',
      '“Wiki” in Repository (stops managing it)',
      '“Advanced Security” and “Secret scanning” in Security',
      '“Actions by GitHub”, “Actions by verified creators” and “Allowed action patterns” in Actions',
      '“cost_center” in Custom properties',
    ],
  });
});

test('an exclusion that leaves nothing out, and a drafted entry, read in words', () => {
  const unmatched = (exclusion: string) =>
    reviewNote({
      exclusion,
      message: `Excluding ${exclusion} leaves nothing out, since the profile sets nothing it names`,
    });
  expect(unmatched('actions.access_level')).toBe(
    'Excluding “Accessible from” in Actions leaves nothing out, since the profile sets nothing it names',
  );
  expect(unmatched('rulesets/Main')).toBe(
    'Excluding ruleset "Main" leaves nothing out, since the profile sets nothing it names',
  );
  expect(draftNote({ section: 'labels', target: 'bug', unset: true })).toBe('Label "bug" (stops managing it)');
});

test('a note that skips a setting or an entry says which, and no other note does', () => {
  const about = (warning: Parameters<typeof linkedReviewNote>[0]) => linkedReviewNote(warning).about;
  expect(
    about({
      section: 'actions',
      key: 'selected_actions',
      field: 'patterns_allowed',
      cause: 'not_applicable',
      message: 'it only applies while Actions allows only selected actions',
    }),
  ).toEqual({
    section: 'actions',
    key: 'selected_actions.patterns_allowed',
  });
  expect(about({ section: 'labels', key: 'bug', cause: 'refused', message: 'GitHub refused it' })).toEqual({
    section: 'labels',
    key: 'bug',
  });
  expect(
    about({ section: 'rulesets', key: 'Main', field: 'bypass_actors', cause: 'refused', message: 'GitHub hides it' }),
  ).toEqual({ section: 'rulesets', key: 'Main' });
  expect(
    about({ section: 'rulesets', message: 'Rulesets from above the repository are not reconciled' }),
  ).toBeUndefined();
  expect(
    about({ exclusion: 'rulesets/Main', section: 'rulesets', key: 'Main', cause: 'refused', message: 'x' }),
  ).toBeUndefined();
});

test('a setting the plan skips while another turns it off is a row under that one, not a note', async () => {
  const plan = await createPlan(new FakeGitHub(), parseRepo('lunch/app'), {
    actions: {
      enabled: false,
      allowed_actions: 'selected',
      sha_pinning_required: true,
      selected_actions: { github_owned_allowed: true },
      can_approve_pull_request_reviews: true,
    },
  });
  const sections = compareSections(plan, new Map());

  const { skipped, notes } = reviewOfWarnings(plan, sections);

  expect(notes).toEqual([]);
  expect(
    reviewSections(sections, skipped).flatMap((section) =>
      section.rows.map((row) => (row.kind === 'skipped' ? `skipped ${row.key} ${row.value}` : row.key)),
    ),
  ).toEqual([
    'actions.enabled',
    'skipped actions.allowed_actions Selected',
    'skipped actions.selected_actions.github_owned_allowed On',
    'skipped actions.sha_pinning_required On',
    'actions.can_approve_pull_request_reviews',
  ]);
  expect(skipped[0]).toMatchObject({
    label: 'Allowed actions',
    reason: 'Not applied: it only applies while Actions is enabled',
    about: { section: 'actions', key: 'allowed_actions' },
  });
});

test('a setting skipped while a setting the profile leaves alone turns it off comes last in its section', async () => {
  const plan = await createPlan(new FakeGitHub({ actions: { enabled: false } }), parseRepo('lunch/app'), {
    repository: { has_wiki: false },
    actions: { allowed_actions: 'selected' },
  });
  const sections = compareSections(plan, new Map());

  const { skipped } = reviewOfWarnings(plan, sections);

  expect(
    reviewSections(sections, skipped).map((section) => [
      section.title,
      section.rows.map((row) => `${row.kind} ${row.key}`),
    ]),
  ).toEqual([
    ['Repository', ['changes repository.has_wiki']],
    ['Actions', ['skipped actions.allowed_actions']],
  ]);
});

test('a skip that names no setting the profile sets stays a note', () => {
  const plan = {
    repository: 'lunch/app',
    desired: { pages: { build_type: 'legacy' as const } },
    changes: [],
    secrets: [],
    skipped: [],
    warnings: [
      {
        section: 'pages' as const,
        cause: 'not_applicable' as const,
        message: 'a new site built from a branch needs a source branch, or a workflow to build it',
      },
    ],
  };

  const { skipped, notes } = reviewOfWarnings(plan, []);

  expect(skipped).toEqual([]);
  expect(notes.map((note) => note.text)).toEqual([
    'Skipped Pages: a new site built from a branch needs a source branch, or a workflow to build it',
  ]);
});

test("a pattern a repository's own settings add shows as a difference alone, or as a match", async () => {
  const own = { file: '/profiles/repositories/lunch/app.yaml', name: 'Own settings', folder: '/profiles' };
  await mkdir('/profiles/repositories/lunch', { recursive: true });
  await writeFile(
    own.file,
    'kind: repository\napply_to: lunch/app\nactions: { allowed_actions: selected, selected_actions: { additional_patterns_allowed: ["octo/build@*"] } }\n',
  );
  const github = new FakeGitHub();
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', own);
  comparison.showOnlyDifferences.value = false;

  expect(rows(comparison).some((row) => row.includes('actions.selected_actions.patterns_allowed'))).toBe(true);
  expect(matches(comparison)).toEqual([]);

  const plan = await createPlan(github, parseRepo('lunch/app'), {
    actions: { allowed_actions: 'selected', selected_actions: { patterns_allowed: ['octo/build@*'] } },
  });
  await applyPlan(github, plan);
  await comparison.again();
  comparison.showOnlyDifferences.value = false;

  expect(rows(comparison)).toEqual([]);
  expect(matches(comparison).some((row) => row.includes('additional_patterns_allowed'))).toBe(true);
});

test('a skipped setting shows once where the plan writes its section in two goes', async () => {
  const github = new FakeGitHub({
    actions: { enabled: false },
    settings: { '/code-scanning/default-setup': { state: 'not-configured', runner_type: null, runner_label: null } },
  });
  // Turning Actions on goes ahead of the code scanning setup, and the rest of Actions comes after it.
  const plan = await createPlan(github, parseRepo('lunch/app'), {
    actions: {
      enabled: true,
      allowed_actions: 'all',
      selected_actions: { github_owned_allowed: true },
      default_workflow_permissions: 'read',
    },
    security: { code_scanning_default_setup: { state: 'configured' } },
  });
  const sections = compareSections(plan, new Map());
  expect(sections.filter((section) => section.section === 'actions')).toHaveLength(1);

  const { skipped } = reviewOfWarnings(plan, sections);

  expect(
    reviewSections(sections, skipped)
      .flatMap((section) => section.rows)
      .filter((row) => row.kind === 'skipped')
      .map((row) => row.key),
  ).toEqual(['actions.selected_actions.github_owned_allowed']);
});

test('every difference counted is shown where the plan writes a section in two goes', async () => {
  await saved(
    'actions: { enabled: true, default_workflow_permissions: read }\nsecurity: { code_scanning_default_setup: { state: configured } }\n',
  );
  const github = new FakeGitHub({
    actions: { enabled: false },
    settings: { '/code-scanning/default-setup': { state: 'not-configured', runner_type: null, runner_label: null } },
  });
  const comparison = new Comparison(github, () => undefined);

  await comparison.compare('lunch/app', profile);

  const shownKeys = (): string[] =>
    comparison.shown.value.flatMap((section) => section.rows.map((row) => row.key)).toSorted();
  const everyDifference = [
    'actions.default_workflow_permissions',
    'actions.enabled',
    'security.code_scanning_default_setup.state',
  ];
  expect(comparison.counts.value.differences).toBe(3);
  expect(shownKeys()).toEqual(everyDifference);

  comparison.showOnlyDifferences.value = false;
  expect(shownKeys()).toEqual(everyDifference);
  expect(comparison.shown.value.flatMap((section) => section.matches)).toEqual([]);
});
