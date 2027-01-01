import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { expect, test } from 'vitest';

import { parseRepo } from '../../src/github/client.js';
import { applyPlan } from '../../src/plan/apply.js';
import { captureEverything } from '../../src/plan/capture.js';
import type { ProfileEdit } from '../../src/profiles/profile.js';
import { oneTimeEdits } from '../../src/staging/one-time-edits.js';
import { createStagedApply, planStagedApply } from '../../src/staging/staged.js';
import { FakeGitHub, liveEnvironment, liveRuleset } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory } = await temporaryFolder();
const updated_at = '2026-12-01T00:00:00Z';

function repositoryWithEverything(): FakeGitHub {
  return new FakeGitHub({
    rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Tags', { target: 'tag' })],
    variables: [
      { name: 'REGION', value: 'us' },
      { name: 'OLD', value: 'x' },
    ],
    secrets: [
      { name: 'NPM_TOKEN', updated_at },
      { name: 'SIGNING_KEY', updated_at },
    ],
    environments: [
      liveEnvironment('production', {
        wait_timer: 10,
        variables: [
          { name: 'URL', value: 'a' },
          { name: 'MODE', value: 'b' },
          { name: 'GONE', value: 'c' },
        ],
        secrets: [
          { name: 'KEY', updated_at },
          { name: 'CERT', updated_at },
        ],
      }),
      liveEnvironment('staging'),
    ],
    labels: [
      { id: 1, name: 'bug', color: 'd73a4a', description: null, default: true },
      { id: 2, name: 'docs', color: '0075ca', description: null, default: true },
    ],
  });
}

async function planned(
  github: FakeGitHub,
  edits: readonly ProfileEdit[],
  replaced: Parameters<typeof oneTimeEdits>[2],
) {
  const { profile } = await captureEverything(github, parseRepo('lunch/app'));
  const { settings, oneTime } = oneTimeEdits(profile, edits, replaced);
  const file = path.join(directory, `${randomUUID()}.yaml`);
  await createStagedApply(file, 'lunch/app', [], [], settings, oneTime);
  return { profile, settings, oneTime, plan: (await planStagedApply(github, file)).plan };
}

