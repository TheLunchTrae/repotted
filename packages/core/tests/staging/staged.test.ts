import { randomUUID } from 'node:crypto';
import type * as FileSystem from 'node:fs/promises';
import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';
import { parse, stringify } from 'yaml';

import { applyPlan, StalePlanError } from '../../src/plan/apply.js';
import { ProfileError } from '../../src/profiles/profile-error.js';
import {
  createStagedApply,
  discardStagedApply,
  editStagedApply,
  planStagedApply,
  previewStagedApply,
  resolveStagedApply,
  saveStagedEdits,
} from '../../src/staging/staged.js';
import { FakeGitHub, liveRuleset } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

// By name rather than by import, since a typed mock takes only one signature of the overloaded readFile.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FileSystem>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const { directory, write } = await temporaryFolder();

async function freshFolderWithProfile(profileText: string): Promise<{ profile: string; staged: string }> {
  const name = randomUUID();
  const profile = await write(`profile-${name}.yaml`, profileText);
  return { profile, staged: path.join(directory, `staged-${name}.yaml`) };
}

const base = `
repository: { has_wiki: false, delete_branch_on_merge: true }
rulesets:
  - name: Main
    target: branch
    enforcement: active
    bypass_actors: []
    rules: [{ type: deletion }]
`;

const everyWideProfileSettingOfferedAtGitHubDefaults = {
  settings: {
    '/immutable-releases': { enabled: false, enforced_by_owner: false },
    '/interaction-limits/pulls/creation-cap': { enabled: false, max_open_pull_requests: 10, include_drafts: true },
    '/vulnerability-alerts': false,
    '/code-scanning/default-setup': { state: 'not-configured', query_suite: 'default', languages: [] },
    '/actions/permissions/artifact-and-log-retention': { days: 90, maximum_allowed_days: 400 },
    '/actions/cache/storage-limit': { max_cache_size_gb: 10 },
    '/actions/oidc/customization/sub': { use_default: true },
    '/properties/values': [{ property_name: 'team', value: null }],
    '/pages': null,
  },
};

const profileChangingEverySection = {
  repository: {
    has_wiki: false,
    topics: ['tools'],
    immutable_releases: true,
    pull_request_creation_cap: { enabled: true, max_open_pull_requests: 3 },
  },
  security: {
    vulnerability_alerts: true,
    code_scanning_default_setup: { state: 'configured', query_suite: 'extended' },
  },
  actions: {
    allowed_actions: 'selected',
    selected_actions: { github_owned_allowed: true },
    default_workflow_permissions: 'read',
    artifact_and_log_retention: { days: 30 },
    max_cache_size_gb: 5,
    oidc_customization_sub: { use_default: false, include_claim_keys: ['repo'] },
  },
  custom_properties: { team: 'platform' },
  pages: { build_type: 'workflow' },
  autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example.com/browse/<num>' }],
  rulesets: [
    { name: 'Main', target: 'branch', enforcement: 'active', bypass_actors: [], rules: [{ type: 'deletion' }] },
  ],
  environments: [
    {
      name: 'Prod',
      wait_timer: 5,
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      branch_policies: [{ name: 'main', type: 'branch' }],
    },
  ],
};

function targets(changes: readonly { action: string; target: string }[]): string[] {
  return changes.map((change) => `${change.action} ${change.target}`);
}

async function replacedAfterNextRead(file: string, next: string): Promise<void> {
  const text = await readFile(file, 'utf8');
  vi.mocked(readFile).mockImplementationOnce(async (read) => {
    expect(read).toBe(file);
    await writeFile(file, next);
    return text;
  });
}

