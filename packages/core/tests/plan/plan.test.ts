import path from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';

import { type GitHub, parseRepo, pathSegment, repoPath, responseError } from '../../src/github/client.js';
import { ApplyError, applyPlan, resumeApply, StalePlanError } from '../../src/plan/apply.js';
import { captureProfile } from '../../src/plan/capture.js';
import type { Warning } from '../../src/plan/change.js';
import { describeFailure, describeSkipped, describeWarning, formatPlan } from '../../src/plan/format.js';
import { matches } from '../../src/plan/match.js';
import { createPlan, type Plan, skippedDrafts } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import { EnvironmentSettingsError } from '../../src/plan/sections/environments.js';
import { MergeSettingsError } from '../../src/plan/sections/repository.js';
import { resolveProfile, resolveProfilesTogether } from '../../src/profiles/profile.js';
import type { PagesEntry, Profile } from '../../src/profiles/schema.js';
import { answered, FakeGitHub, liveEnvironment, liveRuleset } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const examples = path.join(import.meta.dirname, '../../../../examples');
const loadProfile = async (file: string): Promise<Profile> => (await resolveProfile(file)).profile;
const loadTraesProfile = async (): Promise<Profile> =>
  (await resolveProfilesTogether([path.join(examples, 'base.yaml'), path.join(examples, 'repotted.yaml')])).profile;

const repo = parseRepo('lunch/app');
const mainBranch = { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } };

const bypassActorsNotReported: Warning = {
  section: 'rulesets',
  key: 'Main',
  field: 'bypass_actors',
  cause: 'refused',
  remedy: { kind: 'admin_role' },
  message: 'GitHub reports who can bypass "Main" only to those who can change it',
};

function rateLimited(): Error {
  return responseError(403, { message: 'API rate limit exceeded for user ID 7.' }, { 'x-ratelimit-remaining': '0' });
}

describe('matches', () => {
  test('pairs array items even when a greedy pass would pair them wrongly', () => {
    expect(matches([{ type: 'a' }, { type: 'a', strict: true }], [{ type: 'a', strict: true }, { type: 'a' }])).toBe(
      true,
    );
  });

  test('ignores live keys the profile does not set but not missing items', () => {
    expect(matches({ rules: [{ type: 'a' }] }, { rules: [{ type: 'a', extra: 1 }], id: 3 })).toBe(true);
    expect(matches({ rules: [{ type: 'a' }] }, { rules: [{ type: 'a' }, { type: 'b' }] })).toBe(false);
  });
});

describe('parseRepo', () => {
  test('refuses a name that a path would read as a folder', () => {
    expect(() => pathSegment('.')).toThrow('has no address for the name "."');
    expect(() => pathSegment('..')).toThrow('has no address for the name ".."');
    expect(pathSegment('...')).toBe('...');
    expect(pathSegment('a/../b')).toBe('a%2F..%2Fb');
  });

  test('rejects names that would leave the repository path', () => {
    expect(() => parseRepo('../user')).toThrow();
    expect(() => parseRepo('octo/..')).toThrow();
    expect(repoPath(parseRepo('octo.org/app.js'))).toBe('/repos/octo.org/app.js');
  });
});