test('only what was edited is in the changes, and applying them leaves the rest as it was', async () => {
  const github = repositoryWithEverything();
  const before = structuredClone(github.state);
  const { profile } = await captureEverything(github, parseRepo('lunch/app'));
  const production = profile.environments?.[0];
  const main = profile.rulesets?.[0];

  const { settings, oneTime, plan } = await planned(
    github,
    [
      { path: ['repository', 'has_wiki'], value: false },
      { path: ['repository', 'has_issues'], value: true },
      { path: ['merge', 'allow_squash_merge'], value: undefined },
      { list: 'rulesets', name: 'Main', entry: { ...main, name: 'Primary', enforcement: 'evaluate' } },
      { list: 'rulesets', name: 'Tags', entry: undefined },
      { list: 'variables', name: 'REGION', entry: { name: 'AREA', value: 'us' } },
      { list: 'variables', name: 'OLD', entry: undefined },
      { list: 'secrets', name: 'NPM_TOKEN', entry: undefined },
      {
        list: 'environments',
        name: 'production',
        entry: {
          ...production,
          variables: [
            { name: 'ADDRESS', value: 'a', previous_name: 'URL' },
            { name: 'MODE', value: 'b' },
            { name: 'ADDED', value: 'd' },
          ],
          secrets: [{ name: 'CERT' }, { name: 'NEW' }],
        },
      },
      { list: 'environments', name: 'staging', entry: undefined },
      { list: 'labels', name: 'bug', entry: { name: 'defect', color: 'd73a4a', description: '' } },
      { list: 'labels', name: 'docs', entry: { name: 'docs', color: '0075ca', description: 'Words' } },
    ],
    [{ name: 'SIGNING_KEY' }, { name: 'CERT', environment: 'production' }],
  );

  expect(settings).toEqual({
    repository: { has_wiki: false },
    rulesets: [
      { name: 'Primary', enforcement: 'evaluate' },
      { name: 'Tags', absent: true },
    ],
    variables: [
      { name: 'AREA', value: 'us' },
      { name: 'OLD', absent: true },
    ],
    environments: [
      {
        name: 'production',
        variables: [
          { name: 'ADDRESS', value: 'a' },
          { name: 'ADDED', value: 'd' },
          { name: 'GONE', absent: true },
        ],
        secrets: [{ name: 'NEW' }, { name: 'CERT' }],
      },
      { name: 'staging', absent: true },
    ],
    labels: [
      { name: 'defect', renamed_from: ['bug'] },
      { name: 'docs', description: 'Words' },
    ],
    secrets: [{ name: 'SIGNING_KEY' }],
  });
  expect(oneTime).toEqual({
    renames: [
      { section: 'rulesets', from: 'Main', to: 'Primary' },
      { section: 'variables', from: 'REGION', to: 'AREA' },
      { section: 'variables', environment: 'production', from: 'URL', to: 'ADDRESS' },
    ],
    deleted_secrets: [{ name: 'NPM_TOKEN' }, { name: 'KEY', environment: 'production' }],
  });

  await applyPlan(github, plan);
  const { state } = github;
  expect(state.repository).toEqual({ ...before.repository, has_wiki: false });
  expect(state.rulesets).toEqual([{ ...before.rulesets[0], name: 'Primary', enforcement: 'evaluate' }]);
  expect(state.variables).toEqual([{ name: 'AREA', value: 'us' }]);
  expect(state.secrets.map(({ name }) => name)).toEqual(['SIGNING_KEY']);
  expect(state.environments).toMatchObject([
    {
      name: 'production',
      wait_timer: 10,
      variables: [
        { name: 'ADDRESS', value: 'a' },
        { name: 'MODE', value: 'b' },
        { name: 'ADDED', value: 'd' },
      ],
      secrets: [{ name: 'CERT', updated_at }],
    },
  ]);
  expect(state.labels.map(({ name, description }) => [name, description])).toEqual([
    ['defect', null],
    ['docs', 'Words'],
  ]);
});

test('an entry or a setting changed back to what is there is no change', async () => {
  const github = repositoryWithEverything();
  const { profile } = await captureEverything(github, parseRepo('lunch/app'));

  expect(
    oneTimeEdits(profile, [
      { path: ['repository', 'has_wiki'], value: true },
      { list: 'rulesets', name: 'Main', entry: profile.rulesets?.[0] },
      { list: 'environments', name: 'production', entry: profile.environments?.[0] },
      { list: 'variables', name: 'REGION', entry: { name: 'region', value: 'us' } },
      { list: 'secrets', name: 'NPM_TOKEN', entry: { name: 'NPM_TOKEN' } },
    ]),
  ).toEqual({ settings: {}, oneTime: {} });
});

test('a ruleset whose last target is taken out covers nothing, and no longer what it did', async () => {
  const conditions = { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } };
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main', { conditions }), liveRuleset(2, 'Other')] });
  const { profile } = await captureEverything(github, parseRepo('lunch/app'));
  const [main, other] = profile.rulesets ?? [];
  const { conditions: _conditions, ...withoutTargets } = { conditions: undefined, ...main };

  const { settings, plan } = await planned(
    github,
    [
      { list: 'rulesets', name: 'Main', entry: { ...withoutTargets, name: 'Main' } },
      { list: 'rulesets', name: 'Other', entry: { ...other, name: 'Other' } },
    ],
    [],
  );

  const none = { ref_name: { include: [], exclude: [] } };
  expect(settings).toEqual({ rulesets: [{ name: 'Main', conditions: none }] });
  await applyPlan(github, plan);
  expect(github.state.rulesets.find(({ name }) => name === 'Main')).toMatchObject({ conditions: none });
});

