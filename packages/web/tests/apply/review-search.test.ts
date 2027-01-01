import { applyPlan, createPlan, parseRepo } from '@repotted/core';
import { expect, test } from 'vitest';

import { answered, FakeGitHub, liveEnvironment, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { Apply } from '../../src/app/apply/apply.js';
import { reviewOfPlan } from '../../src/app/apply/comparison.js';
import {
  foundAnything,
  type FoundInReview,
  searchAnswer,
  searchBatch,
  searchReview,
} from '../../src/app/apply/review-search.js';
import { writeFiles } from '../support/profile-files.js';

const nothingFound = { differences: 0, needAccess: 0, unchanged: 0, notApplied: 0, leftOut: 0, notes: 0, secrets: 0 };

const profile = {
  repository: { has_wiki: false, has_projects: true },
  actions: { selected_actions: { github_owned_allowed: true } },
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'question', absent: true as const },
  ],
};

async function reviewOf(
  desired: Parameters<typeof createPlan>[2],
  github = new FakeGitHub(),
  leftOut: readonly string[] = [],
) {
  const plan = await createPlan(github, parseRepo('lunch/app'), desired);
  return { ...reviewOfPlan(plan, new Map(), []), leftOut, repository: 'lunch/app' };
}

async function review(leftOut: readonly string[] = []) {
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'question', color: 'd876e3', description: null, default: true }],
  });
  return reviewOf(profile, github, leftOut);
}

function keys(found: FoundInReview | undefined): readonly string[] {
  return (found?.sections ?? []).flatMap(({ rows, unchanged }) => [
    ...rows.map((row) => `${row.kind} ${row.key}`),
    ...unchanged.map((row) => `unchanged ${row.key}`),
  ]);
}

test('a search finds a setting by name, key, value and synonym, and says whether it changes', async () => {
  const reviewed = await review();

  expect(keys(searchReview(reviewed, 'Wiki'))).toEqual(['changes repository.has_wiki']);
  expect(keys(searchReview(reviewed, 'repository.has_wiki'))).toEqual(['changes repository.has_wiki']);
  expect(keys(searchReview(reviewed, 'deleted'))).toEqual(['removes label deleted']);
  expect(keys(searchReview(reviewed, 'kanban'))).toEqual(['unchanged repository.has_projects']);
  expect(keys(searchReview(reviewed, 'actions by github'))).toEqual([
    'skipped actions.selected_actions.github_owned_allowed',
  ]);
});

test('a setting is found with its value, and a word for no value finds nothing', async () => {
  const reviewed = await review();

  expect(keys(searchReview(reviewed, 'wiki off'))).toEqual(['changes repository.has_wiki']);
  expect(keys(searchReview(reviewed, 'not on github'))).toEqual([]);
});

test('a search without words is no search', async () => {
  expect(searchReview(await review(), ' . ')).toBeUndefined();
  expect(searchBatch([await review()], '')).toBeUndefined();
});

test('the answer tells what changes from what matches and does not', async () => {
  const reviewed = await review(['merge.allow_squash_merge']);
  const answerTo = (search: string): string => {
    const found = searchReview(reviewed, search);
    return found === undefined ? '' : searchAnswer(search, found.amounts);
  };

  expect(answerTo('wiki ')).toBe('1 difference matches “wiki”.');
  expect(answerTo('repository')).toBe('1 difference matches “repository”. Also matching: 1 with no change.');
  expect(answerTo('projects')).toBe('Nothing matching “projects” is being changed. What matches: 1 with no change.');
  expect(answerTo('squash')).toBe('Nothing matching “squash” is being changed. What matches: 1 left out.');
  expect(answerTo('actions by github')).toBe(
    'Nothing matching “actions by github” is being changed. What matches: 1 not applied.',
  );
  expect(answerTo('secret scanning')).toBe('Nothing in this review matches “secret scanning”.');
  expect(foundAnything(searchReview(reviewed, 'secret scanning')?.amounts ?? nothingFound)).toBe(false);
});

const main = {
  name: 'Main',
  target: 'branch' as const,
  enforcement: 'active' as const,
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
  rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
};