describe('plan and apply', () => {
  test('leaves drafts out, lists them as skipped, and applies only what applies', async () => {
    const { write } = await temporaryFolder(onTestFinished);
    const file = await write(
      'drafts.yaml',
      `
repository: { delete_branch_on_merge: true }
autolinks: [{ key_prefix: TICKET-, draft: true }]
rulesets: [{ name: Later, draft: true, rules: [{ type: deletion }] }]
environments: [{ name: npm, draft: true, wait_timer: -1 }]
drafts:
  repository: { has_wiki: false }
  actions: { default_workflow_permissions: read }
  security: { vulnerability_alerts: true }
  pages: { build_type: workflow }
`,
    );
    const resolved = await resolveProfile(file);
    const github = new FakeGitHub();

    const plan = await createPlan(github, repo, resolved.profile, skippedDrafts(resolved.drafts));

    expect(plan.changes.map((change) => change.target)).toEqual(['repository settings']);
    expect(plan.skipped).toEqual([
      { section: 'repository', target: 'has_wiki' },
      { section: 'security', target: 'vulnerability_alerts' },
      { section: 'actions', target: 'default_workflow_permissions' },
      { section: 'pages', target: 'build_type' },
      { section: 'autolinks', target: 'TICKET-' },
      { section: 'rulesets', target: 'Later' },
      { section: 'environments', target: 'npm' },
    ]);
    expect(formatPlan(plan)).toContain(
      '  · skip draft repository.has_wiki\n  · skip draft security.vulnerability_alerts\n  · skip draft actions.default_workflow_permissions\n  · skip draft pages.build_type\n  · skip draft autolink TICKET-\n  · skip draft ruleset "Later"\n',
    );
    expect(parsePlan(JSON.parse(JSON.stringify(plan))).skipped).toEqual(plan.skipped);
    expect(describeSkipped({ section: 'pages', target: 'absent' })).toBe('pages.absent (turns the Pages site off)');
    expect(describeSkipped({ section: 'rulesets', target: 'Legacy', unset: true })).toBe(
      'ruleset "Legacy" (stops managing it)',
    );
    expect(
      skippedDrafts({ unset: ['rulesets/Legacy', 'repository.has_wiki', 'actions.selected_actions.verified_allowed'] }),
    ).toEqual([
      { section: 'repository', target: 'has_wiki', unset: true },
      { section: 'actions', target: 'selected_actions.verified_allowed', unset: true },
      { section: 'rulesets', target: 'Legacy', unset: true },
    ]);
    await applyPlan(github, plan);
    expect(github.writes).toEqual([
      { method: 'PATCH', path: '/repos/lunch/app', body: { delete_branch_on_merge: true } },
    ]);
  });

  test("brings a fresh repository to Trae's profile, after which the plan is empty", async () => {
    const github = new FakeGitHub();
    const desired = await loadTraesProfile();

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual([
      'update repository settings',
      'update merge methods',
      'update workflow permissions',
      'create Main: Block Creation and Deletion',
      'create Main: Block Force Pushes',
      'create Main: Require PR',
      'create Main: Require Approval',
      'create Main: Require Code Owner Review',
      'create Main: Require Status Checks',
      'create release-cli',
      'create release-cli: branch main',
    ]);

    await applyPlan(github, plan);
    // GitHub fills in default rule parameters; they must not read as drift.
    expect((await createPlan(github, repo, desired)).changes).toEqual([]);
  });

  test('writes only the settings the profile names and leaves other rulesets alone', async () => {
    const github = new FakeGitHub({
      rulesets: [{ id: 7, name: 'Tags: Protect', target: 'tag', enforcement: 'active', bypass_actors: [], rules: [] }],
    });
    const plan = await createPlan(github, repo, { repository: { delete_branch_on_merge: true }, rulesets: [] });
    await applyPlan(github, plan);

    expect(github.writes).toEqual([
      { method: 'PATCH', path: '/repos/lunch/app', body: { delete_branch_on_merge: true } },
    ]);
    expect(github.state.rulesets.map((item) => item.name)).toEqual(['Tags: Protect']);
  });

  describe('reading a repository with entries the profile does not name', () => {
    const customPolicy = { protected_branches: false, custom_branch_policies: true };
    const repositoryWithTwoOfEach = (): FakeGitHub =>
      new FakeGitHub({
        rulesets: ['Named', 'Other'].map((name, index) => ({
          id: index + 1,
          name,
          target: 'branch',
          enforcement: 'active',
          bypass_actors: [],
          rules: [],
        })),
        environments: ['npm', 'other'].map((name) => ({
          name,
          wait_timer: 0,
          prevent_self_review: false,
          reviewers: [],
          deployment_branch_policy: customPolicy,
          branch_policies: [{ id: 1, name: 'main', type: 'branch' }],
        })),
      });
    const desired: Profile = {
      rulesets: [{ name: 'Named', enforcement: 'disabled' }],
      environments: [{ name: 'NPM', wait_timer: 5 }],
    };
    const detailsRead = (github: FakeGitHub): string[] =>
      github.calls
        .map((call) => call.path.replace('/repos/lunch/app/', ''))
        .filter((path) => /^rulesets\/|deployment-branch-policies/u.test(path))
        .map((path) => path.replace(/\?.*$/u, ''))
        .toSorted();
    const changesIn = (plan: Plan): string[] => plan.changes.map((change) => `${change.action} ${change.target}`);

    test('leaves their details unread', async () => {
      const github = repositoryWithTwoOfEach();

      expect(changesIn(await createPlan(github, repo, desired))).toEqual(['update Named', 'update npm']);
      expect(detailsRead(github)).toEqual(['environments/npm/deployment-branch-policies', 'rulesets/1']);
    });

    test('reads every one when full ownership deletes them', async () => {
      const github = repositoryWithTwoOfEach();
      const plan = await createPlan(github, repo, desired, [], { authoritative: ['rulesets', 'environments'] });

      expect(changesIn(plan)).toEqual(['update Named', 'delete Other', 'update npm', 'delete other']);
      expect(detailsRead(github)).toEqual([
        'environments/npm/deployment-branch-policies',
        'environments/other/deployment-branch-policies',
        'rulesets/1',
        'rulesets/2',
      ]);
    });

    test('reads a ruleset that GitHub lists without a name', async () => {
      const github = repositoryWithTwoOfEach();
      const withoutNames: GitHub = {
        request: async (method, path, body) =>
          method === 'GET' && /\/rulesets(?:\?|$)/u.test(path)
            ? github.state.rulesets.map(({ id }) => ({ id }))
            : github.request(method, path, body),
      };

      expect(changesIn(await createPlan(withoutNames, repo, { rulesets: desired.rulesets ?? [] }))).toEqual([
        'update Named',
      ]);
      expect(detailsRead(github)).toEqual(['rulesets/1', 'rulesets/2']);
    });
  });

  test('creates a replacement ruleset before deleting the ones it replaces', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(1, 'Main: Block Creation', { conditions: mainBranch, rules: [{ type: 'creation' }] }),
        liveRuleset(2, 'Main: Block Deletion', { conditions: mainBranch }),
      ],
    });
    const desired: Profile = {
      rulesets: [
        { name: 'Main: Block Deletion', absent: true },
        { name: 'Main: Block Creation', absent: true },
        {
          name: 'Main: Block Creation and Deletion',
          target: 'branch',
          enforcement: 'active',
          bypass_actors: [],
          conditions: mainBranch,
          rules: [{ type: 'creation' }, { type: 'deletion' }],
        },
      ],
    };

    await applyPlan(github, await createPlan(github, repo, desired));

    expect(github.writes.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /repos/lunch/app/rulesets',
      'DELETE /repos/lunch/app/rulesets/2',
      'DELETE /repos/lunch/app/rulesets/1',
    ]);
  });

  test('shows no change for a bypass actor ID that GitHub ignores', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(9, 'Main: Owners Bypass', {
          bypass_actors: [
            { actor_id: 1, actor_type: 'OrganizationAdmin', bypass_mode: 'always' },
            { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' },
          ],
          conditions: mainBranch,
        }),
      ],
    });
    const desired: Profile = {
      rulesets: [
        {
          name: 'Main: Owners Bypass',
          bypass_actors: [
            { actor_id: 7, actor_type: 'OrganizationAdmin', bypass_mode: 'always' },
            { actor_id: 0, actor_type: 'DeployKey', bypass_mode: 'always' },
          ],
        },
      ],
    };

    expect((await createPlan(github, repo, desired)).changes).toEqual([]);
  });

  test('still shows a bypass mode change for an actor whose ID GitHub ignores', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(9, 'Main: Owners Bypass', {
          bypass_actors: [{ actor_id: 1, actor_type: 'OrganizationAdmin', bypass_mode: 'always' }],
          conditions: mainBranch,
        }),
      ],
    });
    const desired: Profile = {
      rulesets: [
        {
          name: 'Main: Owners Bypass',
          bypass_actors: [{ actor_id: 7, actor_type: 'OrganizationAdmin', bypass_mode: 'pull_request' }],
        },
      ],
    };

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes.map((change) => change.fields.map((field) => field.field))).toEqual([['bypass_actors']]);
  });

  test('sends GitHub the bypass actor IDs it keeps when a ruleset changes', async () => {
    const github = new FakeGitHub({ rulesets: [] });
    const desired: Profile = {
      rulesets: [
        {
          name: 'Main: Owners Bypass',
          bypass_actors: [
            { actor_id: null, actor_type: 'OrganizationAdmin', bypass_mode: 'always' },
            { actor_id: 3, actor_type: 'DeployKey', bypass_mode: 'always' },
            { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
          ],
          conditions: mainBranch,
          rules: [{ type: 'deletion' }],
        },
      ],
    };

    await applyPlan(github, await createPlan(github, repo, desired));

    expect(github.state.rulesets[0]?.bypass_actors).toEqual([
      { actor_id: 1, actor_type: 'OrganizationAdmin', bypass_mode: 'always' },
      { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' },
      { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
    ]);
  });

  test('updates a ruleset whose rules differ, keeping its id', async () => {
    const github = new FakeGitHub({
      rulesets: [
        {
          id: 4,
          name: 'Main: Require PR',
          target: 'branch',
          enforcement: 'active',
          bypass_actors: [],
          conditions: mainBranch,
          rules: [{ type: 'pull_request', parameters: { allowed_merge_methods: ['squash'] } }],
        },
      ],
    });
    const desired = await loadProfile(path.join(examples, 'base.yaml'));
    const plan = await createPlan(github, repo, {
      rulesets: (desired.rulesets ?? []).filter((item) => item.name === 'Main: Require PR'),
    });

    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]?.request).toMatchObject({ method: 'PUT', path: '/repos/lunch/app/rulesets/4' });
    expect(plan.changes[0]?.fields.map((field) => field.field)).toEqual(['rules']);
  });

  test('compares all but who can bypass a ruleset when GitHub does not report it, and never writes a guess', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(3, 'Main', {
          bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
        }),
      ],
    });
    const { viewer } = github.state;
    github.state.viewer = { ...viewer, admin: false };

    const plan = await createPlan(github, repo, {
      rulesets: [{ name: 'Main', enforcement: 'disabled', bypass_actors: [] }],
    });
    expect(plan.changes.map((change) => change.fields.map((field) => field.field))).toEqual([['enforcement']]);
    expect(plan.changes[0]?.request.body).not.toHaveProperty('bypass_actors');
    expect(plan.warnings).toEqual([bypassActorsNotReported]);
    expect(describeWarning(bypassActorsNotReported)).toBe(
      'Skipped bypass_actors of ruleset "Main": GitHub reports who can bypass "Main" only to those who can change it',
    );

    github.state.viewer = viewer;
    await expect(applyPlan(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('keeps what a named ruleset leaves out when it updates the ruleset', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(4, 'Main: Require Approval', {
          bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'exempt' }],
          conditions: mainBranch,
          rules: [
            {
              type: 'pull_request',
              parameters: {
                allowed_merge_methods: ['rebase'],
                dismiss_stale_reviews_on_push: true,
                require_code_owner_review: false,
                require_last_push_approval: true,
                required_approving_review_count: 1,
                required_review_thread_resolution: false,
              },
            },
          ],
        }),
      ],
    });
    const desired: Profile = {
      rulesets: [
        {
          name: 'Main: Require Approval',
          enforcement: 'evaluate',
          rules: [{ type: 'pull_request', parameters: { required_approving_review_count: 2 } }],
        },
      ],
    };

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes[0]?.fields.map((field) => field.field)).toEqual(['enforcement', 'rules']);
    await applyPlan(github, plan);

    const [stored] = github.state.rulesets;
    expect(stored?.enforcement).toBe('evaluate');
    expect(stored?.bypass_actors).toHaveLength(1);
    expect(stored?.rules[0]?.parameters).toMatchObject({
      dismiss_stale_reviews_on_push: true,
      require_last_push_approval: true,
      required_approving_review_count: 2,
      allowed_merge_methods: ['rebase'],
    });
  });

  test('keeps live keys inside listed items, such as a status check app id', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(6, 'Checks', {
          rules: [
            {
              type: 'required_status_checks',
              parameters: {
                strict_required_status_checks_policy: false,
                required_status_checks: [{ context: 'quality', integration_id: 15368 }],
              },
            },
          ],
        }),
      ],
    });
    const desired: Profile = {
      rulesets: [
        {
          name: 'Checks',
          rules: [
            {
              type: 'required_status_checks',
              parameters: {
                strict_required_status_checks_policy: true,
                required_status_checks: [{ context: 'quality' }],
              },
            },
          ],
        },
      ],
    };

    await applyPlan(github, await createPlan(github, repo, desired));
    expect(github.state.rulesets[0]?.rules[0]?.parameters).toEqual({
      strict_required_status_checks_policy: true,
      required_status_checks: [{ context: 'quality', integration_id: 15368 }],
    });
  });

  test('shows every value a new ruleset gets, the API defaults included', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, {
      rulesets: [{ name: 'Main', rules: [{ type: 'pull_request' }] }],
    });

    expect(plan.changes[0]?.fields.map((field) => field.field)).toEqual([
      'name',
      'target',
      'enforcement',
      'bypass_actors',
      'rules',
    ]);
    expect(formatPlan(plan)).toContain('"required_approving_review_count":0');
  });

  test('sends a commit message setting with its title setting', async () => {
    const github = new FakeGitHub();
    github.state.repository['squash_merge_commit_title'] = 'PR_TITLE';
    await applyPlan(github, await createPlan(github, repo, { merge: { squash_merge_commit_message: 'PR_BODY' } }));

    expect(github.writes[0]?.body).toEqual({
      squash_merge_commit_message: 'PR_BODY',
      squash_merge_commit_title: 'PR_TITLE',
    });
  });

  test('refuses a commit message that the live title does not allow, at plan time', async () => {
    const github = new FakeGitHub();
    const planning = createPlan(github, repo, { merge: { squash_merge_commit_message: 'PR_BODY' } });
    await expect(planning).rejects.toBeInstanceOf(MergeSettingsError);
    await expect(planning).rejects.toThrow(
      'squash_merge_commit_title: COMMIT_OR_PR_TITLE with squash_merge_commit_message: PR_BODY',
    );
  });

  test('refuses to turn off the last merge method left on the repository', async () => {
    const github = new FakeGitHub();
    github.state.repository['allow_merge_commit'] = false;
    github.state.repository['allow_rebase_merge'] = false;
    const planning = createPlan(github, repo, { merge: { allow_squash_merge: false } });
    await expect(planning).rejects.toBeInstanceOf(MergeSettingsError);
    await expect(planning).rejects.toThrow('Every merge method is off');
  });

  test('keeps SHA pinning when it changes the Actions policy', async () => {
    const github = new FakeGitHub({ actions: { enabled: true, allowed_actions: 'all', sha_pinning_required: true } });
    await applyPlan(github, await createPlan(github, repo, { actions: { allowed_actions: 'local_only' } }));

    expect(github.state.actions).toEqual({ enabled: true, allowed_actions: 'local_only', sha_pinning_required: true });
  });

  test('refuses a plan the repository has drifted from, without writing', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, { repository: { has_wiki: false, has_issues: true } });
    github.state.repository['has_wiki'] = false;

    await expect(applyPlan(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('applies a saved plan whose changes name the list entries they act on', async () => {
    const github = new FakeGitHub({
      autolinks: [{ id: 1, key_prefix: 'JIRA-', url_template: 'https://old.example/<num>', is_alphanumeric: true }],
    });
    const plan = await createPlan(github, repo, {
      autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example/<num>' }],
      rulesets: [{ name: 'Main', rules: [{ type: 'deletion' }] }],
      environments: [
        {
          name: 'Prod: EU',
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
          branch_policies: [{ name: 'v*', type: 'tag' }],
        },
      ],
      labels: [{ name: 'bug', color: 'd73a4a' }],
    });
    expect(plan.changes.map((change) => [change.section, change.entry])).toEqual([
      ['autolinks', { name: 'JIRA-' }],
      ['autolinks', { name: 'JIRA-' }],
      ['rulesets', { name: 'Main' }],
      ['environments', { name: 'Prod: EU' }],
      ['environments', { name: 'Prod: EU', branch_policy: { name: 'v*', type: 'tag' } }],
      ['labels', { name: 'bug' }],
    ]);

    // Apply compares the saved changes with a new plan's, so reading one back must keep each entry.
    const saved = parsePlan(JSON.parse(JSON.stringify(plan)));
    expect(saved.changes).toEqual(plan.changes);
    expect(await applyPlan(github, saved)).toHaveLength(plan.changes.length);
  });

  const newEntries: Profile = {
    pages: { build_type: 'legacy', source: { branch: 'main', path: '/docs' }, https_enforced: true },
    autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example/<num>' }],
    labels: [{ name: 'bug', color: '#D73A4A', description: 'Broken' }],
  };

  test('lists what a new Pages site, autolink and label hold', async () => {
    const plan = await createPlan(new FakeGitHub({ settings: { '/pages': null } }), repo, newEntries);
    expect(formatPlan(plan)).toBe(
      [
        'lunch/app: 4 changes',
        '  + create GitHub Pages site',
        '      build_type: unset -> "legacy"',
        '      source: unset -> {"branch":"main","path":"/docs"}',
        '  ~ update GitHub Pages site',
        '      https_enforced: unset -> true',
        '  + create autolink JIRA-',
        '      url_template: unset -> "https://jira.example/<num>"',
        '      is_alphanumeric: unset -> true',
        '  + create label "bug"',
        '      color: unset -> "d73a4a"',
        '      description: unset -> "Broken"',
      ].join('\n'),
    );
  });

  test('prints every name and value on its own line, with what would not show as an escape', async () => {
    const github = new FakeGitHub({ environments: [liveEnvironment('old\u202E')] });
    const plan = await createPlan(
      github,
      repo,
      {
        environments: [{ name: 'old\u202E', absent: true }],
        labels: [{ name: 'a\nb', description: 'c\u009B👩‍💻' }],
      },
      [{ section: 'rulesets', target: 'later\non' }],
    );
    const formatted = formatPlan({ ...plan, warnings: [{ message: 'one\ntwo\u001B' }] }, [
      { change: 0, reason: 'three\nfour' },
    ]);

    expect(formatted.split('\n')).toEqual([
      'lunch/app: 2 changes',
      String.raw`  - delete environment old\u202e (locked: three\nfour)`,
      String.raw`  + create label "a\nb"`,
      String.raw`      description: unset -> "c\u009b👩‍💻"`,
      String.raw`  · skip draft ruleset "later\non"`,
      String.raw`  ! one\ntwo\u001b`,
    ]);
  });

  test('says what failed and what was applied, each on its own line', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, {
      environments: [{ name: 'a\nb' }],
      labels: [{ name: 'c\u001B' }],
    });
    github.fail(/^POST /u, new Error('no\nmore'));
    const failure: unknown = await applyPlan(github, plan).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApplyError);
    expect(failure instanceof ApplyError ? describeFailure(failure).split('\n') : []).toEqual([
      String.raw`Failed to create c\u001b after 1 of the plan's changes: no\nmore`,
      'Already applied:',
      String.raw`  + create a\nb`,
      'Nothing after the failed change was written. Plan again to see where the repository stands.',
    ]);
  });

  test('applies a plan saved before new entries listed their fields, and shows them', async () => {
    const github = new FakeGitHub({ settings: { '/pages': null } });
    const plan = await createPlan(github, repo, newEntries);
    const changes = plan.changes.map((change) => (change.action === 'create' ? { ...change, fields: [] } : change));
    const saved = parsePlan(JSON.parse(JSON.stringify({ ...plan, changes })));

    expect(formatPlan(saved)).toBe(formatPlan(plan));
    expect(await applyPlan(github, saved)).toHaveLength(plan.changes.length);
  });

  test('refuses a saved plan whose new ruleset lists no fields', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, { rulesets: [{ name: 'Main', enforcement: 'disabled' }] });
    const changes = plan.changes.map((change) => ({ ...change, fields: [] }));
    const saved = parsePlan(JSON.parse(JSON.stringify({ ...plan, changes })));

    await expect(applyPlan(github, saved)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('names each environment change by the profile spelling of its environment', async () => {
    const environment = { wait_timer: 0, prevent_self_review: false, reviewers: [], deployment_branch_policy: null };
    const github = new FakeGitHub({
      environments: [
        {
          name: 'npm',
          ...environment,
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
          branch_policies: [{ id: 1, name: 'main', type: 'branch' }],
        },
        { name: 'old', ...environment, branch_policies: [] },
      ],
    });
    const plan = await createPlan(github, repo, {
      environments: [
        { name: 'NPM', wait_timer: 5, branch_policies: [{ name: 'v*', type: 'tag' }] },
        { name: 'OLD', absent: true },
      ],
    });

    expect(plan.changes.map((change) => [`${change.action} ${change.target}`, change.entry])).toEqual([
      ['update npm', { name: 'NPM' }],
      ['delete npm: branch main', { name: 'NPM', branch_policy: { name: 'main', type: 'branch' } }],
      ['create npm: tag v*', { name: 'NPM', branch_policy: { name: 'v*', type: 'tag' } }],
      ['delete old', { name: 'OLD' }],
    ]);
  });

  test('never runs requests edited into a saved plan', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, { repository: { has_wiki: false } });
    const tampered = {
      ...plan,
      changes: plan.changes.map((change) => ({ ...change, request: { method: 'DELETE', path: '/repos/lunch/app' } })),
    };
    const saved = parsePlan(JSON.parse(JSON.stringify(tampered)));

    await expect(applyPlan(github, saved)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('reports which changes were applied when a write fails', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false },
      rulesets: [{ name: 'Broken', target: 'branch', enforcement: 'active', bypass_actors: [], rules: [] }],
    });
    github.fail(/^POST /u, new Error('boom'));

    const applying = applyPlan(github, plan);
    await expect(applying).rejects.toBeInstanceOf(ApplyError);
    await expect(applying).rejects.toMatchObject({ applied: [{ target: 'repository settings' }] });
  });

  test('finishes a saved plan that stopped partway, writing only what is left', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false },
      rulesets: [{ name: 'Main', target: 'branch', enforcement: 'active', bypass_actors: [], rules: [] }],
    });
    const saved = parsePlan(JSON.parse(JSON.stringify(plan)));
    github.fail(/^POST /u, new Error('boom'), 1);
    await expect(applyPlan(github, saved)).rejects.toBeInstanceOf(ApplyError);
    const writtenBefore = github.writes.length;

    const finished = await resumeApply(github, saved);

    expect(finished.map((change) => change.target)).toEqual(['Main']);
    expect(github.writes.slice(writtenBefore).map((call) => call.method)).toEqual(['POST']);
    expect(await resumeApply(github, saved)).toEqual([]);
  });

  test('finishes remaking an autolink that was deleted before it stopped, unless another took its prefix', async () => {
    const autolink = { id: 1, key_prefix: 'JIRA-', url_template: 'https://old/<num>', is_alphanumeric: true };
    const github = new FakeGitHub({ autolinks: [autolink] });
    const plan = await createPlan(github, repo, {
      autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://new/<num>' }],
    });
    const saved = parsePlan(JSON.parse(JSON.stringify(plan)));
    github.fail(/^POST /u, new Error('closed'), 1);
    await expect(applyPlan(github, saved)).rejects.toBeInstanceOf(ApplyError);
    expect(github.state.autolinks).toEqual([]);

    github.state.autolinks.push({ ...autolink, id: 9, url_template: 'https://elsewhere/<num>' });
    await expect(resumeApply(github, saved)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.state.autolinks.map((item) => item.id)).toEqual([9]);

    github.state.autolinks = [];
    expect((await resumeApply(github, saved)).map((change) => change.action)).toEqual(['create']);
    expect(github.state.autolinks).toMatchObject([{ key_prefix: 'JIRA-', url_template: 'https://new/<num>' }]);
  });

  test.each<{ name: string; pages: PagesEntry; body: Record<string, unknown> }>([
    {
      name: 'built by a workflow',
      pages: { build_type: 'workflow', cname: 'example.com' },
      body: { cname: 'example.com' },
    },
    {
      name: 'with a setting it has by default',
      pages: { build_type: 'workflow', cname: 'example.com', https_enforced: true },
      body: { cname: 'example.com' },
    },
    {
      name: 'built from a branch',
      pages: { source: { branch: 'main', path: '/' }, https_enforced: false },
      body: { https_enforced: false, source: { branch: 'main', path: '/' } },
    },
  ])('finishes setting up a new Pages site $name', async ({ pages, body }) => {
    const github = new FakeGitHub({ settings: { '/pages': null } });
    const saved = parsePlan(JSON.parse(JSON.stringify(await createPlan(github, repo, { pages }))));
    github.fail(/^PUT /u, new Error('closed'), 1);
    await expect(applyPlan(github, saved)).rejects.toBeInstanceOf(ApplyError);

    expect((await resumeApply(github, saved)).map((change) => change.request.body)).toEqual([body]);
    expect(await resumeApply(github, saved)).toEqual([]);
  });

  test.each([
    { name: 'a domain', site: { build_type: 'workflow', cname: 'other.example' } },
    { name: 'another way to build', site: { build_type: 'legacy', source: { branch: 'main', path: '/' } } },
  ])('refuses to finish a new Pages site that got $name since', async ({ site }) => {
    const github = new FakeGitHub({ settings: { '/pages': null } });
    const plan = await createPlan(github, repo, { pages: { build_type: 'workflow', cname: 'example.com' } });
    github.state.settings['/pages'] = site;

    await expect(resumeApply(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('refuses to finish a new Pages site that got a domain the review set none for', async () => {
    const github = new FakeGitHub({ settings: { '/pages': null } });
    const plan = await createPlan(github, repo, { pages: { build_type: 'workflow', https_enforced: false } });
    github.state.settings['/pages'] = { build_type: 'workflow', cname: 'other.example', https_enforced: true };

    await expect(resumeApply(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('does not finish a plan over a value that changed again after the review', async () => {
    const github = new FakeGitHub();
    github.state.repository['description'] = 'Reviewed';
    const plan = await createPlan(github, repo, { repository: { description: 'Wanted' } });
    github.state.repository['description'] = 'Changed since';

    await expect(resumeApply(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('does not take a rate limit for nothing left to write when it finishes a plan', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, { labels: [{ name: 'triage', color: 'ededed' }] });
    github.fail(/labels/u, rateLimited());

    await expect(resumeApply(github, plan)).rejects.toMatchObject({ rateLimited: true });
  });

  test('refuses to finish a plan when the repository needs a change the review did not list', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false, has_issues: true },
      labels: [{ name: 'triage', color: 'ededed' }],
    });
    github.state.repository['has_issues'] = false;

    await expect(resumeApply(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('skips rulesets on a plan that does not support them and still plans the rest', async () => {
    const github = new FakeGitHub().fail(
      'GET /repos/lunch/app/rulesets',
      answered(403, 'Upgrade to GitHub Pro or make this repository public to enable this feature.'),
    );
    const plan = await createPlan(github, repo, await loadProfile(path.join(examples, 'base.yaml')));

    expect(plan.changes.some((change) => change.section === 'rulesets')).toBe(false);
    expect(plan.changes.length).toBeGreaterThan(0);
    expect(plan.warnings).toEqual([
      { section: 'rulesets', cause: 'unavailable', message: 'this repository’s plan does not support rulesets' },
    ]);
    // A feature the repository lacks is no news to a capture.
    expect((await captureProfile(github, repo)).warnings).toEqual([]);
  });

  test('prints a warning that left something out by where it applies, and any other as it is', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, {
      repository: { visibility: 'private' },
      actions: { enabled: false, allowed_actions: 'selected' },
    });

    expect(
      formatPlan(plan)
        .split('\n')
        .filter((line) => line.startsWith('  ! ')),
    ).toEqual([
      '  ! Changing visibility to private detaches public forks and drops stars and watchers from people without access',
      '  ! Skipped actions.allowed_actions: it only applies while Actions is enabled',
    ]);
    expect(parsePlan(JSON.parse(JSON.stringify(plan))).warnings).toEqual(plan.warnings);
    const warnings: Warning[] = [
      {
        section: 'pages',
        cause: 'refused',
        remedy: { kind: 'permission', permission: 'Pages read' },
        message: 'GitHub refused to read GitHub Pages',
      },
      {
        section: 'security',
        key: 'security_and_analysis',
        cause: 'refused',
        remedy: { kind: 'admin_role' },
        message: 'why',
      },
      {
        section: 'actions',
        key: 'max_cache_retention_days',
        cause: 'refused',
        remedy: { kind: 'payment_method' },
        message: 'why',
      },
      {
        section: 'security',
        key: 'code_quality_setup',
        field: 'runner_label',
        cause: 'not_applicable',
        message: 'why',
      },
      { section: 'environments', key: 'slow', cause: 'unloadable', message: 'why' },
      { exclusion: 'rulesets/Main', message: 'Excluding rulesets/Main leaves nothing out' },
    ];
    expect(warnings.map(describeWarning)).toEqual([
      'Skipped pages: GitHub refused to read GitHub Pages',
      'Skipped security.security_and_analysis: why',
      'Skipped actions.max_cache_retention_days: why',
      'Skipped security.code_quality_setup.runner_label: why',
      'Skipped environment "slow": why',
      'Excluding rulesets/Main leaves nothing out',
    ]);
    // A saved plan keeps every member.
    expect(parsePlan(JSON.parse(JSON.stringify({ ...plan, warnings }))).warnings).toEqual(warnings);
  });

  test('skips Actions settings that apply only while Actions allows them, naming each by its section', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, {
      actions: { enabled: false, allowed_actions: 'selected', selected_actions: { github_owned_allowed: true } },
    });

    expect(plan.changes.map((change) => change.target)).toEqual(['Actions permissions']);
    expect(plan.warnings).toEqual([
      {
        section: 'actions',
        key: 'allowed_actions',
        cause: 'not_applicable',
        message: 'it only applies while Actions is enabled',
      },
      {
        section: 'actions',
        key: 'selected_actions',
        cause: 'not_applicable',
        message: 'it only applies while Actions is enabled',
      },
    ]);
  });

  test('keeps admins from bypassing an environment when a profile changes its other settings', async () => {
    const github = new FakeGitHub({
      environments: [liveEnvironment('npm', { can_admins_bypass: false })],
    });
    const desired: Profile = { environments: [{ name: 'npm', wait_timer: 5 }] };

    await applyPlan(github, await createPlan(github, repo, desired));

    expect(github.state.environments[0]).toMatchObject({ wait_timer: 5, can_admins_bypass: false });
  });

  test('sets whether admins can bypass an environment', async () => {
    const github = new FakeGitHub({
      environments: [liveEnvironment('npm')],
    });
    const desired: Profile = { environments: [{ name: 'npm', can_admins_bypass: false }] };

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes[0]?.fields).toEqual([{ field: 'can_admins_bypass', from: true, to: false }]);

    await applyPlan(github, plan);
    expect(github.state.environments[0]?.can_admins_bypass).toBe(false);
    expect((await createPlan(github, repo, desired)).changes).toEqual([]);
  });

  test('drops old deployment patterns before adding new ones, and only in named environments', async () => {
    const custom = { protected_branches: false, custom_branch_policies: true };
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('npm', {
          deployment_branch_policy: custom,
          branch_policies: [
            { id: 1, name: 'main', type: 'branch' },
            { id: 2, name: 'v*', type: 'tag' },
          ],
        }),
        liveEnvironment('github-pages'),
        liveEnvironment('old'),
      ],
    });
    const desired: Profile = {
      environments: [
        {
          name: 'npm',
          deployment_branch_policy: custom,
          branch_policies: [{ name: 'v*', type: 'tag' }, { name: 'release/*' }],
        },
        { name: 'old', absent: true },
      ],
    };

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual([
      'delete npm: branch main',
      'create npm: branch release/*',
      'delete old',
    ]);

    await applyPlan(github, plan);
    expect(github.state.environments.map((environment) => environment.name).sort()).toEqual(['github-pages', 'npm']);
    expect((await createPlan(github, repo, desired)).changes).toEqual([]);
  });

  test('skips environments it cannot read and still plans the rest', async () => {
    const github = new FakeGitHub().fail(
      'GET /repos/lunch/app/environments',
      answered(403, 'Resource not accessible by integration'),
    );
    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false },
      environments: [{ name: 'npm', wait_timer: 5 }],
    });

    expect(plan.changes.map((change) => change.section)).toEqual(['repository']);
    expect(plan.warnings).toEqual([
      expect.objectContaining({
        section: 'environments',
        cause: 'refused',
        remedy: { kind: 'permission', permission: 'Actions read' },
      }),
    ]);
    expect((await captureProfile(github, repo)).warnings).toEqual(plan.warnings);
  });

  test.each<{ path: RegExp; desired: Profile }>([
    { path: /\/labels/u, desired: { labels: [{ name: 'triage', color: 'ededed' }] } },
    { path: /\/environments/u, desired: { environments: [{ name: 'npm', wait_timer: 5 }] } },
    { path: /\/vulnerability-alerts/u, desired: { security: { vulnerability_alerts: true } } },
  ])('stops a plan whose read of $path hits the rate limit', async ({ path: limitedPath, desired }) => {
    const github = new FakeGitHub().fail(limitedPath, rateLimited());

    await expect(createPlan(github, repo, desired)).rejects.toMatchObject({ rateLimited: true });
  });

  test('skips a setting the account needs a payment method for, says why, and still captures and plans the rest', async () => {
    const github = new FakeGitHub({ settings: { '/actions/cache/storage-limit': { max_cache_size_gb: 10 } } }).fail(
      'GET /repos/lunch/app/actions/cache/retention-limit',
      answered(402, 'Please ensure your account has a valid payment method on file to access this service.'),
    );
    const skipped = {
      section: 'actions',
      key: 'max_cache_retention_days',
      cause: 'refused',
      remedy: { kind: 'payment_method' },
      message:
        'GitHub refused to read cache retention without a payment method on file (Please ensure your account has a valid payment method on file to access this service.)',
    };

    const { profile, warnings } = await captureProfile(github, repo);
    expect(profile.actions).toMatchObject({ max_cache_size_gb: 10 });
    expect(profile.actions).not.toHaveProperty('max_cache_retention_days');
    expect(warnings).toEqual([skipped]);

    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false },
      actions: { max_cache_retention_days: 30 },
    });
    expect(plan.changes.map((change) => change.section)).toEqual(['repository']);
    expect(plan.warnings).toEqual([skipped]);
  });

  test('skips environments when it cannot read their deployment patterns', async () => {
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('npm', {
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
        }),
      ],
    }).fail(
      'GET /repos/lunch/app/environments/npm/deployment-branch-policies',
      answered(403, 'Resource not accessible by integration'),
    );
    const plan = await createPlan(github, repo, { environments: [{ name: 'npm', wait_timer: 5 }] });

    expect(plan.changes).toEqual([]);
    expect(plan.warnings).toEqual([
      expect.objectContaining({
        section: 'environments',
        cause: 'refused',
        remedy: { kind: 'permission', permission: 'Actions read' },
      }),
    ]);
  });

  test('updates an environment named in another case, keeping what the profile leaves out', async () => {
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('npm', {
          prevent_self_review: true,
          reviewers: [{ type: 'User', id: 42 }],
          deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
        }),
      ],
    });
    const desired: Profile = { environments: [{ name: 'NPM', wait_timer: 5 }] };

    const plan = await createPlan(github, repo, desired);
    expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual(['update npm']);
    expect(plan.changes[0]?.request.path).toBe(`${repoPath(repo)}/environments/npm`);

    await applyPlan(github, plan);
    expect(github.state.environments).toHaveLength(1);
    expect(github.state.environments[0]).toMatchObject({
      name: 'npm',
      wait_timer: 5,
      reviewers: [{ type: 'User', id: 42 }],
      prevent_self_review: true,
    });
    expect((await createPlan(github, repo, desired)).changes).toEqual([]);
  });

  test('turns off prevent_self_review when the profile removes every reviewer', async () => {
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('npm', {
          prevent_self_review: true,
          reviewers: [{ type: 'User', id: 42 }],
          deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
        }),
      ],
    });
    const plan = await createPlan(github, repo, { environments: [{ name: 'npm', reviewers: [] }] });

    expect(plan.changes[0]?.request.body).toMatchObject({ prevent_self_review: false, reviewers: [] });
  });

  test('refuses prevent_self_review on an environment that would have no reviewers, at plan time', async () => {
    const github = new FakeGitHub({});
    await expect(
      createPlan(github, repo, { environments: [{ name: 'npm', prevent_self_review: true }] }),
    ).rejects.toBeInstanceOf(EnvironmentSettingsError);
  });

  test('reads environments past the first page, so it never recreates one', async () => {
    const environments = Array.from({ length: 101 }, (_, index) =>
      liveEnvironment(`env-${String(index).padStart(3, '0')}`),
    );
    const github = new FakeGitHub({ environments });

    expect((await createPlan(github, repo, { environments: [{ name: 'env-100', wait_timer: 0 }] })).changes).toEqual(
      [],
    );
  });

  test('warns instead of writing a selected-actions list the policy would ignore', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, {
      actions: { selected_actions: { verified_allowed: true } },
    });

    expect(plan.changes).toEqual([]);
    expect(plan.warnings).toHaveLength(1);
  });
});

