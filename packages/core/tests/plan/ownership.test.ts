import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { stringify } from 'yaml';

import { type GitHub, parseRepo } from '../../src/github/client.js';
import { applyPlan, StalePlanError } from '../../src/plan/apply.js';
import { describeWarning } from '../../src/plan/format.js';
import { createPlan } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import { createStagedApply, editStagedApply, planStagedApply, resolveStagedApply } from '../../src/staging/staged.js';
import { answered, FakeGitHub, liveEnvironment, liveRuleset } from '../support/fake-github.js';
import { holdRequests } from '../support/hold-requests.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const repo = parseRepo('lunch/app');

test('prunes once after merging the entire combination and never prunes an excluded entry', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const first = await write('base.yaml', 'rulesets: [{name: Main}]\n');
  const second = await write('service.yaml', 'rulesets: [{name: Release}]\n');
  const staged = path.join(directory, 'apply.yaml');
  const github = new FakeGitHub({
    rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Release'), liveRuleset(3, 'Legacy')],
  });
  await createStagedApply(staged, 'lunch/app', [first, second], ['rulesets']);
  const reviewed = await planStagedApply(github, staged);
  expect(reviewed.plan.changes.map((change) => [change.action, change.target])).toEqual([['delete', 'Legacy']]);
  await editStagedApply(staged, [
    { exclude: 'rulesets/Legacy', excluded: true },
    { exclude: 'rulesets/Main', excluded: true },
  ]);
  expect((await planStagedApply(github, staged)).plan.changes).toEqual([]);
  expect((await resolveStagedApply(staged)).authoritative).toEqual(['rulesets']);
  expect(github.writes).toEqual([]);
  await writeFile(second, 'rulesets: [{ name: Release }, { name: Release }]\n');
  await expect(planStagedApply(github, staged)).rejects.toThrow();
  expect(github.writes).toEqual([]);
});

test('an explicitly owned empty section prunes all pages and stale plans cannot delete newly added entries', async () => {
  const github = new FakeGitHub({
    rulesets: Array.from({ length: 101 }, (_, index) => liveRuleset(index + 1, `Rule ${index}`)),
  });
  expect((await createPlan(github, repo, {})).changes).toEqual([]);
  const reviewed = parsePlan(
    JSON.parse(JSON.stringify(await createPlan(github, repo, {}, [], { authoritative: ['rulesets'] }))),
  );
  expect(reviewed.changes).toHaveLength(101);
  github.state.rulesets.push(liveRuleset(102, 'New'));
  await expect(applyPlan(github, reviewed)).rejects.toBeInstanceOf(StalePlanError);
  expect(github.writes).toEqual([]);
  const fresh = await createPlan(github, repo, {}, [], { authoritative: ['rulesets'] });
  await applyPlan(github, fresh);
  expect(github.state.rulesets).toEqual([]);
});

test('matches environment and label names without case and preserves retained fields and label rename sources', async () => {
  const github = new FakeGitHub({
    environments: [
      liveEnvironment('Production', {
        wait_timer: 30,
        prevent_self_review: true,
        reviewers: [{ type: 'User', id: 7 }],
      }),
      liveEnvironment('Old'),
    ],
    labels: [{ id: 1, name: 'bug', color: 'ffffff', description: 'Keep this', default: false }],
    autolinks: [{ id: 1, key_prefix: 'OLD-', url_template: 'https://example.com/<num>', is_alphanumeric: true }],
  });
  const plan = await createPlan(
    github,
    repo,
    { environments: [{ name: 'production' }], labels: [{ name: 'Defect', renamed_from: ['BUG'] }] },
    [],
    { authoritative: ['environments', 'labels', 'autolinks'] },
  );
  expect(plan.changes.map((change) => [change.action, change.target])).toEqual([
    ['delete', 'OLD-'],
    ['delete', 'Old'],
    ['update', 'Defect'],
  ]);
  expect(plan.warnings.some((warning) => warning.message.includes('secrets and variables'))).toBe(true);
  await applyPlan(github, plan);
  expect(github.state.environments[0]).toMatchObject({ wait_timer: 30, reviewers: [{ type: 'User', id: 7 }] });
  expect(github.state.labels[0]).toMatchObject({ name: 'Defect', description: 'Keep this' });
});

test('refused and truncated reads block ownership instead of implying empty state', async () => {
  const github = new FakeGitHub().fail('GET /repos/lunch/app/environments', answered(403, 'Forbidden'));
  await expect(createPlan(github, repo, {}, [], { authoritative: ['environments'] })).rejects.toThrow(
    'Cannot fully own environments',
  );
  const incomplete: GitHub = { request: () => Promise.resolve({ total_count: 2, environments: [] }) };
  await expect(createPlan(incomplete, repo, {}, [], { authoritative: ['environments'] })).rejects.toThrow(
    'GitHub listed only 0 of 2 entries',
  );
  expect(github.writes).toEqual([]);
});