test('a created entry is found by what it holds, by the names GitHub and the editor give it', async () => {
  const reviewed = await reviewOf({
    rulesets: [main],
    environments: [{ name: 'production', wait_timer: 15 }],
    labels: [{ name: 'bug', color: 'd73a4a', description: 'Broken' }],
    autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example/<num>' }],
  });

  expect(keys(searchReview(reviewed, 'jira.example'))).toEqual(['adds new autolink']);
  expect(keys(searchReview(reviewed, 'is_alphanumeric'))).toEqual(['adds new autolink']);
  for (const search of ['non_fast_forward', 'block force pushes', 'default branch', 'restrict deletions']) {
    expect(keys(searchReview(reviewed, search)), search).toEqual(['adds new ruleset']);
  }
  expect(keys(searchReview(reviewed, 'wait timer'))).toEqual(['adds new environment']);
  expect(keys(searchReview(reviewed, 'd73a4a'))).toEqual(['adds new label']);
});

test('a changed rule is found by its name in the editor, and a rule that stays is not said to change', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] });
  const reviewed = await reviewOf({ rulesets: [main] }, github);

  expect(searchReview(reviewed, 'block force pushes')?.amounts.differences).toBeGreaterThan(0);
  expect(keys(searchReview(reviewed, 'restrict deletions'))).toEqual(['unchanged rest of this ruleset']);
});

test('an unchanged entry is found by what it holds, and one already deleted by its name', async () => {
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'bug', color: 'd73a4a', description: 'Broken', default: false }],
  });
  const reviewed = await reviewOf(
    {
      labels: [
        { name: 'bug', color: 'd73a4a' },
        { name: 'old', absent: true },
      ],
    },
    github,
  );

  expect(keys(searchReview(reviewed, 'd73a4a'))).toEqual(['unchanged label']);
  expect(keys(searchReview(reviewed, 'old'))).toEqual(['unchanged label already deleted']);
});

test('a changed field of an entry is found by its name in the editor', async () => {
  const pullRequest = (count: number) => ({
    type: 'pull_request',
    parameters: { required_approving_review_count: count },
  });
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main', { rules: [pullRequest(1)] })] });
  const reviewed = await reviewOf(
    {
      rulesets: [{ name: 'Main', rules: [pullRequest(2)] }],
      environments: [{ name: 'production', can_admins_bypass: false }],
    },
    github,
  );

  expect(searchReview(reviewed, 'required approvals')?.amounts.differences).toBe(1);
  expect(keys(searchReview(reviewed, 'administrators'))).toEqual(['adds new environment']);
});

test('a Pages site made or deleted whole is found by every setting of a site', async () => {
  const made = await reviewOf({ pages: { build_type: 'workflow' } }, new FakeGitHub({ settings: { '/pages': null } }));
  const github = new FakeGitHub({
    settings: {
      '/pages': {
        build_type: 'legacy',
        source: { branch: 'main', path: '/' },
        cname: 'docs.example.com',
        public: true,
      },
    },
  });
  const deleted = await reviewOf({ pages: { absent: true } }, github);

  expect(searchReview(made, 'workflow')?.amounts.differences).toBe(1);
  expect(searchReview(deleted, 'custom domain')?.amounts.differences).toBe(1);
  expect(searchReview(deleted, 'unpublish')?.amounts.differences).toBe(1);
  expect(searchReview(deleted, 'docs.example.com')?.holdsUnsearchedEntries).toBe(true);
});

test('a branch policy being added is not also said to stay, and the rest of its environment is', async () => {
  const github = new FakeGitHub();
  const environment = {
    name: 'production',
    wait_timer: 15,
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    branch_policies: [{ name: 'main' }],
  };
  await applyPlan(github, await createPlan(github, parseRepo('lunch/app'), { environments: [environment] }));
  const reviewed = await reviewOf(
    { environments: [{ ...environment, branch_policies: [{ name: 'main' }, { name: 'release' }] }] },
    github,
  );

  expect(searchReview(reviewed, 'release')?.amounts).toEqual({ ...nothingFound, differences: 1 });
  expect(keys(searchReview(reviewed, 'wait timer'))).toEqual(['unchanged rest of this environment']);
  expect(searchReview(reviewed, 'deployment branches')?.amounts.differences).toBe(1);
});

