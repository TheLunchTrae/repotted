import { expect, test } from 'vitest';

import { entryOverNewer, listedSettingOverNewer } from '../../src/app/profile-editor/change-over-newer.js';
import type { Entry } from '../../src/app/profile-editor/entry-forms.js';

const before: Entry = {
  name: 'Main',
  enforcement: 'active',
  bypass_actors: [
    { actor_type: 'Team', actor_id: 1, bypass_mode: 'always' },
    { actor_type: 'Team', actor_id: 2, bypass_mode: 'always' },
  ],
  conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
  rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 1 } }],
};

test.each<[string, Entry, Entry, Entry]>([
  [
    'different keys',
    { ...before, enforcement: 'disabled' },
    { ...before, name: 'main' },
    { ...before, enforcement: 'disabled', name: 'main' },
  ],
  [
    'different items of a list, added and removed',
    { ...before, bypass_actors: [{ actor_type: 'Team', actor_id: 2, bypass_mode: 'pull_request' }] },
    {
      ...before,
      bypass_actors: [
        { actor_type: 'Team', actor_id: 1, bypass_mode: 'always' },
        { actor_type: 'Team', actor_id: 2, bypass_mode: 'always' },
        { actor_type: 'Team', actor_id: 3, bypass_mode: 'always' },
      ],
    },
    {
      ...before,
      bypass_actors: [
        { actor_type: 'Team', actor_id: 2, bypass_mode: 'pull_request' },
        { actor_type: 'Team', actor_id: 3, bypass_mode: 'always' },
      ],
    },
  ],
  [
    'different parameters of one rule',
    {
      ...before,
      rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 2 } }],
    },
    {
      ...before,
      rules: [
        { type: 'pull_request', parameters: { required_approving_review_count: 1, allowed_merge_methods: ['squash'] } },
      ],
    },
    {
      ...before,
      rules: [
        { type: 'pull_request', parameters: { required_approving_review_count: 2, allowed_merge_methods: ['squash'] } },
      ],
    },
  ],
  [
    'different targets',
    { ...before, conditions: { ref_name: { include: ['refs/heads/main', 'refs/heads/v1'], exclude: [] } } },
    { ...before, conditions: { ref_name: { include: [], exclude: ['refs/heads/old'] } } },
    { ...before, conditions: { ref_name: { include: ['refs/heads/v1'], exclude: ['refs/heads/old'] } } },
  ],
])('changes of %s are both kept', (_of, changed, now, expected) => {
  expect(entryOverNewer(before, changed, now)).toEqual({ entry: expected, conflicts: false });
});

test.each<[string, Entry, Entry, Entry]>([
  [
    'one key',
    { ...before, enforcement: 'disabled' },
    { ...before, enforcement: 'evaluate' },
    { ...before, enforcement: 'disabled' },
  ],
  [
    'an item that one of them removes',
    { ...before, rules: [{ type: 'deletion' }] },
    {
      ...before,
      rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 3 } }],
    },
    { ...before, rules: [{ type: 'deletion' }] },
  ],
  [
    'an item that the other removes',
    {
      ...before,
      rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 3 } }],
    },
    { ...before, rules: [{ type: 'deletion' }] },
    {
      ...before,
      rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 3 } }],
    },
  ],
])('two changes of %s conflict, and the change has it', (_of, changed, now, expected) => {
  expect(entryOverNewer(before, changed, now)).toEqual({ entry: expected, conflicts: true });
});

test('removing a status check conflicts with a change to where it comes from', () => {
  const checks = (...items: readonly Entry[]): Entry => ({
    name: 'Main',
    rules: [{ type: 'required_status_checks', parameters: { required_status_checks: items } }],
  });

  expect(
    entryOverNewer(
      checks({ context: 'ci' }, { context: 'lint' }),
      checks({ context: 'lint' }),
      checks({ context: 'ci', integration_id: 15368 }, { context: 'lint' }),
    ),
  ).toEqual({ entry: checks({ context: 'lint' }), conflicts: true });
});

test('name patterns take the policy they were made for with them', () => {
  const chosen = { protected_branches: false, custom_branch_policies: true };
  const environment: Entry = {
    name: 'production',
    deployment_branch_policy: chosen,
    branch_policies: [{ name: 'main', type: 'branch' }],
  };
  const patterns = [
    { name: 'main', type: 'branch' },
    { name: 'v*', type: 'branch' },
  ];

  expect(
    entryOverNewer(
      environment,
      { ...environment, branch_policies: patterns },
      { name: 'production', deployment_branch_policy: null },
    ),
  ).toEqual({
    entry: { name: 'production', deployment_branch_policy: chosen, branch_policies: patterns },
    conflicts: true,
  });
});

test('a policy that takes no name patterns goes without those added meanwhile', () => {
  const anyBranch: Entry = { name: 'production', deployment_branch_policy: null };
  const protectedBranches: Entry = {
    ...anyBranch,
    deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
  };

  expect(
    entryOverNewer(anyBranch, protectedBranches, {
      ...anyBranch,
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      branch_policies: [{ name: 'main', type: 'branch' }],
    }),
  ).toEqual({ entry: protectedBranches, conflicts: true });
});

const production: Entry = {
  name: 'production',
  variables: [
    { name: 'URL', value: 'a' },
    { name: 'LOG', value: 'info' },
  ],
};

test('a renamed variable keeps a value that changed since, and its rename is done once GitHub has the name', () => {
  const changed: Entry = {
    name: 'production',
    variables: [
      { name: 'ADDRESS', value: 'a', previous_name: 'URL' },
      { name: 'LOG', value: 'info' },
    ],
  };

  expect(entryOverNewer(production, changed, { name: 'production', variables: [{ name: 'URL', value: 'b' }] })).toEqual(
    {
      entry: { name: 'production', variables: [{ name: 'ADDRESS', value: 'b', previous_name: 'URL' }] },
      conflicts: false,
    },
  );
  expect(
    entryOverNewer(production, changed, {
      name: 'production',
      variables: [
        { name: 'LOG', value: 'info' },
        { name: 'ADDRESS', value: 'a' },
      ],
    }),
  ).toEqual({
    entry: {
      name: 'production',
      variables: [
        { name: 'LOG', value: 'info' },
        { name: 'ADDRESS', value: 'a' },
      ],
    },
    conflicts: false,
  });
});

test('a list that was empty takes what was added to it, and one that is emptied is left out', () => {
  const emptied: Entry = { name: 'production' };

  expect(entryOverNewer(emptied, { ...emptied, wait_timer: 5 }, production)).toEqual({
    entry: { ...production, wait_timer: 5 },
    conflicts: false,
  });
  expect(entryOverNewer(production, emptied, { ...production, wait_timer: 5 })).toEqual({
    entry: { ...emptied, wait_timer: 5 },
    conflicts: false,
  });
});

test('a value that is null is one like any other', () => {
  const anyBranch: Entry = { name: 'production', deployment_branch_policy: null, wait_timer: 0 };
  const protectedBranches: Entry = { ...anyBranch, deployment_branch_policy: { protected_branches: true } };

  expect(entryOverNewer(protectedBranches, anyBranch, { ...protectedBranches, wait_timer: 5 })).toEqual({
    entry: { ...anyBranch, wait_timer: 5 },
    conflicts: false,
  });
});

test('a list setting keeps what each side added and leaves out what either removed', () => {
  expect(listedSettingOverNewer(['a', 'b', 'c'], ['b', 'c', 'mine'], ['a', 'b', 'theirs'])).toEqual([
    'b',
    'theirs',
    'mine',
  ]);
});