test('ambiguous live targets cannot be pruned by name', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Same'), liveRuleset(2, 'Same')] });
  await expect(createPlan(github, repo, {}, [], { authoritative: ['rulesets'] })).rejects.toThrow('duplicate names');
  expect(github.writes).toEqual([]);
});

test('excluding either identity of a label rename cannot turn it into a deletion', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const profile = await write('profile.yaml', 'labels: [{name: Defect, renamed_from: [BUG]}]\n');
  for (const name of ['Defect', 'bug']) {
    const file = path.join(directory, `${name}.yaml`);
    const github = new FakeGitHub({
      labels: [{ id: 1, name: 'bug', color: 'ffffff', description: null, default: false }],
    });
    await createStagedApply(file, 'lunch/app', [profile], ['labels']);
    expect((await planStagedApply(github, file)).plan.changes.map((change) => change.action)).toEqual(['update']);
    const excluded = await editStagedApply(file, [{ exclude: `labels/${name}`, excluded: true }]);
    expect(excluded.warnings).toEqual([]);
    const { plan } = await planStagedApply(github, file);
    expect(plan.changes).toEqual([]);
    expect(plan.warnings).toEqual([]);
    expect(github.writes).toEqual([]);
  }
});

test('excluding an entry that only ownership would delete is not said to leave nothing out', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const profile = await write('profile.yaml', 'rulesets: [{ name: Main }]\n');
  const file = path.join(directory, 'apply.yaml');
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Legacy')], ownerType: 'User' });
  await createStagedApply(file, 'lunch/app', [profile], ['rulesets', 'labels']);

  const excluded = await editStagedApply(file, [
    { exclude: 'rulesets/Legacy', excluded: true },
    { exclude: 'labels', excluded: true },
  ]);

  expect(excluded.warnings).toEqual([]);
  const { plan } = await planStagedApply(github, file);
  expect(plan.changes).toEqual([]);
  expect(plan.warnings).toEqual([]);

  const disowned = await editStagedApply(file, [{ authoritative: [] }]);
  expect(disowned.warnings).toEqual([
    'Excluding rulesets/Legacy leaves nothing out, since the profile sets nothing it names',
    'Excluding labels leaves nothing out, since the profile sets nothing it names',
  ]);
});

test('drafts do not silently shield unexpected live entries from explicit ownership', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Draft')] });
  const plan = await createPlan(github, repo, {}, [{ section: 'rulesets', target: 'Draft' }], {
    authoritative: ['rulesets'],
  });
  expect(plan.changes.map((change) => [change.action, change.target])).toEqual([['delete', 'Draft']]);
  expect(
    plan.warnings.some((warning) =>
      warning.message.includes('so full ownership deletes the Draft already on the repository'),
    ),
  ).toBe(true);
});

test('says that a deleted entry is only a draft, however the draft spells its name', async () => {
  const github = new FakeGitHub({
    environments: [liveEnvironment('Production')],
    labels: [{ id: 1, name: 'bug', color: 'ffffff', description: null, default: false }],
  });
  const plan = await createPlan(
    github,
    repo,
    {},
    [
      { section: 'environments', target: 'production' },
      { section: 'labels', target: 'Bug' },
    ],
    { authoritative: ['environments', 'labels'] },
  );
  expect(
    plan.warnings.flatMap(({ key, message }) => (message.includes('is only a draft in the profile') ? [key] : [])),
  ).toEqual(['Production', 'bug']);
});

test('deleting a branch pattern of an environment that is a draft too does not say the environment is deleted', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const patterns = { protected_branches: false, custom_branch_policies: true };
  const base = await write(
    'base.yaml',
    stringify({
      environments: [{ name: 'prod', deployment_branch_policy: patterns, branch_policies: [{ name: 'main' }] }],
    }),
  );
  const top = await write('top.yaml', 'environments: [{ name: prod, draft: true, wait_timer: 5 }]\n');
  const file = path.join(directory, 'apply.yaml');
  await createStagedApply(file, 'lunch/app', [base, top], ['environments']);
  const github = new FakeGitHub({
    environments: [
      liveEnvironment('prod', {
        deployment_branch_policy: patterns,
        branch_policies: [
          { id: 1, name: 'main', type: 'branch' },
          { id: 2, name: 'old', type: 'branch' },
        ],
      }),
    ],
  });

  const { plan } = await planStagedApply(github, file);

  expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual(['delete prod: branch old']);
  expect(plan.warnings).toEqual([]);
});