test('a variable is found by its name and value, new or changed, and is not also said to stay', async () => {
  const github = new FakeGitHub({ variables: [{ name: 'REGION', value: 'eu-west' }] });
  const reviewed = await reviewOf(
    {
      variables: [
        { name: 'REGION', value: 'us-east' },
        { name: 'APPLE_TEAM_ID', value: 'A1B2C3D4E5' },
      ],
    },
    github,
  );

  for (const search of ['apple_team', 'A1B2C3D4E5', 'team id a1b2']) {
    expect(keys(searchReview(reviewed, search)), search).toEqual(['adds new variable']);
  }
  for (const search of ['region', 'eu-west', 'us-east']) {
    expect(keys(searchReview(reviewed, search)), search).toEqual(['changes value']);
  }
  expect(searchReview(reviewed, 'variables')?.amounts).toEqual({ ...nothingFound, differences: 2 });
  expect(searchReview(reviewed, 'name')?.amounts).toEqual(nothingFound);
});

test('a new value is found even when it reads like a setting without one', async () => {
  const variables = [{ name: 'REGION', value: 'Not set' }];
  const github = new FakeGitHub({ variables: [{ name: 'REGION', value: 'eu-west' }] });

  expect(keys(searchReview(await reviewOf({ variables }, github), 'not set'))).toHaveLength(1);
  expect(keys(searchReview(await reviewOf({ variables }), 'not set'))).toEqual(['adds new variable']);
});

test('a variable that stays is found by its value, each line of it', async () => {
  const variables = [{ name: 'NOTES', value: 'first\nsecond' }];
  const reviewed = await reviewOf({ variables }, new FakeGitHub({ variables }));

  expect(keys(searchReview(reviewed, 'second'))).toEqual(['unchanged variable']);
});

test('a variable of an environment is found by its name and value, apart from those of it that stay', async () => {
  const github = new FakeGitHub();
  const production = {
    name: 'production',
    wait_timer: 15,
    variables: [
      { name: 'TEAM', value: 'reviewers' },
      { name: 'REGION', value: 'eu-west' },
    ],
  };
  const created = await reviewOf({ environments: [production] }, github);
  expect(keys(searchReview(created, 'eu-west'))).toEqual(['adds new environment', 'adds new variable']);

  await applyPlan(github, await createPlan(github, parseRepo('lunch/app'), { environments: [production] }));
  const same = await reviewOf({ environments: [production] }, github);
  expect(keys(searchReview(same, 'region eu-west'))).toEqual(['unchanged environment']);

  const variables = [
    { name: 'TEAM', value: 'design' },
    { name: 'REGION', value: 'eu-west' },
    { name: 'KEY', value: 'k1' },
  ];
  const reviewed = await reviewOf({ environments: [{ ...production, variables }] }, github);
  expect(keys(searchReview(reviewed, 'design'))).toEqual(['changes value']);
  expect(keys(searchReview(reviewed, 'team variable'))).toEqual(['changes value']);
  expect(keys(searchReview(reviewed, 'k1'))).toEqual(['adds new variable']);
  expect(keys(searchReview(reviewed, 'eu-west'))).toEqual(['unchanged rest of this environment']);
  expect(searchReview(reviewed, 'required reviewers')?.amounts).toEqual(nothingFound);
});

test("an environment's variables that GitHub refused to show are found in the note that says so", async () => {
  const github = new FakeGitHub();
  const environments = [{ name: 'production', variables: [{ name: 'TEAM', value: 'design' }] }];
  await applyPlan(github, await createPlan(github, parseRepo('lunch/app'), { environments }));
  github.fail('GET /repos/lunch/app/environments/production/variables', answered(403, 'Forbidden'));
  const reviewed = await reviewOf({ environments }, github);

  expect(searchReview(reviewed, 'team design')?.amounts).toEqual({ ...nothingFound, notes: 1 });
});

test('a ruleset that applies to tags instead is found by the name of that choice', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] });
  const reviewed = await reviewOf({ rulesets: [{ ...main, target: 'tag', rules: [{ type: 'deletion' }] }] }, github);

  expect(searchReview(reviewed, 'applies to')?.amounts).toMatchObject({ differences: 1, unchanged: 0 });
});