test('name patterns and the policy they apply under go together', async () => {
  const github = repositoryWithEverything();
  const policy = { protected_branches: false, custom_branch_policies: true };
  Object.assign(github.state.environments[0] ?? {}, {
    deployment_branch_policy: policy,
    branch_policies: [{ id: 1, name: 'main', type: 'branch' }],
  });
  const { profile } = await captureEverything(github, parseRepo('lunch/app'));
  const patterns = [{ name: 'release/*', type: 'branch' }];

  const { settings } = oneTimeEdits(profile, [
    {
      list: 'environments',
      name: 'production',
      entry: { ...profile.environments?.[0], branch_policies: patterns },
    },
  ]);

  expect(settings).toEqual({
    environments: [{ name: 'production', deployment_branch_policy: policy, branch_policies: patterns }],
  });
});

test.each([
  ['environments', 'production', "GitHub can't rename an environment"],
  ['secrets', 'NPM_TOKEN', "GitHub can't rename a secret"],
] as const)('a new name for one of the %s is refused', async (list, name, message) => {
  const { profile } = await captureEverything(repositoryWithEverything(), parseRepo('lunch/app'));

  expect(() => oneTimeEdits(profile, [{ list, name, entry: { name: 'OTHER' } }])).toThrow(message);
});

test.each<[string, readonly ProfileEdit[], string]>([
  [
    'a renamed variable gives to a new one',
    [
      { list: 'variables', name: 'REGION', entry: { name: 'AREA', value: 'us' } },
      { list: 'variables', name: 'REGION', entry: { name: 'REGION', value: 'us' } },
    ],
    'This apply renames variable "REGION", so nothing else can have that name until it is applied',
  ],
  [
    'a deleted ruleset gives to a renamed one',
    [
      { list: 'rulesets', name: 'Tags', entry: undefined },
      { list: 'rulesets', name: 'Main', entry: { name: 'Tags' } },
    ],
    'This apply deletes ruleset "Tags"',
  ],
  [
    'a renamed variable of an environment gives to a new one',
    [
      {
        list: 'environments',
        name: 'production',
        entry: {
          name: 'production',
          variables: [
            { name: 'ADDRESS', value: 'a', previous_name: 'URL' },
            { name: 'URL', value: 'a' },
          ],
        },
      },
    ],
    'This apply renames variable "URL"',
  ],
  [
    'a label there is keeps',
    [{ list: 'labels', name: 'bug', entry: { name: 'docs', color: 'ffffff' } }],
    'Another label is already named "docs"',
  ],
])('a name that %s is refused', async (_which, edits, message) => {
  const { profile } = await captureEverything(repositoryWithEverything(), parseRepo('lunch/app'));

  expect(() => oneTimeEdits(profile, edits)).toThrow(message);
});

test('a secret to set that is also new is set once, and one that is also deleted is only deleted', async () => {
  const { profile } = await captureEverything(repositoryWithEverything(), parseRepo('lunch/app'));

  expect(
    oneTimeEdits(
      profile,
      [
        { list: 'secrets', name: 'NEW', entry: { name: 'NEW' } },
        { list: 'secrets', name: 'NPM_TOKEN', entry: undefined },
        {
          list: 'environments',
          name: 'production',
          entry: { ...profile.environments?.[0], secrets: [{ name: 'CERT' }, { name: 'ADDED' }] },
        },
      ],
      [
        { name: 'new' },
        { name: 'NPM_TOKEN' },
        { name: 'ADDED', environment: 'production' },
        { name: 'KEY', environment: 'production' },
      ],
    ),
  ).toEqual({
    settings: {
      secrets: [{ name: 'NEW' }],
      environments: [{ name: 'production', secrets: [{ name: 'ADDED' }] }],
    },
    oneTime: { deleted_secrets: [{ name: 'NPM_TOKEN' }, { name: 'KEY', environment: 'production' }] },
  });
});