test('apply re-resolves staged ownership and exclusions, including choices with the same writes', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const profile = await write('profile.yaml', 'repository: {has_wiki: false}\n');
  for (const kind of ['disable', 'exclude', 'enable'] as const) {
    const github = new FakeGitHub({
      labels: kind === 'enable' ? [] : [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
    });
    const file = path.join(directory, `${kind}.yaml`);
    await createStagedApply(file, 'lunch/app', [profile], kind === 'enable' ? [] : ['labels']);
    const reviewed = parsePlan(JSON.parse(JSON.stringify((await planStagedApply(github, file)).plan)));
    await editStagedApply(
      file,
      kind === 'exclude'
        ? [{ exclude: 'labels/legacy', excluded: true }]
        : [{ authoritative: kind === 'enable' ? ['labels'] : [] }],
    );
    await expect(applyPlan(github, reviewed)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  }
});

test('fresh source revalidation preserves expanded rename exclusions', async () => {
  const { directory, write } = await temporaryFolder(onTestFinished);
  const file = path.join(directory, 'apply.yaml');
  const profile = await write(
    'profile.yaml',
    'repository: {has_wiki: false}\nlabels: [{name: Defect, renamed_from: [BUG]}]\n',
  );
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'bug', color: 'ffffff', description: null, default: false }],
  });
  await createStagedApply(file, 'lunch/app', [profile], ['labels']);
  await editStagedApply(file, [{ exclude: 'labels/Defect', excluded: true }]);
  const reviewed = parsePlan(JSON.parse(JSON.stringify((await planStagedApply(github, file)).plan)));
  await applyPlan(github, reviewed);
  expect(github.writes.map((write) => write.method)).toEqual(['PATCH']);
  expect(github.state.labels[0]?.name).toBe('bug');
});

test.each([
  ['staged', 'edit'],
  ['staged', 'delete'],
  ['profile', 'edit'],
] as const)(
  'a %s source %s during authoritative revalidation cannot authorize a stale deletion',
  async (kind, change) => {
    const { directory, write } = await temporaryFolder(onTestFinished);
    const source = await write('base.yaml', 'rulesets: []\n');
    const staged = path.join(directory, 'apply.yaml');
    await createStagedApply(staged, 'lunch/app', [source], ['rulesets']);
    const fake = new FakeGitHub({ rulesets: [liveRuleset(1, 'Legacy')] });
    const planned = (await planStagedApply(fake, staged)).plan;
    const reviewed =
      kind === 'staged'
        ? planned
        : {
            ...planned,
            source: { profile: source },
          };
    const github = holdRequests(fake, (method) => method === 'GET');
    const applying = applyPlan(github, reviewed);
    await github.entered;
    if (change === 'edit') {
      await writeFile(source, 'rulesets: [{ name: Legacy }]\n');
    } else {
      await rm(source);
    }
    github.release();
    await expect(applying).rejects.toThrow();
    expect(fake.writes).toEqual([]);
    expect(fake.state.rulesets.map((item) => item.name)).toEqual(['Legacy']);
  },
);

test('owning rulesets notes inherited organization rulesets only for an organization repository', async () => {
  const inherited = (github: FakeGitHub, ownerType?: 'user' | 'organization') =>
    createPlan(github, repo, ownerType === undefined ? {} : { owner_type: ownerType }, [], {
      authoritative: ['rulesets'],
    }).then((plan) => plan.warnings.filter((warning) => warning.message.includes('organization rulesets')));
  expect(await inherited(new FakeGitHub({ ownerType: 'Organization' }))).toHaveLength(1);
  expect(await inherited(new FakeGitHub({ ownerType: 'Organization' }), 'organization')).toHaveLength(1);
  expect(await inherited(new FakeGitHub({ ownerType: 'User' }))).toEqual([]);
  expect(await inherited(new FakeGitHub({ ownerType: 'User' }), 'user')).toEqual([]);
});

test('skips, with a warning, an unlisted label or environment whose name is a folder in a path', async () => {
  const customBranches = { protected_branches: false, custom_branch_policies: true };
  const github = new FakeGitHub({
    environments: [liveEnvironment('..', { deployment_branch_policy: customBranches }), liveEnvironment('old')],
    labels: ['.', '..', '...'].map((name, id) => ({ id, name, color: 'ededed', description: null, default: false })),
  });
  const plan = await createPlan(github, repo, {}, [], { authoritative: ['environments', 'labels'] });

  expect(plan.changes.map(({ target, request }) => [target, request.path])).toEqual([
    ['old', '/repos/lunch/app/environments/old'],
    ['...', '/repos/lunch/app/labels/...'],
  ]);
  expect(plan.warnings.filter(({ cause }) => cause !== undefined).map(describeWarning)).toEqual([
    `Skipped environment "..": GitHub's API has no address for this name, so delete it on GitHub`,
    `Skipped label ".": GitHub's API has no address for this name, so delete it on GitHub`,
    `Skipped label "..": GitHub's API has no address for this name, so delete it on GitHub`,
  ]);
  expect(github.calls.filter(({ path: called }) => /\/\.\.?(?:\/|$)/u.test(called))).toEqual([]);
});