test('an entry named as a rule or a field is not taken for one', async () => {
  const reviewed = await reviewOf({ labels: [{ name: 'needs update' }, { name: 'reviewers' }] });

  expect(searchReview(reviewed, 'restrict updates')?.amounts).toEqual(nothingFound);
  expect(searchReview(reviewed, 'required reviewers')?.amounts).toEqual(nothingFound);
});

test('a status check named as a rule is not taken for the rule', async () => {
  const checks = (...contexts: readonly string[]) => ({
    type: 'required_status_checks',
    parameters: { required_status_checks: contexts.map((context) => ({ context })) },
  });
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main', { rules: [checks('build')] })] });
  const reviewed = await reviewOf({ rulesets: [{ name: 'Main', rules: [checks('build', 'update')] }] }, github);

  expect(searchReview(reviewed, 'update')?.amounts.differences).toBe(1);
  expect(searchReview(reviewed, 'restrict updates')?.amounts).toEqual(nothingFound);
});

test('an environment whose only branch policy is being added keeps no other to show', async () => {
  const github = new FakeGitHub();
  const environment = {
    name: 'production',
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  };
  await applyPlan(github, await createPlan(github, parseRepo('lunch/app'), { environments: [environment] }));
  const reviewed = await reviewOf({ environments: [{ ...environment, branch_policies: [{ name: 'main' }] }] }, github);

  expect(searchReview(reviewed, 'branch and tag patterns')?.amounts).toEqual({ ...nothingFound, differences: 1 });
});

test('an empty list that stays is found as unchanged while another field of its entry changes', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] });
  await applyPlan(
    github,
    await createPlan(github, parseRepo('lunch/app'), { environments: [{ name: 'production', wait_timer: 0 }] }),
  );
  const reviewed = await reviewOf(
    {
      rulesets: [{ name: 'Main', enforcement: 'disabled', bypass_actors: [] }],
      environments: [{ name: 'production', wait_timer: 5, reviewers: [] }],
    },
    github,
  );

  expect(searchReview(reviewed, 'bypass list')?.amounts).toEqual({ ...nothingFound, unchanged: 1 });
  expect(searchReview(reviewed, 'required reviewers')?.amounts).toEqual({ ...nothingFound, unchanged: 1 });
});

test('removing the last branch policy of an environment is not also said to change nothing', async () => {
  const github = new FakeGitHub();
  const environment = {
    name: 'production',
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  };
  await applyPlan(
    github,
    await createPlan(github, parseRepo('lunch/app'), {
      environments: [{ ...environment, branch_policies: [{ name: 'main' }] }],
    }),
  );
  const reviewed = await reviewOf({ environments: [{ ...environment, branch_policies: [] }] }, github);

  expect(searchReview(reviewed, 'branch and tag patterns')?.amounts).toEqual({ ...nothingFound, differences: 1 });
});

test('a label being renamed is found by the field that renames it', async () => {
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'defect', color: 'd73a4a', description: null, default: false }],
  });
  const reviewed = await reviewOf({ labels: [{ name: 'bug', renamed_from: ['defect'] }] }, github);

  expect(searchReview(reviewed, 'renamed from')?.amounts).toEqual({ ...nothingFound, differences: 1 });
});

test('added action patterns are found by their own name', async () => {
  const github = new FakeGitHub({ actions: { enabled: true, allowed_actions: 'selected' } });
  const reviewed = await reviewOf(
    { actions: { selected_actions: { additional_patterns_allowed: ['octo-org/build@*'] } } },
    github,
  );

  expect(keys(searchReview(reviewed, 'additional_patterns_allowed'))).toEqual([
    'adds actions.selected_actions.patterns_allowed',
  ]);
});

test('a left out setting is found by its other names', async () => {
  const reviewed = await reviewOf({ repository: { has_wiki: false } }, undefined, ['repository.has_projects']);

  expect(searchReview(reviewed, 'kanban')?.leftOut).toEqual(['repository.has_projects']);
});