describe('capture', () => {
  test('reads bypass actors that GitHub returns without an id or mode, with the ID GitHub keeps', async () => {
    const github = new FakeGitHub({
      rulesets: [liveRuleset(3, 'Org admins', { bypass_actors: [{ actor_type: 'OrganizationAdmin' }] })],
    });

    const { profile } = await captureProfile(github, repo);
    expect(profile.rulesets).toEqual([
      expect.objectContaining({
        bypass_actors: [{ actor_id: 1, actor_type: 'OrganizationAdmin', bypass_mode: 'always' }],
      }),
    ]);
  });

  test('leaves out who can bypass a ruleset when GitHub does not report it, so an apply keeps them', async () => {
    const admins = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' };
    const github = new FakeGitHub({ rulesets: [liveRuleset(3, 'Main', { bypass_actors: [admins] })] });
    const { viewer } = github.state;
    github.state.viewer = { ...viewer, admin: false };

    const { profile, warnings } = await captureProfile(github, repo);
    expect(profile.rulesets?.[0]).not.toHaveProperty('bypass_actors');
    expect(warnings).toContainEqual(bypassActorsNotReported);

    github.state.viewer = viewer;
    await applyPlan(github, await createPlan(github, repo, { rulesets: [{ name: 'Main', enforcement: 'disabled' }] }));
    await applyPlan(github, await createPlan(github, repo, { rulesets: profile.rulesets ?? [] }));
    expect(github.state.rulesets).toMatchObject([{ enforcement: 'active', bypass_actors: [admins] }]);
  });

  test('captures a profile that the same repository already matches', async () => {
    const github = new FakeGitHub();
    await applyPlan(github, await createPlan(github, repo, await loadTraesProfile()));
    github.state.actions = { enabled: true, allowed_actions: 'selected' };
    github.state.selected = { github_owned_allowed: true, verified_allowed: false, patterns_allowed: [] };

    const { profile, warnings } = await captureProfile(github, repo);

    expect(warnings).toEqual([]);
    expect(profile.merge).not.toHaveProperty('merge_commit_title');
    expect(profile.merge).not.toHaveProperty('merge_commit_message');
    expect(profile.merge).not.toHaveProperty('squash_merge_commit_title');
    expect(profile.merge).not.toHaveProperty('squash_merge_commit_message');
    expect(profile.rulesets).toHaveLength(6);
    expect(profile.environments).toEqual([
      expect.objectContaining({ name: 'release-cli', branch_policies: [{ name: 'main', type: 'branch' }] }),
    ]);
    expect((await createPlan(github, repo, profile)).changes).toEqual([]);
  });
});