describe('staged apply', () => {
  test('starts from a profile and resolves to it until edited', async () => {
    const files = await freshFolderWithProfile(base);
    const staged = await createStagedApply(files.staged, 'lunch/app', [files.profile]);

    expect(staged.repository).toBe('lunch/app');
    expect(staged.profiles).toEqual([files.profile]);
    expect(staged.chain).toEqual([files.staged, files.profile]);
    expect(staged.profile.repository).toEqual({ has_wiki: false, delete_branch_on_merge: true });
    expect(staged.sources.repository).toEqual({ has_wiki: files.profile, delete_branch_on_merge: files.profile });
  });

  test('never replaces a staged apply that already exists', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ path: ['repository', 'has_wiki'], value: true }]);

    await expect(createStagedApply(files.staged, 'lunch/app', [])).rejects.toBeInstanceOf(ProfileError);
    expect((await resolveStagedApply(files.staged)).profile.repository?.has_wiki).toBe(true);
  });

  test('writes nothing when the profile it would start from does not resolve', async () => {
    const files = await freshFolderWithProfile('repository: { has_wiki: broken }\n');

    await expect(createStagedApply(files.staged, 'lunch/app', [files.profile])).rejects.toBeInstanceOf(ProfileError);
    await expect(readFile(files.staged)).rejects.toBeInstanceOf(Error);
  });

  test('starts from the repository as it is when it names no profile', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', []);
    const github = new FakeGitHub();

    expect((await planStagedApply(github, files.staged)).plan.changes).toEqual([]);

    await editStagedApply(files.staged, [{ path: ['repository', 'has_issues'], value: false }]);
    const { staged, plan } = await planStagedApply(github, files.staged);
    expect(staged.profiles).toEqual([]);
    expect(plan.changes.flatMap((change) => change.fields)).toEqual([{ field: 'has_issues', from: true, to: false }]);
  });

  test('starts with one-off edits it is given, and refuses one that would name what it extends', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [], [], { repository: { has_issues: false } });
    const { plan } = await planStagedApply(new FakeGitHub(), files.staged);
    expect(plan.changes.flatMap((change) => change.fields)).toEqual([{ field: 'has_issues', from: true, to: false }]);

    const other = await freshFolderWithProfile(base);
    await expect(
      createStagedApply(other.staged, 'lunch/app', [], [], { extends: other.profile }),
    ).rejects.toBeInstanceOf(ProfileError);
    await expect(readFile(other.staged)).rejects.toBeInstanceOf(Error);
  });

  test('lays one-off edits over the profile and leaves the profile file as it is', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [
      {
        list: 'rulesets',
        name: 'Main',
        entry: {
          name: 'Main',
          target: 'branch',
          enforcement: 'disabled',
          bypass_actors: [],
          rules: [{ type: 'deletion' }],
        },
      },
    ]);
    const github = new FakeGitHub();
    const { staged, plan } = await planStagedApply(github, files.staged);

    expect(staged.sources.rulesets).toEqual({ Main: files.staged });
    expect(plan.desired.rulesets).toEqual([
      { name: 'Main', target: 'branch', enforcement: 'disabled', bypass_actors: [], rules: [{ type: 'deletion' }] },
    ]);
    expect(await readFile(files.profile, 'utf8')).toBe(base);

    await applyPlan(github, plan);
    expect(github.state.rulesets.map((ruleset) => `${ruleset.name} ${ruleset.enforcement}`)).toEqual(['Main disabled']);
  });

  test('previews one-off edits without writing them, and refuses what an edit would', async () => {
    const { profile, staged } = await freshFolderWithProfile('repository:\n  has_wiki: true\n');
    await createStagedApply(staged, 'lunch/app', [profile]);
    const text = await readFile(staged, 'utf8');

    const preview = await previewStagedApply(staged, [{ path: ['repository', 'has_wiki'], value: false }]);

    expect(preview.before.profile.repository).toEqual({ has_wiki: true });
    expect(preview.after.profile.repository).toEqual({ has_wiki: false });
    expect(preview.after.sources.repository['has_wiki']).toBe(staged);
    expect(await readFile(staged, 'utf8')).toBe(text);
    await expect(previewStagedApply(staged, [{ path: ['repository', 'has_wiki'], value: 'maybe' }])).rejects.toThrow(
      ProfileError,
    );
  });

  test('leaves out what it excludes, and stops excluding it again', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const excluded = await editStagedApply(files.staged, [
      { exclude: 'repository.has_wiki', excluded: true },
      { exclude: 'rulesets/Main', excluded: true },
    ]);

    expect(excluded.exclude).toEqual(['repository.has_wiki', 'rulesets/Main']);
    expect(excluded.profile).toEqual({ repository: { delete_branch_on_merge: true }, rulesets: [] });
    expect(excluded.sources.repository).toEqual({ delete_branch_on_merge: files.profile });
    expect(excluded.sources.rulesets).toEqual({});
    expect(targets((await planStagedApply(new FakeGitHub(), files.staged)).plan.changes)).toEqual([
      'update repository settings',
    ]);

    const restored = await editStagedApply(files.staged, [{ exclude: 'rulesets/Main', excluded: false }]);
    expect(restored.exclude).toEqual(['repository.has_wiki']);
    expect(restored.profile.rulesets?.map((entry) => entry.name)).toEqual(['Main']);
  });

  test('excludes a whole section, a group of settings, and a list entry by its key', async () => {
    const files = await freshFolderWithProfile(`
actions: { allowed_actions: selected, selected_actions: { github_owned_allowed: true, verified_allowed: false } }
environments: [{ name: Production }]
merge: { allow_rebase_merge: false }
`);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const staged = await editStagedApply(files.staged, [
      { exclude: 'merge', excluded: true },
      { exclude: 'actions.selected_actions', excluded: true },
      // GitHub treats environment names as case-insensitive.
      { exclude: 'environments/production', excluded: true },
    ]);

    expect(staged.profile).toEqual({ actions: { allowed_actions: 'selected' }, environments: [] });
    expect(staged.sources.actions).toEqual({ allowed_actions: files.profile });
  });

  test('refuses an exclusion that names nothing, or that clashes with an edit, and keeps the file', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ path: ['repository', 'has_wiki'], value: true }]);
    const before = await readFile(files.staged, 'utf8');

    await expect(
      editStagedApply(files.staged, [{ exclude: 'repository.no_such', excluded: true }]),
    ).rejects.toBeInstanceOf(ProfileError);
    await expect(editStagedApply(files.staged, [{ exclude: 'nonsense', excluded: false }])).rejects.toThrow(
      'Cannot include nonsense: it names no section, setting, or list entry',
    );
    const excluding = editStagedApply(files.staged, [{ exclude: 'repository.has_wiki', excluded: true }]);
    await expect(excluding).rejects.toBeInstanceOf(ProfileError);
    await expect(excluding).rejects.toThrow('both excluded and edited');
    expect(await readFile(files.staged, 'utf8')).toBe(before);
  });

  test('refuses an edit that the profile it starts from makes invalid', async () => {
    const files = await freshFolderWithProfile(
      'merge: { squash_merge_commit_title: PR_TITLE, squash_merge_commit_message: PR_BODY }\n',
    );
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const before = await readFile(files.staged, 'utf8');

    // COMMIT_OR_PR_TITLE goes only with COMMIT_MESSAGES, which the profile does not set.
    const editing = editStagedApply(files.staged, [
      { path: ['merge', 'squash_merge_commit_title'], value: 'COMMIT_OR_PR_TITLE' },
    ]);
    await expect(editing).rejects.toBeInstanceOf(ProfileError);
    await expect(editing).rejects.toThrow('GitHub does not allow');
    expect(await readFile(files.staged, 'utf8')).toBe(before);
  });

  test('refuses changed profile inputs after review', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const github = new FakeGitHub();
    const { plan } = await planStagedApply(github, files.staged);
    await writeFile(files.profile, 'repository: { has_issues: false }\n');

    await expect(applyPlan(github, plan)).rejects.toBeInstanceOf(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('saves its edits to the profile and then resolves the same', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const edited = await editStagedApply(files.staged, [
      { path: ['repository', 'has_wiki'], value: true },
      { exclude: 'repository.delete_branch_on_merge', excluded: true },
    ]);

    const saved = await saveStagedEdits(files.staged);
    expect(saved.profile).toEqual(edited.profile);
    expect(saved.sources.repository).toEqual({ has_wiki: files.profile });
    expect(saved.exclude).toEqual(['repository.delete_branch_on_merge']);
    const profile = await readFile(files.profile, 'utf8');
    expect(profile).toContain('has_wiki: true');
    expect(profile).toContain('delete_branch_on_merge: true');
  });

  test('keeps a change made while its edits are saved, and says the edits were not cleared', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ path: ['repository', 'has_wiki'], value: true }]);
    const changed = `apply_to: lunch/app\nextends: ${path.basename(files.profile)}\nrepository: { has_wiki: false }\n`;
    await replacedAfterNextRead(files.staged, changed);

    const saving = saveStagedEdits(files.staged);
    await expect(saving).rejects.toBeInstanceOf(ProfileError);
    await expect(saving).rejects.toThrow('not cleared');
    expect(await readFile(files.profile, 'utf8')).toContain('has_wiki: true');
    expect(await readFile(files.staged, 'utf8')).toBe(changed);
  });

  test('renames an entry and deletes a secret as its own edits, which no profile can take', async () => {
    const { profile, staged } = await freshFolderWithProfile('repository: { has_wiki: false }\n');
    const github = new FakeGitHub({
      rulesets: [liveRuleset(1, 'Main')],
      secrets: [{ name: 'KEY', updated_at: '2026-12-01T00:00:00Z' }],
    });
    await createStagedApply(
      staged,
      'lunch/app',
      [profile],
      [],
      { rulesets: [{ name: 'Primary' }] },
      {
        renames: [{ section: 'rulesets', from: 'Main', to: 'Primary' }],
        deleted_secrets: [{ name: 'KEY' }],
      },
    );

    const { plan, exclusions } = await planStagedApply(github, staged);

    expect(plan.changes.map(({ action, target }) => [action, target])).toEqual([
      ['update', 'repository settings'],
      ['update', 'Primary'],
      ['delete', 'KEY'],
    ]);
    expect(exclusions.map(({ key, edited }) => [key, edited])).toEqual([
      ['repository.has_wiki', false],
      ['rulesets/Primary', true],
      ['secrets/KEY', true],
    ]);
    await expect(saveStagedEdits(staged)).rejects.toThrow(
      'renames entries or deletes secrets, which a profile cannot do',
    );
    await applyPlan(github, plan);
    expect(github.state.rulesets.map(({ name }) => name)).toEqual(['Primary']);
    expect(github.state.secrets).toEqual([]);
  });

  test.each([
    ['secrets/key', { name: 'KEY' }],
    ['secrets', { name: 'KEY' }],
    ['environments/PRODUCTION', { name: 'KEY', environment: 'production' }],
  ])('cannot leave out %s when it deletes a secret of it', async (exclude, secret) => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile], [], {}, { deleted_secrets: [secret] });

    await expect(editStagedApply(files.staged, [{ exclude, excluded: true }])).rejects.toThrow(
      `${exclude} is both excluded and edited`,
    );
  });

  test('has no profile to save edits to when it starts from the repository', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', []);
    await editStagedApply(files.staged, [{ path: ['repository', 'has_wiki'], value: true }]);

    const before = await readFile(files.staged, 'utf8');

    await expect(saveStagedEdits(files.staged)).rejects.toBeInstanceOf(ProfileError);
    expect(await readFile(files.staged, 'utf8')).toBe(before);
    expect(await readFile(files.profile, 'utf8')).toBe(base);
  });

  test('saves a group of settings and a new ruleset to the profile', async () => {
    const files =
      await freshFolderWithProfile(`${base}actions: { allowed_actions: selected, selected_actions: { github_owned_allowed: true } }
`);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const release = { name: 'Release', target: 'tag', enforcement: 'active', bypass_actors: [], rules: [] };
    const edited = await editStagedApply(files.staged, [
      { path: ['actions', 'selected_actions', 'verified_allowed'], value: true },
      { list: 'rulesets', name: 'Release', entry: release },
    ]);

    const saved = await saveStagedEdits(files.staged);
    expect(saved.profile).toEqual(edited.profile);
    expect(saved.sources.rulesets).toEqual({ Main: files.profile, Release: files.profile });
    expect(saved.sources.actions).toMatchObject({ 'selected_actions.verified_allowed': files.profile });
    expect(await readFile(files.staged, 'utf8')).not.toContain('Release');
  });

  test('refuses to save autolinks, or a change between a Pages site and none, and changes neither file', async () => {
    const files = await freshFolderWithProfile(`${base}pages: { build_type: workflow }
`);
    const profileText = await readFile(files.profile, 'utf8');
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ path: ['pages', 'absent'], value: true }]);
    const withoutPages = await readFile(files.staged, 'utf8');

    const saving = saveStagedEdits(files.staged);
    await expect(saving).rejects.toBeInstanceOf(ProfileError);
    await expect(saving).rejects.toThrow('Pages site');
    expect(await readFile(files.staged, 'utf8')).toBe(withoutPages);

    await writeFile(
      files.staged,
      stringify({
        apply_to: 'lunch/app',
        extends: path.basename(files.profile),
        autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example.com/browse/<num>' }],
      }),
    );
    const withAutolinks = await readFile(files.staged, 'utf8');
    await expect(saveStagedEdits(files.staged)).rejects.toBeInstanceOf(ProfileError);
    expect(await readFile(files.staged, 'utf8')).toBe(withAutolinks);
    expect(await readFile(files.profile, 'utf8')).toBe(profileText);
  });

  test('checks the profile only once its exclusions are left out', async () => {
    const files = await freshFolderWithProfile(
      'security: { vulnerability_alerts: true, automated_security_fixes: true }\n',
    );
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);

    const staged = await editStagedApply(files.staged, [
      { path: ['security', 'vulnerability_alerts'], value: false },
      { exclude: 'security.automated_security_fixes', excluded: true },
    ]);
    expect(staged.profile).toEqual({ security: { vulnerability_alerts: false } });
    expect((await resolveStagedApply(files.staged)).profile).toEqual(staged.profile);
  });

  test('refuses an exclusion that leaves nothing out, and knows an environment by any case', async () => {
    const files = await freshFolderWithProfile(`${base}environments: [{ name: Prod }]
`);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const before = await readFile(files.staged, 'utf8');

    // Ruleset names keep their case, so this names no ruleset of the profile.
    const excluding = editStagedApply(files.staged, [{ exclude: 'rulesets/main', excluded: true }]);
    await expect(excluding).rejects.toBeInstanceOf(ProfileError);
    await expect(excluding).rejects.toThrow('sets nothing it names');
    expect(await readFile(files.staged, 'utf8')).toBe(before);

    await editStagedApply(files.staged, [{ exclude: 'environments/Prod', excluded: true }]);
    const again = await editStagedApply(files.staged, [{ exclude: 'environments/prod', excluded: true }]);
    expect(again.exclude).toEqual(['environments/Prod']);
    const included = await editStagedApply(files.staged, [{ exclude: 'environments/PROD', excluded: false }]);
    expect(included.exclude).toEqual([]);
    expect(included.profile.environments?.map((entry) => entry.name)).toEqual(['Prod']);
  });

  test("leaves a change out with its own environment, though its target reads as another's", async () => {
    // The branch policy's target, "Prod: branch main", is also the second environment's name.
    const files = await freshFolderWithProfile(`environments:
  - name: Prod
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }
    branch_policies: [{ name: main }]
  - name: 'Prod: branch main'
`);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const { plan, exclusions } = await planStagedApply(new FakeGitHub(), files.staged);

    expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual([
      'create Prod',
      'create Prod: branch main',
      'create Prod: branch main',
    ]);
    expect(exclusions.map((exclusion) => exclusion.key)).toEqual([
      'environments/Prod',
      'environments/Prod: branch main',
      'environments/Prod',
    ]);
  });

  test('warns when its profile changes so that an exclusion leaves nothing out', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ exclude: 'rulesets/Main', excluded: true }]);
    await writeFile(files.profile, 'repository: { has_wiki: false }\n');

    const warning = 'Excluding rulesets/Main leaves nothing out, since the profile sets nothing it names';
    expect((await resolveStagedApply(files.staged)).warnings).toEqual([warning]);
    expect((await planStagedApply(new FakeGitHub(), files.staged)).plan.warnings).toContainEqual({
      exclusion: 'rulesets/Main',
      message: warning,
    });
  });

  test('names what leaves out every change and field of its plan, each of which then leaves the plan', async () => {
    const files = await freshFolderWithProfile(stringify(profileChangingEverySection));
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ path: ['merge', 'allow_squash_merge'], value: false }]);
    const { plan, exclusions } = await planStagedApply(
      new FakeGitHub(everyWideProfileSettingOfferedAtGitHubDefaults),
      files.staged,
    );

    // Every field of a settings change, and every change to an entry, has its exclusion.
    const entries = new Set(['rulesets', 'environments', 'autolinks', 'pages']);
    for (const [index, change] of plan.changes.entries()) {
      const named = exclusions.filter((exclusion) => exclusion.change === index);
      expect(named.map((exclusion) => exclusion.field)).toEqual(
        entries.has(change.section) ? [null] : change.fields.map((field) => field.field),
      );
    }
    expect(exclusions.filter((exclusion) => exclusion.edited).map((exclusion) => exclusion.key)).toEqual([
      'merge.allow_squash_merge',
    ]);
    expect(exclusions.find((exclusion) => exclusion.key.startsWith('environments/'))?.key).toBe('environments/Prod');

    for (const exclusion of exclusions.filter((each) => !each.edited)) {
      const change = plan.changes[exclusion.change];
      const copy = path.join(directory, `staged-${randomUUID()}.yaml`);
      await writeFile(copy, await readFile(files.staged, 'utf8'));
      await editStagedApply(copy, [{ exclude: exclusion.key, excluded: true }]);
      const left = (
        await planStagedApply(new FakeGitHub(everyWideProfileSettingOfferedAtGitHubDefaults), copy)
      ).plan.changes.filter((other) => other.section === change?.section && other.target.startsWith(change.target));
      expect(
        exclusion.field === null
          ? left
          : left.filter((other) => other.fields.some((field) => field.field === exclusion.field)),
      ).toEqual([]);
    }
  });

  test.each([
    ['shows', (file: string) => resolveStagedApply(file)],
    ['plans', async (file: string) => (await planStagedApply(new FakeGitHub(), file)).staged],
  ])('%s handles a file that changes during its read', async (operation, read) => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [
      { path: ['repository', 'has_wiki'], value: true },
      { exclude: 'repository.delete_branch_on_merge', excluded: true },
    ]);
    await replacedAfterNextRead(
      files.staged,
      `apply_to: lunch/app\nextends: ${path.basename(files.profile)}\nrepository: { has_issues: false }\n`,
    );

    if (operation === 'plans') {
      await expect(read(files.staged)).rejects.toThrow('changed while GitHub was being read');
      return;
    }
    const staged = await read(files.staged);

    expect(staged.exclude).toEqual(['repository.delete_branch_on_merge']);
    expect(staged.profile.repository).toEqual({ has_wiki: true });
  });

  test('edits its file as one read found it, though the file changes meanwhile', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    await editStagedApply(files.staged, [{ exclude: 'repository.delete_branch_on_merge', excluded: true }]);
    await replacedAfterNextRead(
      files.staged,
      `apply_to: lunch/app\nextends: ${path.basename(files.profile)}\nrepository: { has_issues: false }\n`,
    );

    const edited = await editStagedApply(files.staged, [{ path: ['repository', 'has_wiki'], value: true }]);

    expect(edited.exclude).toEqual(['repository.delete_branch_on_merge']);
    expect(edited.profile.repository).toEqual({ has_wiki: true });
    expect(await readFile(files.staged, 'utf8')).toContain('- repository.delete_branch_on_merge');
  });

  test('discards only a staged apply file', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);

    await expect(discardStagedApply(files.profile)).rejects.toBeInstanceOf(ProfileError);
    expect(await readFile(files.profile, 'utf8')).toBe(base);
    await discardStagedApply(files.staged);
    await expect(readFile(files.staged)).rejects.toBeInstanceOf(Error);
  });

  test('leaves the drafts of the profile it starts from out of its plan, and lists them', async () => {
    const files = await freshFolderWithProfile(`${base}  - name: Release
    target: tag
    draft: true
drafts:
  repository: { has_projects: false }
`);
    const staged = await createStagedApply(files.staged, 'lunch/app', [files.profile]);

    expect(staged.drafts).toEqual({
      repository: { has_projects: false },
      rulesets: [{ name: 'Release', target: 'tag', draft: true }],
    });
    expect(staged.sources.drafts.rulesets).toEqual({ Release: files.profile });
    const { plan } = await planStagedApply(new FakeGitHub(), files.staged);
    expect(plan.skipped).toEqual([
      { section: 'repository', target: 'has_projects' },
      { section: 'rulesets', target: 'Release' },
    ]);
    expect(targets(plan.changes)).not.toContain('create Release');
  });

  test('holds no drafts of its own, and cannot exclude the drafts of its profile', async () => {
    const files = await freshFolderWithProfile(base);
    await createStagedApply(files.staged, 'lunch/app', [files.profile]);
    const before = await readFile(files.staged, 'utf8');

    const draftingSetting = editStagedApply(files.staged, [
      { path: ['drafts', 'repository', 'has_wiki'], value: true },
    ]);
    await expect(draftingSetting).rejects.toBeInstanceOf(ProfileError);
    await expect(draftingSetting).rejects.toThrow('cannot hold drafts');
    const draftingEntry = editStagedApply(files.staged, [
      { list: 'rulesets', name: 'Release', entry: { name: 'Release', target: 'tag', draft: true } },
    ]);
    await expect(draftingEntry).rejects.toBeInstanceOf(ProfileError);
    await expect(draftingEntry).rejects.toThrow('cannot hold drafts');
    await expect(editStagedApply(files.staged, [{ exclude: 'drafts', excluded: true }])).rejects.toBeInstanceOf(
      ProfileError,
    );
    expect(await readFile(files.staged, 'utf8')).toBe(before);
  });
});