test('what GitHub refused to show is found in the note that says so', async () => {
  const github = new FakeGitHub().fail('GET /repos/lunch/app/labels', answered(403, 'Forbidden'));
  const reviewed = await reviewOf({ labels: [{ name: 'bug', color: 'd73a4a' }] }, github);

  expect(searchReview(reviewed, 'bug')?.amounts).toEqual({ ...nothingFound, notes: 1 });
});

test('a refused group of settings is found by what the profile sets in it', async () => {
  const github = new FakeGitHub().fail(
    'GET /repos/lunch/app/code-scanning/default-setup',
    answered(403, 'Resource not accessible by integration'),
  );
  const reviewed = await reviewOf({ security: { code_scanning_default_setup: { state: 'configured' } } }, github);

  expect(searchReview(reviewed, 'codeql')?.amounts).toEqual({ ...nothingFound, notes: 1 });
});

test('a removed entry is known by its name alone, which the search admits', async () => {
  expect(searchReview(await review(), 'd876e3')).toMatchObject({ amounts: nothingFound, holdsUnsearchedEntries: true });
  expect(searchReview(await reviewOf({ repository: { has_wiki: false } }), 'wiki')?.holdsUnsearchedEntries).toBe(false);
});

test('the answer counts the differences that wait for access', () => {
  expect(searchAnswer('wiki', { ...nothingFound, differences: 2, needAccess: 1 }, ' in 2 repositories')).toBe(
    '2 differences match “wiki” in 2 repositories, 1 of them waiting for access.',
  );
});

test('a setting only a review note names is found in the notes', async () => {
  const reviewed = {
    ...(await review()),
    warnings: [{ text: 'Skipped “Code quality” in Security', about: undefined }],
  };

  expect(searchReview(reviewed, 'code quality')?.amounts).toEqual({ ...nothingFound, notes: 1 });
});

test('a setting left out of an apply is found as left out, not as unchanged', async () => {
  await writeFiles({ 'base.yaml': 'repository: { has_wiki: false, has_projects: false }\n' }, '/profiles');
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.start('lunch/app', { file: '/profiles/base.yaml', name: 'base' });
  await apply.review();
  await apply.leaveOut('repository.has_wiki', true);

  const state = apply.state.value;
  const found = state.kind === 'reviewed' ? searchReview(state, 'wiki') : undefined;

  expect(found?.leftOut).toEqual(['repository.has_wiki']);
  expect(found?.amounts).toEqual({ ...nothingFound, leftOut: 1 });
});

test('a batch search adds up what it finds, and counts the repositories with a difference', async () => {
  const changing = await review();
  const already = { ...changing, repository: 'lunch/api', sections: [], leftOut: ['repository.has_wiki'] };

  const found = searchBatch([changing, already], 'wiki');

  expect(found?.amounts).toEqual({ ...nothingFound, differences: 1, leftOut: 1 });
  expect(found?.repositoriesWithDifferences).toBe(1);
  expect([...(found?.leaveOutKeys ?? [])]).toEqual(['repository.has_wiki']);
});

test('a search finds the secrets a repository needs by name, set or missing, and never by what their rows say', async () => {
  const reviewed = await reviewOf(
    {
      secrets: [{ name: 'NPM_TOKEN' }, { name: 'DEPLOY_KEY' }],
      environments: [{ name: 'qa', secrets: [{ name: 'ASC_KEY' }] }],
    },
    new FakeGitHub({
      secrets: [{ name: 'DEPLOY_KEY', updated_at: '2026-10-04T12:00:00Z' }],
      environments: [liveEnvironment('qa')],
    }),
  );
  const found = (search: string): unknown =>
    searchReview(reviewed, search)
      ?.sections.filter(({ section }) => section === 'secrets')
      .flatMap(({ unchanged }) => unchanged.map((row) => [row.label, row.key, row.secret]));

  expect(found('npm_token')).toEqual([['NPM_TOKEN', 'secret', 'missing']]);
  expect(found('deploy key')).toEqual([['DEPLOY_KEY', 'secret', 'set']]);
  expect(found('asc_key')).toEqual([['ASC_KEY', 'secret in qa', 'missing']]);
  expect(found('secrets')).toHaveLength(3);
  expect(found('github')).toEqual([]);
});