async function freshFolderWithProfiles(
  profiles: Readonly<Record<string, string>>,
): Promise<{ folder: string; profileFile: (name: string) => string; staged: string }> {
  const folder = path.join(directory, randomUUID());
  const profileFile = (name: string): string => path.join(folder, `${name}.yaml`);
  await mkdir(folder);
  for (const [name, text] of Object.entries(profiles)) {
    await writeFile(profileFile(name), text);
  }
  return { folder, profileFile, staged: path.join(folder, 'staged.yaml') };
}

describe('staged apply from several profiles', () => {
  test('applies them in order, later ones overriding earlier ones, and lists them in extends', async () => {
    const { profileFile, staged: file } = await freshFolderWithProfiles({
      node: 'repository: { has_wiki: false, has_issues: true }\n',
      'npm-package': 'repository: { has_issues: false, delete_branch_on_merge: true }\n',
    });
    const node = profileFile('node');
    const npmPackage = profileFile('npm-package');

    const staged = await createStagedApply(file, 'lunch/app', [node, npmPackage]);

    expect(parse(await readFile(file, 'utf8'))).toEqual({
      apply_to: 'lunch/app',
      extends: ['node.yaml', 'npm-package.yaml'],
    });
    expect(staged.profiles).toEqual([node, npmPackage]);
    expect(staged.chain).toEqual([file, npmPackage, node]);
    expect(staged.profile.repository).toEqual({ has_wiki: false, has_issues: false, delete_branch_on_merge: true });
    expect(staged.sources.repository).toEqual({
      has_wiki: node,
      has_issues: npmPackage,
      delete_branch_on_merge: npmPackage,
    });
    expect(staged.warnings).toEqual([]);
  });

  test('refuses a profile given twice, under any spelling or through a link, and writes no file', async () => {
    const {
      folder,
      profileFile,
      staged: file,
    } = await freshFolderWithProfiles({
      node: 'repository: { has_wiki: false }\n',
    });
    const node = profileFile('node');
    const linked = path.join(folder, 'linked.yaml');
    await symlink(node, linked);

    for (const again of [node, path.join(folder, 'sub', '..', 'node.yaml'), linked]) {
      const starting = createStagedApply(file, 'lunch/app', [node, again]);
      await expect(starting).rejects.toBeInstanceOf(ProfileError);
      await expect(starting).rejects.toThrow(`${await realpath(node)} is given more than once`);
      await expect(readFile(file)).rejects.toBeInstanceOf(Error);
    }
  });

  test('refuses to open a profile named by a network or rooted path, and takes one on a drive', async () => {
    const { staged: file } = await freshFolderWithProfiles({ node: 'repository: { has_wiki: false }\n' });
    for (const named of ['//files/team/node.yaml', String.raw`\\files\team\node.yaml`, '/team/node.yaml']) {
      const refusal = `"${named}" is not a path from this file's folder`;
      for (const key of ['extends', 'assigned_profiles']) {
        await writeFile(file, `apply_to: lunch/app\n${key}: [${JSON.stringify(named)}]\n`);
        await expect(resolveStagedApply(file)).rejects.toThrow(refusal);
      }
      await writeFile(file, `apply_to: lunch/app\nextends: ${JSON.stringify(named)}\n`);
      await expect(resolveStagedApply(file)).rejects.toThrow(refusal);
    }

    await writeFile(file, 'apply_to: lunch/app\nextends: D:/team/node.yaml\n');
    await expect(resolveStagedApply(file)).rejects.toThrow('Cannot read profile');
  });

  test('refuses a hand-written list that names a profile twice', async () => {
    const { staged: file } = await freshFolderWithProfiles({ node: 'repository: { has_wiki: false }\n' });
    await writeFile(file, 'apply_to: lunch/app\nextends: [node.yaml, ./node.yaml]\n');

    await expect(resolveStagedApply(file)).rejects.toThrow('more than once in extends');
  });

  test('says a listed profile builds on a definition for another owner type, rather than that it is applied with it', async () => {
    const { profileFile, staged: file } = await freshFolderWithProfiles({
      plain: 'repository: { has_wiki: false }\n',
      team: 'kind: ruleset\nowner_type: organization\nrulesets: [{ name: Main }]\n',
      personal: 'owner_type: user\nreferences: { rulesets: [team.yaml] }\nrepository: { has_projects: false }\n',
    });

    await expect(createStagedApply(file, 'lunch/app', [profileFile('plain'), profileFile('personal')])).rejects.toThrow(
      `but it builds on ${profileFile('team')}`,
    );
  });

  test('warns when a later profile removes what an earlier one adds', async () => {
    const { profileFile, staged: file } = await freshFolderWithProfiles({
      protected: 'rulesets: [{ name: Main }]\npages: { build_type: workflow }\n',
      loose: 'rulesets: [{ name: Main, absent: true }]\npages: { absent: true }\n',
    });

    const layered = await createStagedApply(file, 'lunch/app', [profileFile('protected'), profileFile('loose')]);
    const warning =
      'loose.yaml removes the ruleset "Main" that protected.yaml adds, since later profiles override earlier ones';
    const pagesWarning =
      'loose.yaml removes the Pages site that protected.yaml sets up, since later profiles override earlier ones';
    expect(layered.warnings).toEqual([warning, pagesWarning]);
    const { plan } = await planStagedApply(new FakeGitHub(), file);
    expect(plan.warnings).toContainEqual({ section: 'rulesets', key: 'Main', message: warning });
    expect(plan.warnings).toContainEqual({ section: 'pages', message: pagesWarning });
  });

  test('has no one profile to save edits to', async () => {
    const { profileFile, staged: file } = await freshFolderWithProfiles({
      node: 'repository: { has_wiki: false }\n',
      docs: 'repository: { has_issues: true }\n',
    });
    await createStagedApply(file, 'lunch/app', [profileFile('node'), profileFile('docs')]);
    await editStagedApply(file, [{ path: ['repository', 'has_projects'], value: false }]);
    const before = await readFile(file, 'utf8');

    const saving = saveStagedEdits(file);
    await expect(saving).rejects.toBeInstanceOf(ProfileError);
    await expect(saving).rejects.toThrow('starts from 2 profiles');
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(await readFile(profileFile('node'), 'utf8')).toBe('repository: { has_wiki: false }\n');
  });
});
