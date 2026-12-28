import { chmod, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

import { ProfileError } from '../../src/profiles/profile-error.js';
import {
  editProfile,
  listProfiles,
  parseProfile,
  resolveProfile,
  resolveProfilesTogether,
  stringifyProfile,
} from '../../src/profiles/profile.js';
import {
  commitPairs,
  draftSettings,
  mergeFields,
  mergeSettingsProblems,
  profile,
  type Profile,
  listSections,
} from '../../src/profiles/schema.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write } = await temporaryFolder();

async function loadProfile(file: string): Promise<Profile> {
  return (await resolveProfile(file)).profile;
}

async function loadTogether(...files: string[]): Promise<Profile> {
  return (await resolveProfilesTogether(files)).profile;
}

describe('the profile that applies', () => {
  test.each(['code_scanning_default_setup', 'code_quality_setup'] as const)(
    'checks the Actions requirement for %s on profiles applied together and leaves drafts out',
    async (setup) => {
      const base = await write(`${setup}-base.yaml`, 'actions: { enabled: false }\n');
      const file = await write(`${setup}-override.yaml`, `security: { ${setup}: { state: configured } }\n`);
      const enables = await write(`${setup}-enables.yaml`, 'actions: { enabled: true }\n');

      await expect(resolveProfilesTogether([base, file])).rejects.toThrow('Enable Actions');
      await expect(loadTogether(base, file, enables)).resolves.toMatchObject({ actions: { enabled: true } });
      await expect(
        parseProfile(`actions: { enabled: false }\nsecurity: { ${setup}: { state: configured } }`, directory),
      ).rejects.toThrow(`security.${setup}.state`);
      await expect(parseProfile(`security: { ${setup}: { state: configured } }`, directory)).resolves.toMatchObject({
        profile: { security: { [setup]: { state: 'configured' } } },
      });
      await expect(
        parseProfile(
          `actions: { enabled: false }\ndrafts: { security: { ${setup}: { state: configured } } }`,
          directory,
        ),
      ).resolves.toMatchObject({ drafts: { security: { [setup]: { state: 'configured' } } } });
    },
  );

  test('lays a later profile over an earlier one applied with it', async () => {
    const base = await write(
      'base.yaml',
      `
repository: { has_wiki: false, delete_branch_on_merge: true }
actions: { allowed_actions: selected, selected_actions: { github_owned_allowed: true } }
rulesets:
  - name: Keep
    rules: [{ type: deletion }]
  - name: Replace
    rules: [{ type: creation }]
  - name: Drop
    rules: [{ type: non_fast_forward }]
`,
    );
    const file = await write(
      'app.yaml',
      `
repository: { has_wiki: true }
actions: { selected_actions: { patterns_allowed: ['oven-sh/*'] } }
rulesets:
  - name: Replace
    enforcement: evaluate
  - name: Drop
    absent: true
  - name: Add
`,
    );

    const profile = await loadTogether(base, file);

    expect(profile.repository).toEqual({ has_wiki: true, delete_branch_on_merge: true });
    expect(profile.actions).toEqual({
      allowed_actions: 'selected',
      selected_actions: { github_owned_allowed: true, patterns_allowed: ['oven-sh/*'] },
    });
    expect(profile.rulesets?.map((entry) => ('absent' in entry ? `-${entry.name}` : entry.name))).toEqual([
      'Keep',
      'Replace',
      '-Drop',
      'Add',
    ]);
    // A ruleset in the later profile replaces the earlier one whole; its rules do not carry over.
    expect(profile.rulesets?.[1]).toEqual({ name: 'Replace', enforcement: 'evaluate' });
  });

  test('refuses a profile that names another to extend, rather than applying it without that one', async () => {
    await write('extended.yaml', 'merge: { allow_rebase_merge: true }\n');
    const file = await write('extending.yaml', 'extends: extended.yaml\nrepository: { has_wiki: false }\n');

    const loading = loadProfile(file);
    await expect(loading).rejects.toBeInstanceOf(ProfileError);
    await expect(loading).rejects.toMatchObject({ problems: [{ file, path: ['extends'] }] });
    await expect(loading).rejects.toThrow('A profile cannot extend another');
    await expect(parseProfile('extends: extended.yaml\n', directory)).rejects.toThrow(
      'A profile cannot extend another',
    );
  });

  test('ignores unknown keys without managing their values', async () => {
    const file = await write('typo.yaml', 'repository: { delete_branch_on_marge: true }\n');

    expect((await loadProfile(file)).repository).toEqual({});
  });

  test.each([
    {
      section: 'autolinks',
      base: '[{ key_prefix: TASK-, url_template: "https://old/<num>" }]',
      override: '[{ key_prefix: TASK-, url_template: "https://new/<num>" }, { key_prefix: TASK-, absent: true }]',
      duplicate: 'Autolink "TASK-"',
    },
    {
      section: 'rulesets',
      base: '[{ name: Main, target: branch }]',
      override: '[{ name: Main, target: tag }, { name: Main, target: push }]',
      duplicate: 'Ruleset "Main"',
    },
    {
      section: 'environments',
      base: '[{ name: npm }]',
      override: '[{ name: npm, wait_timer: 5 }, { name: NPM, wait_timer: 10 }]',
      duplicate: 'Environment "NPM"',
    },
    {
      section: 'labels',
      base: '[{ name: bug }]',
      override: '[{ name: bug, color: d73a4a }, { name: BUG, absent: true }]',
      duplicate: 'Label "BUG"',
    },
  ])('rejects duplicate $section in a later profile before merging', async ({ section, base, override, duplicate }) => {
    const earlier = await write(`${section}-duplicate-base.yaml`, `${section}: ${base}\n`);
    const file = await write(`${section}-duplicate-own.yaml`, `${section}: ${override}\n`);

    const loading = loadTogether(earlier, file);
    await expect(loading).rejects.toBeInstanceOf(ProfileError);
    await expect(loading).rejects.toThrow(`${file} is not a valid profile:`);
    await expect(loading).rejects.toThrow(`${duplicate} appears more than once`);
  });

  test('points at the prefix of a repeated autolink, by its place in the file', async () => {
    const file = await write(
      'autolinks-duplicate.yaml',
      'autolinks: [{ key_prefix: T-, draft: true }, { key_prefix: A-, url_template: "https://x.y/<num>" }, { key_prefix: A-, url_template: "https://x.z/<num>" }]\n',
    );
    await expect(loadProfile(file)).rejects.toMatchObject({
      problems: [{ file, path: ['autolinks', 2, 'key_prefix'] }],
    });
  });

  test('points at the file an entry comes from, and its place in that file', async () => {
    const earlier = await write(
      'conflict-base.yaml',
      'labels: [{ name: wip, draft: true }, { name: bug, renamed_from: [defect] }]\n',
    );
    const file = await write(
      'conflict-own.yaml',
      'labels: [{ name: soon, draft: true }, { name: docs, renamed_from: [bug] }, { name: defect }]\n',
    );

    const loading = loadTogether(earlier, file);
    await expect(loading).rejects.toMatchObject({
      problems: [
        { file: earlier, path: ['labels', 1, 'renamed_from', 0] },
        { file, path: ['labels', 1, 'renamed_from', 0] },
      ],
    });
    await expect(loading).rejects.toThrow(`→ at labels[1].renamed_from[0] in ${earlier}`);
  });

  test('rejects deployment patterns without custom branch policies', async () => {
    const file = await write(
      'patterns.yaml',
      "environments: [{ name: npm, branch_policies: [{ name: 'v*', type: tag }] }]\n",
    );

    await expect(loadProfile(file)).rejects.toThrow('branch_policies needs deployment_branch_policy');
  });

  test('rejects a deployment pattern listed twice', async () => {
    const file = await write(
      'patterns-twice.yaml',
      'environments: [{ name: npm, deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, branch_policies: [{ name: main }, { name: main, type: branch }] }]\n',
    );

    await expect(loadProfile(file)).rejects.toThrow('Pattern "branch main" appears more than once');
  });

  test('keeps a custom property named absent when a later profile sets another', async () => {
    const earlier = await write('property-absent.yaml', 'custom_properties: { absent: x, team: a }\n');
    const file = await write('property-team.yaml', 'custom_properties: { team: b }\n');

    expect((await loadTogether(earlier, file)).custom_properties).toEqual({ absent: 'x', team: 'b' });
  });

  test('replaces an earlier environment whose name differs only in case', async () => {
    const earlier = await write('environment-base.yaml', 'environments: [{ name: npm, wait_timer: 5 }]\n');
    const file = await write('environment-override.yaml', 'environments: [{ name: NPM, wait_timer: 10 }]\n');

    expect((await loadTogether(earlier, file)).environments).toEqual([{ name: 'NPM', wait_timer: 10 }]);
  });

  test('names the field that fails in a ruleset, environment, autolink or Pages entry', async () => {
    const problems = {
      'rulesets: [{ name: Main, enforcement: on }]':
        'expected one of "active"|"evaluate"|"disabled"\n  → at rulesets[0].enforcement',
      'environments: [{ name: npm, wait_timer: soon }]':
        'expected number, received string\n  → at environments[0].wait_timer',
      'pages: { build_type: sometimes }': 'expected one of "legacy"|"workflow"\n  → at pages.build_type',
      'rulesets: [{ name: Main, absent: false }]': 'absent is true or left out\n  → at rulesets[0].absent',
      'rulesets: [{ name: Main, draft: false }]': 'draft is true or left out\n  → at rulesets[0].draft',
    };
    for (const [text, problem] of Object.entries(problems)) {
      const file = await write('entry-field.yaml', `${text}\n`);
      await expect(loadProfile(file)).rejects.toThrow(problem);
    }
  });

  test.each([
    'rulesets: [{ name: "a\\u200Bb" }]',
    'rulesets: [{ name: "a\\u200Bb", absent: true }]',
    'rulesets: [{ name: "a\\u200Bb", draft: true }]',
    'actions_policies: [{ name: "a\\u200Bb" }]',
    'environments: [{ name: "a\\u200Bb" }]',
    'autolinks: [{ key_prefix: "a\\u200Bb", url_template: "https://example.com/<num>" }]',
    'labels: [{ name: "a\\u200Bb" }]',
    'labels: [{ name: bug, renamed_from: ["a\\u200Bb"] }]',
  ])('refuses a name with an invisible character: %s', async (text) => {
    await expect(loadProfile(await write('hidden-name.yaml', `${text}\n`))).rejects.toThrow(
      String.raw`A name can't hold a control or invisible character, as this one holds \u200b`,
    );
  });

  test.each(['environments: [{ name: .. }]', 'labels: [{ name: . }]', 'labels: [{ name: bug, renamed_from: [..] }]'])(
    'refuses a name that a request would read as a folder: %s',
    async (text) => {
      await expect(loadProfile(await write('dots-name.yaml', `${text}\n`))).rejects.toThrow(
        "GitHub's API has no address for the name",
      );
    },
  );

  test('takes a label with joined emoji, and names of more dots', async () => {
    const file = await write(
      'emoji.yaml',
      'labels: [{ name: 👩‍💻 code }, { name: می‌خواهم }, { name: ... }]\nrulesets: [{ name: .. }]\n',
    );
    expect((await loadProfile(file)).labels?.map(({ name }) => name)).toEqual(['👩‍💻 code', 'می‌خواهم', '...']);
  });

  test('says each problem on its own lines, whatever the file holds', async () => {
    const file = await write('odd-key.yaml', 'references: { "a\\nb\\u001B": [] }\n');
    await expect(loadProfile(file)).rejects.toThrow(String.raw`Unrecognized key: "a\nb\u001b"`);
    await expect(loadProfile(`${file}\nb`)).rejects.toThrow(String.raw`odd-key.yaml\nb`);
  });

  test('rejects a custom property name GitHub does not allow, such as one with a dot', async () => {
    const file = await write('property-dot.yaml', 'custom_properties: { "team.name": platform }\n');
    const resolving = resolveProfile(file);
    await expect(resolving).rejects.toBeInstanceOf(ProfileError);
    await expect(resolving).rejects.toThrow('A custom property name is 1 to 75 letters, digits, _, -, $ or #');
  });

  test('checks the rule parameters GitHub documents, and leaves other parameters and rule types open', async () => {
    const empty = await write(
      'no-pull-request-merge.yaml',
      'rulesets: [{ name: Main, rules: [{ type: pull_request, parameters: { allowed_merge_methods: [] } }] }]\n',
    );
    await expect(loadProfile(empty)).rejects.toThrow(
      'allowed_merge_methods needs at least one merge method\n  → at rulesets[0].rules[0].parameters.allowed_merge_methods',
    );
    const paths = (rules: unknown[]): string[] =>
      (profile.safeParse({ rulesets: [{ name: 'Main', rules }] }).error?.issues ?? []).map((issue) =>
        issue.path.join('.'),
      );
    expect(
      paths([
        { type: 'pull_request', parameters: { allowed_merge_methods: ['fast_forward'] } },
        { type: 'pull_request', parameters: { required_approving_review_count: 11 } },
        { type: 'merge_queue', parameters: { merge_method: 'squash' } },
        { type: 'branch_name_pattern', parameters: { operator: 'matches' } },
        { type: 'max_file_size', parameters: { max_file_size: 0 } },
      ]),
    ).toEqual([
      'rulesets.0.rules.0.parameters.allowed_merge_methods.0',
      'rulesets.0.rules.1.parameters.required_approving_review_count',
      'rulesets.0.rules.2.parameters.merge_method',
      'rulesets.0.rules.3.parameters.operator',
      'rulesets.0.rules.4.parameters.max_file_size',
    ]);
    expect(
      paths([
        { type: 'pull_request', parameters: { allowed_merge_methods: ['squash'], required_reviewers: [] } },
        { type: 'required_status_checks', parameters: { required_status_checks: [] } },
        { type: 'made_up', parameters: { allowed_merge_methods: [] } },
        { type: 'constructor' },
      ]),
    ).toEqual([]);
  });

  test('accepts exactly the commit title and message pairs the settings page offers', () => {
    const accepted = commitPairs.flatMap(({ title, message }) =>
      mergeFields[title].options.flatMap((titleValue) =>
        mergeFields[message].options
          .filter(
            (messageValue) => mergeSettingsProblems({ [title]: titleValue, [message]: messageValue }).length === 0,
          )
          .map((messageValue) => `${title}=${titleValue} ${messageValue}`),
      ),
    );

    expect(accepted).toEqual([
      'merge_commit_title=PR_TITLE PR_BODY',
      'merge_commit_title=PR_TITLE BLANK',
      'merge_commit_title=MERGE_MESSAGE PR_TITLE',
      'squash_merge_commit_title=PR_TITLE PR_BODY',
      'squash_merge_commit_title=PR_TITLE COMMIT_MESSAGES',
      'squash_merge_commit_title=PR_TITLE BLANK',
      'squash_merge_commit_title=COMMIT_OR_PR_TITLE COMMIT_MESSAGES',
    ]);
  });

  test('rejects a merge commit title and message pair that GitHub does not offer', async () => {
    const file = await write(
      'pair.yaml',
      'merge: { merge_commit_title: MERGE_MESSAGE, merge_commit_message: PR_BODY }\n',
    );

    await expect(loadProfile(file)).rejects.toThrow(
      'GitHub does not allow merge_commit_title: MERGE_MESSAGE with merge_commit_message: PR_BODY',
    );
  });

  test('loads the example profiles', async () => {
    const examples = path.join(import.meta.dirname, '../../../../examples');
    const profile = await loadTogether(path.join(examples, 'base.yaml'), path.join(examples, 'repotted.yaml'));

    expect(profile.merge).toEqual({ allow_merge_commit: false, allow_squash_merge: false, allow_rebase_merge: true });
    expect(profile.rulesets?.map((entry) => entry.name)).toContain('Main: Require Status Checks');
  });
});

describe('parseProfile', () => {
  test('round-trips through YAML', async () => {
    const { profile } = await parseProfile(
      'merge: { allow_rebase_merge: true, allow_squash_merge: false }\n',
      directory,
    );

    expect(profile).toEqual({ merge: { allow_rebase_merge: true, allow_squash_merge: false } });
    expect((await parseProfile(stringifyProfile(profile), directory)).profile).toEqual(profile);
  });
});

describe('resolveProfilesTogether', () => {
  test('validates the merged profile, so an earlier profile may need what a later one adds', async () => {
    const allOff = await write(
      'all-off.yaml',
      'merge: { allow_merge_commit: false, allow_squash_merge: false, allow_rebase_merge: false }\n',
    );
    const rebase = await write('rebase-on.yaml', 'merge: { allow_rebase_merge: true }\n');

    await expect(resolveProfile(allOff)).rejects.toThrow(ProfileError);
    expect((await loadTogether(allOff, rebase)).merge?.allow_rebase_merge).toBe(true);
  });

  test('names the file that sets each value, so the app can tell own values from earlier ones', async () => {
    const folder = path.join(directory, 'sources');
    await mkdir(folder);
    const base = path.join(folder, 'base.yaml');
    const own = path.join(folder, 'own.yaml');
    await writeFile(
      base,
      `
repository: { has_wiki: false, has_issues: true }
actions: { enabled: true, selected_actions: { verified_allowed: true } }
rulesets: [{ name: Keep }, { name: Replace }]
environments: [{ name: npm }]
`,
    );
    await writeFile(
      own,
      `
repository: { has_wiki: true }
actions: { selected_actions: { github_owned_allowed: true } }
rulesets: [{ name: Replace, enforcement: evaluate }]
environments: [{ name: NPM, wait_timer: 5 }]
`,
    );

    const resolved = await resolveProfilesTogether([base, own]);

    expect(resolved.chain).toEqual([own, base]);
    expect(resolved.sources).toEqual({
      repository: { has_wiki: own, has_issues: base },
      merge: {},
      actions: {
        enabled: base,
        'selected_actions.verified_allowed': base,
        'selected_actions.github_owned_allowed': own,
      },
      security: {},
      custom_properties: {},
      pages: {},
      actions_policies: {},
      autolinks: {},
      rulesets: { Keep: base, Replace: own },
      environments: { NPM: own },
      variables: {},
      secrets: {},
      labels: {},
      drafts: {
        repository: {},
        merge: {},
        actions: {},
        security: {},
        custom_properties: {},
        pages: {},
        actions_policies: {},
        autolinks: {},
        rulesets: {},
        environments: {},
        variables: {},
        secrets: {},
        labels: {},
        unset: {},
      },
    });
  });
});

describe('editProfile', () => {
  test('changes settings and keeps the rest of the file, comments included', async () => {
    const file = await write(
      'edit.yaml',
      '# Shared with the team\nrepository: { has_wiki: false } # wiki lives elsewhere\nmerge:\n  allow_rebase_merge: true\n',
    );

    const resolved = await editProfile(file, [
      { path: ['repository', 'has_issues'], value: true },
      { path: ['merge', 'allow_rebase_merge'], value: undefined },
      { path: ['actions', 'selected_actions', 'verified_allowed'], value: false },
    ]);

    expect(await readFile(file, 'utf8')).toBe(
      '# Shared with the team\nrepository: { has_wiki: false, has_issues: true } # wiki lives elsewhere\nactions:\n  selected_actions:\n    verified_allowed: false\n',
    );
    expect(resolved.profile.repository).toEqual({ has_wiki: false, has_issues: true });
    expect(resolved.sources.repository['has_issues']).toBe(file);
  });

  test('sets bypass actor IDs that GitHub ignores to the ones it keeps whenever the profile is saved', async () => {
    const file = await write(
      'edit-bypass-ids.yaml',
      [
        'rulesets:',
        '  - name: Main',
        '    bypass_actors:',
        '      - { actor_id: 7, actor_type: OrganizationAdmin, bypass_mode: always }',
        '      - { actor_id: 4, actor_type: DeployKey, bypass_mode: always }',
        '      - { actor_id: 5, actor_type: RepositoryRole, bypass_mode: always }',
        '',
      ].join('\n'),
    );

    const resolved = await editProfile(file, [{ path: ['repository', 'has_wiki'], value: false }]);

    expect(await readFile(file, 'utf8')).toBe(
      [
        'rulesets:',
        '  - name: Main',
        '    bypass_actors:',
        '      - { actor_id: 1, actor_type: OrganizationAdmin, bypass_mode: always }',
        '      - { actor_id: null, actor_type: DeployKey, bypass_mode: always }',
        '      - { actor_id: 5, actor_type: RepositoryRole, bypass_mode: always }',
        'repository:',
        '  has_wiki: false',
        '',
      ].join('\n'),
    );
    expect(resolved.profile.rulesets?.[0]).toMatchObject({
      bypass_actors: [{ actor_id: 1 }, { actor_id: null }, { actor_id: 5 }],
    });
  });

  test('keeps comments and block style when it sets ignored bypass actor IDs, in drafts too', async () => {
    const file = await write(
      'edit-bypass-ids-block.yaml',
      [
        'rulesets:',
        '  - name: Main',
        '    bypass_actors:',
        '      - actor_id: 7 # written by hand',
        '        actor_type: OrganizationAdmin',
        '        bypass_mode: always',
        '      - actor_id: !!int 4',
        '        actor_type: DeployKey',
        '        bypass_mode: always',
        '  - name: Later',
        '    draft: true',
        '    bypass_actors:',
        '      - { actor_id: 9, actor_type: EnterpriseOwner, bypass_mode: always }',
        '',
      ].join('\n'),
    );

    await editProfile(file, [{ path: ['repository', 'has_wiki'], value: false }]);
    await editProfile(file, [{ path: ['repository', 'has_wiki'], value: true }]);

    expect(await readFile(file, 'utf8')).toBe(
      [
        'rulesets:',
        '  - name: Main',
        '    bypass_actors:',
        '      - actor_id: 1 # written by hand',
        '        actor_type: OrganizationAdmin',
        '        bypass_mode: always',
        '      - actor_id: null',
        '        actor_type: DeployKey',
        '        bypass_mode: always',
        '  - name: Later',
        '    draft: true',
        '    bypass_actors:',
        '      - { actor_id: 1, actor_type: EnterpriseOwner, bypass_mode: always }',
        'repository:',
        '  has_wiki: true',
        '',
      ].join('\n'),
    );
  });

  test('leaves the file as it was when the result is not a valid profile', async () => {
    const text = 'merge: { allow_merge_commit: false, allow_squash_merge: false }\n';
    const file = await write('edit-invalid.yaml', text);

    await expect(editProfile(file, [{ path: ['merge', 'allow_rebase_merge'], value: false }])).rejects.toThrow(
      'Every merge method is off',
    );
    await expect(editProfile(file, [{ path: ['repository', 'has_wiki'], value: 'no' }])).rejects.toBeInstanceOf(
      ProfileError,
    );
    expect(await readFile(file, 'utf8')).toBe(text);
  });

  test('edits only repository, merge and actions settings', async () => {
    const file = await write('edit-rulesets.yaml', 'rulesets: [{ name: Keep }]\n');

    for (const key of [
      ['rulesets', '0'],
      ['repository', 'has_wiki', 'x'],
      ['repository', 'has_wikki'],
    ]) {
      await expect(editProfile(file, [{ path: key, value: true }])).rejects.toThrow('Cannot edit');
    }
  });

  test('rejects a setting edited twice, since only one value can win', async () => {
    const file = await write('edit-twice.yaml', 'merge: { allow_rebase_merge: true }\n');

    await expect(
      editProfile(file, [
        { path: ['repository', 'has_wiki'], value: true },
        { path: ['repository', 'has_wiki'], value: undefined },
      ]),
    ).rejects.toThrow('more than once');
  });

  test('removing a setting the file does not name changes nothing', async () => {
    const text = 'repository: { has_wiki: false }\nmerge: {}\n';
    const file = await write('edit-unset-missing.yaml', text);

    await editProfile(file, [
      { path: ['actions', 'selected_actions', 'verified_allowed'], value: undefined },
      { path: ['merge', 'allow_rebase_merge'], value: undefined },
    ]);

    expect(await readFile(file, 'utf8')).toBe(text);
  });

  test('writes, replaces and drops rulesets and environments by name, and keeps the rest and its comments', async () => {
    const file = await write(
      'entries.yaml',
      [
        'rulesets:',
        '  # Kept as it is',
        '  - name: First',
        '    enforcement: active',
        '  - name: Second',
        '    target: tag # tags only',
        '    enforcement: evaluate # for now',
        '    bypass_actors: []',
        'environments:',
        '  - name: staging',
        '    wait_timer: 1',
        '',
      ].join('\n'),
    );

    const resolved = await editProfile(file, [
      { list: 'rulesets', name: 'Second', entry: { name: 'Second', target: 'tag', enforcement: 'disabled' } },
      { list: 'rulesets', name: 'Third', entry: { name: 'Third', rules: [{ type: 'deletion' }] } },
      { list: 'environments', name: 'Staging', entry: undefined },
      { list: 'environments', name: 'production', entry: { name: 'production', wait_timer: 10 } },
    ]);

    expect(await readFile(file, 'utf8')).toBe(
      [
        'rulesets:',
        '  # Kept as it is',
        '  - name: First',
        '    enforcement: active',
        '  - name: Second',
        '    target: tag # tags only',
        '    enforcement: disabled # for now',
        '  - name: Third',
        '    rules:',
        '      - type: deletion',
        'environments:',
        '  - name: production',
        '    wait_timer: 10',
        '',
      ].join('\n'),
    );
    expect(resolved.profile.environments).toEqual([{ name: 'production', wait_timer: 10 }]);
    expect(resolved.sources.environments['production']).toBe(file);

    // Dropping the last entry takes the empty list out too.
    const dropped = await editProfile(file, [{ list: 'environments', name: 'PRODUCTION', entry: undefined }]);
    expect(await readFile(file, 'utf8')).not.toContain('environments');
    expect(dropped.profile.environments).toBeUndefined();
  });

  test('writes the first entry of a list written as empty as a block, not on one line', async () => {
    const file = await write('empty-lists.yaml', 'labels: []\nrulesets: []\n');

    await editProfile(file, [{ list: 'labels', name: 'bug', entry: { name: 'bug', color: 'd73a4a' } }]);

    expect(await readFile(file, 'utf8')).toBe('labels:\n  - name: bug\n    color: d73a4a\nrulesets: []\n');
  });

  test('renames an entry in place, and keeps the comments of rules it still holds', async () => {
    const file = await write(
      'entries-rename.yaml',
      [
        'rulesets:',
        '  - name: A',
        '  - name: B # the main one',
        '    rules:',
        '      - type: deletion # never',
        '      - type: pull_request # reviews',
        '        parameters:',
        '          required_approving_review_count: 1 # one',
        '  - name: C',
        'environments:',
        '  - name: staging # shared',
        '    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }',
        '    branch_policies:',
        '      - name: v* # releases',
        '        type: tag',
        '      - name: nightly-* # nightly builds',
        '        type: tag',
        '',
      ].join('\n'),
    );

    await editProfile(file, [
      {
        list: 'rulesets',
        name: 'B',
        entry: {
          name: 'B2',
          rules: [
            { type: 'pull_request', parameters: { required_approving_review_count: 2 } },
            { type: 'non_fast_forward' },
          ],
        },
      },
      {
        list: 'environments',
        name: 'staging',
        entry: {
          name: 'Staging',
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
          branch_policies: [{ name: 'nightly-*', type: 'tag' }],
        },
      },
    ]);

    expect(await readFile(file, 'utf8')).toBe(
      [
        'rulesets:',
        '  - name: A',
        '  - name: B2 # the main one',
        '    rules:',
        '      - type: pull_request # reviews',
        '        parameters:',
        '          required_approving_review_count: 2 # one',
        '      - type: non_fast_forward',
        '  - name: C',
        'environments:',
        '  - name: Staging # shared',
        '    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }',
        '    branch_policies:',
        '      - name: nightly-* # nightly builds',
        '        type: tag',
        '',
      ].join('\n'),
    );
  });

  test('rejects an entry edited twice, renamed to a taken name, shared by an alias, or not valid', async () => {
    const text = 'rulesets: [{ name: Main }, { name: Other }]\n';
    const file = await write('entries-invalid.yaml', text);

    const shared = await write(
      'entries-alias.yaml',
      'rulesets:\n  - { name: A, bypass_actors: &admins [] }\n  - { name: B, bypass_actors: *admins }\n',
    );

    await expect(
      editProfile(file, [
        { list: 'environments', name: 'Staging', entry: undefined },
        { list: 'environments', name: 'staging', entry: { name: 'staging' } },
      ]),
    ).rejects.toThrow('more than once');
    await expect(editProfile(file, [{ list: 'rulesets', name: 'Main', entry: { name: 'Other' } }])).rejects.toThrow(
      'already has a ruleset named Other',
    );
    const policies = await write('policies-taken.yaml', 'actions_policies: [{ name: Release }, { name: Quality }]\n');
    await expect(
      editProfile(policies, [{ list: 'actions_policies', name: 'Release', entry: { name: 'Quality' } }]),
    ).rejects.toThrow('already has an Actions policy named Quality');
    await expect(editProfile(shared, [{ list: 'rulesets', name: 'A', entry: { name: 'A' } }])).rejects.toThrow(
      'anchors and aliases',
    );
    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Main', entry: { name: 'Main', enforcement: 'sometimes' } }]),
    ).rejects.toBeInstanceOf(ProfileError);
    expect(await readFile(file, 'utf8')).toBe(text);
  });

  test('refuses a setting that shares its value, or part of it, with another through YAML anchors', async () => {
    const text = [
      'repository: { has_wiki: &off false, has_projects: *off, has_issues: &unused true }',
      'merge: &merging { allow_squash_merge: true }',
      'drafts: { merge: *merging }',
      '',
    ].join('\n');
    const file = await write('settings-alias.yaml', text);

    for (const edit of [
      { path: ['repository', 'has_wiki'], value: true },
      { path: ['repository', 'has_wiki'], value: undefined },
      { path: ['repository'], value: undefined },
      { path: ['merge', 'allow_squash_merge'], value: false },
      { path: ['drafts', 'merge', 'allow_merge_commit'], value: true },
      { path: ['drafts', 'merge', 'allow_squash_merge'], value: undefined },
    ]) {
      await expect(editProfile(file, [edit])).rejects.toThrow(
        `Cannot edit ${edit.path.join('.')}: the file shares it, or part of it, with another setting through YAML anchors and aliases`,
      );
    }
    expect(await readFile(file, 'utf8')).toBe(text);

    const { profile: edited } = await editProfile(file, [
      { path: ['repository', 'has_projects'], value: true },
      { path: ['repository', 'has_issues'], value: false },
    ]);
    expect(edited.repository).toEqual({ has_wiki: false, has_projects: true, has_issues: false });
  });

  test('leaves a setting GitHub ignores where another copies it through a YAML alias', async () => {
    const file = await write(
      'ignored-alias.yaml',
      [
        'actions:',
        '  allowed_actions: all',
        '  selected_actions: { verified_allowed: &yes true }',
        'repository: { has_wiki: *yes }',
        '',
      ].join('\n'),
    );

    await editProfile(file, [{ path: ['repository', 'has_issues'], value: true }]);

    expect((await loadProfile(file)).repository).toEqual({ has_wiki: true, has_issues: true });
  });

  test.each([
    ["isn't indented", 'rulesets:\n# The main one\n- name: Main\n  rules:\n  - type: deletion\n'],
    ['is', 'rulesets:\n  # The main one\n  - name: Main\n    rules:\n      - type: deletion\n'],
  ])('keeps the lines of a list that %s', async (_how, list) => {
    const file = await write('list-indentation.yaml', `repository:\n  has_wiki: false\n${list}`);

    await editProfile(file, [{ path: ['repository', 'has_wiki'], value: true }]);

    expect(await readFile(file, 'utf8')).toBe(`repository:\n  has_wiki: true\n${list}`);
  });

  test('keeps Windows line endings, the indent width and the file mode', async () => {
    const file = await write('edit-layout.yaml', 'repository:\r\n    has_wiki: false\r\n');
    await chmod(file, 0o664);

    await editProfile(file, [{ path: ['repository', 'has_issues'], value: true }]);

    expect(await readFile(file, 'utf8')).toBe('repository:\r\n    has_wiki: false\r\n    has_issues: true\r\n');
    expect((await stat(file)).mode & 0o777).toBe(0o664);
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('listProfiles', () => {
  test('lists the YAML files in a folder by name, with why one cannot be used', async () => {
    const folder = path.join(directory, 'listing');
    await mkdir(folder);
    await writeFile(path.join(folder, 'base.yaml'), 'repository: { has_wiki: false }\n');
    await writeFile(path.join(folder, 'app.yml'), 'merge: { allow_rebase_merge: true }\n');
    await writeFile(path.join(folder, 'broken.yaml'), 'repository: { has_wiki: broken }\n');
    await writeFile(path.join(folder, 'notes.md'), '# not a profile\n');

    const listings = await listProfiles(folder);

    expect(listings.map(({ name, folder: sub }) => [name, sub])).toEqual([
      ['app', ''],
      ['base', ''],
      ['broken', ''],
    ]);
    expect(listings.map((listing) => listing.problem === null)).toEqual([true, true, false]);
    expect(listings[2]?.problem).toContain('has_wiki');
  });

  test('lists subfolders after the folder, leaving out hidden and linked ones', async () => {
    const folder = path.join(directory, 'nested');
    await mkdir(path.join(folder, 'team', 'apps'), { recursive: true });
    await mkdir(path.join(folder, '.git'));
    await writeFile(path.join(folder, 'base.yaml'), 'repository: { has_wiki: false }\n');
    await writeFile(path.join(folder, 'team', 'oss.yaml'), 'merge: { allow_rebase_merge: true }\n');
    await writeFile(path.join(folder, 'team', 'apps', 'web.yaml'), 'labels: [{ name: bug }]\n');
    await writeFile(path.join(folder, '.git', 'hidden.yaml'), '');
    await symlink(path.join(folder, 'team'), path.join(folder, 'linked'));

    const listings = await listProfiles(folder);

    expect(listings.map(({ folder: sub, name }) => [sub, name])).toEqual([
      ['', 'base'],
      ['team', 'oss'],
      ['team/apps', 'web'],
    ]);
    expect(listings.every((listing) => listing.problem === null)).toBe(true);
  });

  test('reports real paths, matching the chain that resolveProfile reports for the same file', async () => {
    const folder = path.join(directory, 'real-paths');
    await mkdir(folder);
    await writeFile(path.join(folder, 'app.yml'), 'repository: { has_wiki: false }\n');
    const linked = path.join(directory, 'real-paths-link');
    await symlink(folder, linked);

    const [app] = await listProfiles(linked);

    expect(app?.file).toBe(path.join(folder, 'app.yml'));
    expect((await resolveProfile(path.join(linked, 'app.yml'))).chain[0]).toBe(app?.file);
  });
});

describe('drafts', () => {
  test('stay out of the profile that applies, and their problems are warnings', async () => {
    const file = await write(
      'drafts.yaml',
      `
repository: { has_wiki: false }
rulesets:
  - name: Main
  - name: Unfinished
    draft: true
    enforcement: sometimes
environments:
  - name: npm
    draft: true
    wait_timer: 5
drafts:
  repository: { has_wiki: true, has_wikis: true }
  actions: { allowed_actions: none }
`,
    );

    const resolved = await resolveProfile(file);

    expect(resolved.profile).toEqual({ repository: { has_wiki: false }, rulesets: [{ name: 'Main' }] });
    expect(resolved.drafts).toEqual({
      repository: { has_wiki: true },
      actions: { allowed_actions: 'none' },
      rulesets: [{ name: 'Unfinished', draft: true, enforcement: 'sometimes' }],
      environments: [{ name: 'npm', draft: true, wait_timer: 5 }],
    });
    expect(resolved.warnings).toHaveLength(2);
    expect(resolved.warnings.join('\n')).toContain('Draft actions.allowed_actions:');
    expect(resolved.warnings.join('\n')).toContain('Draft ruleset "Unfinished":');
    expect(resolved.sources.drafts).toEqual({
      repository: { has_wiki: file },
      merge: {},
      actions: { allowed_actions: file },
      security: {},
      custom_properties: {},
      pages: {},
      actions_policies: {},
      autolinks: {},
      rulesets: { Unfinished: file },
      environments: { npm: file },
      variables: {},
      secrets: {},
      labels: {},
      unset: {},
    });
  });

  test('cover the security, custom property, Pages and autolink settings', async () => {
    const file = await write(
      'drafts-sections.yaml',
      `
actions:
  selected_actions: { github_owned_allowed: true }
autolinks:
  - key_prefix: JIRA-
    url_template: https://jira.example.com/browse/JIRA-<num>
  - key_prefix: TICKET-
    draft: true
drafts:
  actions:
    selected_actions: { verified_allowed: true }
  security:
    vulnerability_alerts: true
    code_scanning_default_setup: { state: sometimes }
  custom_properties: { team: platform, cost_center: 12 }
  pages:
    build_type: workflow
`,
    );

    const resolved = await resolveProfile(file);

    expect(resolved.profile).toEqual({
      actions: { selected_actions: { github_owned_allowed: true } },
      autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example.com/browse/JIRA-<num>' }],
    });
    expect(resolved.drafts).toEqual({
      actions: { selected_actions: { verified_allowed: true } },
      security: { vulnerability_alerts: true, code_scanning_default_setup: { state: 'sometimes' } },
      custom_properties: { team: 'platform', cost_center: 12 },
      pages: { build_type: 'workflow' },
      autolinks: [{ key_prefix: 'TICKET-', draft: true }],
    });
    expect(resolved.warnings).toHaveLength(3);
    expect(resolved.warnings.join('\n')).toContain('Draft security.code_scanning_default_setup:');
    expect(resolved.warnings.join('\n')).toContain('Draft custom_properties.cost_center:');
    expect(resolved.warnings.join('\n')).toContain('Draft autolink "TICKET-":');
    expect(resolved.sources.drafts.actions).toEqual({ 'selected_actions.verified_allowed': file });
    expect(resolved.sources.drafts.autolinks).toEqual({ 'TICKET-': file });
  });

  test('refuse two draft autolinks with the same prefix', async () => {
    const file = await write(
      'drafts-autolinks.yaml',
      'autolinks: [{ key_prefix: A-, draft: true }, { key_prefix: A-, draft: true }]\n',
    );
    await expect(resolveProfile(file)).rejects.toThrow('Draft autolink "A-" appears more than once');
  });

  test('never replace an entry or setting of an earlier profile applied with them', async () => {
    const base = await write(
      'draft-base.yaml',
      'repository: { has_wiki: false }\nrulesets: [{ name: Main, enforcement: active }]\n',
    );
    const own = await write(
      'draft-own.yaml',
      'rulesets: [{ name: Main, draft: true, enforcement: evaluate }]\ndrafts: { repository: { has_wiki: true } }\n',
    );

    const resolved = await resolveProfilesTogether([base, own]);

    expect(resolved.profile).toEqual({
      repository: { has_wiki: false },
      rulesets: [{ name: 'Main', enforcement: 'active' }],
    });
    expect(resolved.sources.rulesets).toEqual({ Main: base });
    expect(resolved.sources.drafts.rulesets).toEqual({ Main: own });
  });

  test('merge with the drafts of an earlier profile, as settings and entries merge', async () => {
    const base = await write(
      'drafts-merge-base.yaml',
      `
autolinks: [{ key_prefix: JIRA-, draft: true, url_template: "https://old/<num>" }, { key_prefix: KEPT-, draft: true }]
rulesets: [{ name: Main, draft: true, target: tag }, { name: Kept, draft: true }]
environments: [{ name: npm, draft: true, wait_timer: 1 }]
drafts:
  repository: { has_wiki: true, has_issues: true }
  actions: { selected_actions: { github_owned_allowed: true } }
`,
    );
    const own = await write(
      'drafts-merge-own.yaml',
      `
autolinks: [{ key_prefix: JIRA-, draft: true, url_template: "https://new/<num>" }]
rulesets: [{ name: Main, draft: true, target: branch }]
environments: [{ name: NPM, draft: true, wait_timer: 2 }]
drafts:
  repository: { has_wiki: false }
  actions: { selected_actions: { verified_allowed: true } }
`,
    );

    const resolved = await resolveProfilesTogether([base, own]);

    expect(resolved.profile).toEqual({});
    expect(resolved.drafts).toEqual({
      repository: { has_wiki: false, has_issues: true },
      actions: { selected_actions: { github_owned_allowed: true, verified_allowed: true } },
      autolinks: [
        { key_prefix: 'JIRA-', draft: true, url_template: 'https://new/<num>' },
        { key_prefix: 'KEPT-', draft: true },
      ],
      rulesets: [
        { name: 'Main', draft: true, target: 'branch' },
        { name: 'Kept', draft: true },
      ],
      environments: [{ name: 'NPM', draft: true, wait_timer: 2 }],
    });
    expect(resolved.sources.drafts.repository).toEqual({ has_wiki: own, has_issues: base });
    expect(resolved.sources.drafts.actions).toEqual({
      'selected_actions.github_owned_allowed': base,
      'selected_actions.verified_allowed': own,
    });
    expect(resolved.sources.drafts.autolinks).toEqual({ 'JIRA-': own, 'KEPT-': base });
    expect(resolved.sources.drafts.rulesets).toEqual({ Main: own, Kept: base });
    expect(resolved.sources.drafts.environments).toEqual({ NPM: own });
  });

  test('replace an earlier draft group whole with a value that is not one, and the reverse', async () => {
    const base = await write(
      'drafts-group-base.yaml',
      'drafts:\n  actions: { selected_actions: { github_owned_allowed: true } }\n  pages: { source: oops }\n',
    );
    const own = await write(
      'drafts-group-own.yaml',
      'drafts:\n  actions: { selected_actions: oops }\n  pages: { source: { branch: main } }\n',
    );
    const resolved = await resolveProfilesTogether([base, own]);
    expect(resolved.drafts.actions).toEqual({ selected_actions: 'oops' });
    expect(resolved.drafts.pages).toEqual({ source: { branch: 'main' } });
    expect(resolved.sources.drafts.actions).toEqual({ selected_actions: own });
    expect(resolved.sources.drafts.pages).toEqual({ 'source.branch': own });
  });

  test('replace an earlier draft value that is not a group with a group that sets nothing', async () => {
    const base = await write(
      'drafts-empty-group-base.yaml',
      'drafts:\n  security: { code_scanning_default_setup: oops }\n',
    );
    const own = await write(
      'drafts-empty-group-own.yaml',
      'drafts:\n  security: { code_scanning_default_setup: {} }\n',
    );
    const resolved = await resolveProfilesTogether([base, own]);
    expect(resolved.drafts.security).toBeUndefined();
    expect(resolved.sources.drafts.security).toEqual({});
  });

  test('ignore unknown draft keys, including names with dots, and retain known invalid values', async () => {
    const file = await write('drafts-dot.yaml', 'drafts:\n  repository: { "has.wiki": true, has_wiki: false }\n');
    expect((await resolveProfile(file)).drafts.repository).toEqual({ has_wiki: false });
    const inner = await write(
      'drafts-dot-inner.yaml',
      'drafts:\n  actions: { selected_actions: { "a.b": true, verified_allowed: invalid } }\n',
    );
    expect((await resolveProfile(inner)).drafts.actions).toEqual({ selected_actions: { verified_allowed: 'invalid' } });
  });

  test('ignore draft keys that are not used when a Pages draft turns the site off', async () => {
    const file = await write('drafts-pages-absent.yaml', 'drafts:\n  pages: { absent: true, build_type: nope }\n');
    const resolved = await resolveProfile(file);
    expect(resolved.drafts.pages).toEqual({ absent: true });
    expect(resolved.warnings).toEqual([]);
  });

  test('warn about an empty custom property name without a trailing place', async () => {
    const file = await write('drafts-empty-key.yaml', 'drafts:\n  custom_properties: { "": x }\n');
    const { warnings } = await resolveProfile(file);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/ at $/u);
  });

  test('warn with the field of a draft ruleset that would not apply', async () => {
    const file = await write(
      'drafts-ruleset-field.yaml',
      'rulesets: [{ name: Main, draft: true, enforcement: maybe }, { name: Gone, draft: true, absent: true, target: tag }]\n',
    );
    const { warnings } = await resolveProfile(file);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Draft ruleset "Main": .* at enforcement$/u);
  });

  test('keep an empty list as written, and leave out a list of only drafts', async () => {
    const empty = await write('drafts-empty-list.yaml', 'rulesets: []\ndrafts: { repository: {} }\n');
    const resolved = await resolveProfile(empty);
    expect(resolved.profile).toEqual({ rulesets: [] });
    expect(resolved.drafts).toEqual({});

    const only = await write('drafts-only.yaml', 'rulesets: [{ name: Later, draft: true }]\n');
    expect((await resolveProfile(only)).profile).toEqual({});
  });

  test('refuse two drafts of the same name in a later profile, though an earlier one has that name', async () => {
    const base = await write('drafts-dup-base.yaml', 'rulesets: [{ name: Main, draft: true }]\n');
    const own = await write(
      'drafts-dup-own.yaml',
      'rulesets: [{ name: Main, draft: true }, { name: Main, draft: true }]\n',
    );
    await expect(resolveProfilesTogether([base, own])).rejects.toThrow('Draft ruleset "Main" appears more than once');
  });

  test('may share a name with an entry in the same file, but not with another draft', async () => {
    const file = await write('draft-twins.yaml', 'rulesets: [{ name: Main }, { name: Main, draft: true }]\n');
    expect((await resolveProfile(file)).drafts.rulesets).toEqual([{ name: 'Main', draft: true }]);

    const twice = await write(
      'draft-twice.yaml',
      'environments: [{ name: npm, draft: true }, { name: NPM, draft: true }]\n',
    );
    await expect(resolveProfile(twice)).rejects.toThrow('Draft environment "NPM" appears more than once');
  });

  test('need a name, and drafts holds only settings sections', async () => {
    const nameless = await write('draft-nameless.yaml', 'rulesets: [{ draft: true, enforcement: active }]\n');
    const listed = await write('draft-list.yaml', 'drafts: { rulesets: [{ name: Main }] }\n');

    await expect(resolveProfile(nameless)).rejects.toBeInstanceOf(ProfileError);
    expect((await resolveProfile(listed)).drafts.rulesets).toBeUndefined();
  });

  test('cover every settings section', () => {
    // Every section of a profile holds settings, except who it is for and its lists of entries.
    const sections = Object.keys(profile.shape).filter(
      (key) => !['apply_to', 'owner_type'].includes(key) && !(listSections as readonly string[]).includes(key),
    );
    expect(
      Object.keys(draftSettings.shape)
        .filter((key) => key !== 'unset')
        .toSorted(),
    ).toEqual(sections.toSorted());
  });
});

describe('editProfile with drafts', () => {
  test('saves an unfinished draft, then finishes it in place once it is valid', async () => {
    const file = await write('edit-draft.yaml', 'rulesets:\n  - name: Main # protects main\n');

    const drafted = await editProfile(file, [
      { list: 'rulesets', name: 'Tags', draft: true, entry: { name: 'Tags', draft: true, target: 'tags' } },
      { path: ['drafts', 'repository', 'has_wiki'], value: 'later' },
    ]);
    expect(drafted.profile.rulesets).toEqual([{ name: 'Main' }]);
    expect(drafted.warnings).toHaveLength(2);

    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Tags', draft: true, entry: { name: 'Tags', target: 'tags' } }]),
    ).rejects.toBeInstanceOf(ProfileError);

    const finished = await editProfile(file, [
      { list: 'rulesets', name: 'Tags', draft: true, entry: { name: 'Tags', target: 'tag' } },
      { path: ['drafts', 'repository', 'has_wiki'], value: undefined },
    ]);
    expect(finished.profile.rulesets).toEqual([{ name: 'Main' }, { name: 'Tags', target: 'tag' }]);
    expect(finished.drafts).toEqual({});
    expect(await readFile(file, 'utf8')).toBe(
      'rulesets:\n  - name: Main # protects main\n  - name: Tags\n    target: tag\n',
    );
  });

  test('edits a draft setting inside a group, as settings are edited', async () => {
    const file = await write('edit-draft-group.yaml', 'actions:\n  selected_actions: { github_owned_allowed: true }\n');

    const drafted = await editProfile(file, [
      { path: ['drafts', 'actions', 'selected_actions', 'verified_allowed'], value: true },
      { path: ['drafts', 'security', 'vulnerability_alerts'], value: true },
    ]);
    expect(drafted.profile).toEqual({ actions: { selected_actions: { github_owned_allowed: true } } });
    expect(drafted.drafts).toEqual({
      actions: { selected_actions: { verified_allowed: true } },
      security: { vulnerability_alerts: true },
    });

    await expect(editProfile(file, [{ path: ['drafts', 'actions', 'enabled', 'inner'], value: true }])).rejects.toThrow(
      'Cannot edit drafts.actions.enabled.inner',
    );
    await expect(editProfile(file, [{ path: ['drafts', 'repository', 'has_wikki'], value: true }])).rejects.toThrow(
      'Cannot edit drafts.repository.has_wikki',
    );
  });

  test('makes an entry a draft in place, unless the file has a draft of that name', async () => {
    const file = await write('edit-make-draft.yaml', 'rulesets:\n  - name: Main # protects main\n    target: branch\n');

    const drafted = await editProfile(file, [
      { list: 'rulesets', name: 'Main', entry: { name: 'Main', draft: true, target: 'branch' } },
    ]);
    expect(drafted.profile).toEqual({});
    expect(await readFile(file, 'utf8')).toBe(
      'rulesets:\n  - name: Main # protects main\n    target: branch\n    draft: true\n',
    );

    await writeFile(file, 'rulesets: [{ name: Main }, { name: Main, draft: true }]\n');
    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Main', entry: { name: 'Main', draft: true } }]),
    ).rejects.toThrow('Cannot make Main a draft: the file already has a draft ruleset named Main');
  });

  test('tells a draft from the entry of the same name', async () => {
    const file = await write(
      'edit-twins.yaml',
      'rulesets: [{ name: Main }, { name: Main, draft: true, target: tag }]\n',
    );

    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Main', draft: true, entry: { name: 'Main' } }]),
    ).rejects.toThrow('Cannot finish the draft Main: the file already has a ruleset named Main');

    const replaced = await editProfile(file, [
      { list: 'rulesets', name: 'Main', entry: { name: 'Main', target: 'tag' } },
      { list: 'rulesets', name: 'Main', draft: true, entry: undefined },
    ]);
    expect(replaced.profile.rulesets).toEqual([{ name: 'Main', target: 'tag' }]);
    expect(replaced.drafts).toEqual({});
  });

  test('stops managing what drafts.unset names once it is finished, and plans keep it until then', async () => {
    const file = await write(
      'edit-unset.yaml',
      'repository:\n  has_wiki: false # no wiki\n  has_projects: false\nrulesets:\n  - name: Legacy\n  - name: Main\n',
    );

    const drafted = await editProfile(file, [
      { path: ['drafts', 'unset'], value: ['repository.has_wiki', 'rulesets/Legacy'] },
    ]);
    expect(drafted.profile).toEqual({
      repository: { has_wiki: false, has_projects: false },
      rulesets: [{ name: 'Legacy' }, { name: 'Main' }],
    });
    expect(drafted.drafts).toEqual({ unset: ['repository.has_wiki', 'rulesets/Legacy'] });
    expect(drafted.sources.drafts.unset).toEqual({ 'repository.has_wiki': file, 'rulesets/Legacy': file });
    expect(drafted.warnings).toEqual([]);

    const finished = await editProfile(file, [
      { path: ['repository', 'has_wiki'], value: undefined },
      { list: 'rulesets', name: 'Legacy', entry: undefined },
      { path: ['drafts', 'unset'], value: undefined },
    ]);
    expect(finished.profile).toEqual({ repository: { has_projects: false }, rulesets: [{ name: 'Main' }] });
    expect(finished.drafts).toEqual({});
    expect(await readFile(file, 'utf8')).toBe('repository:\n  has_projects: false\nrulesets:\n  - name: Main\n');
  });

  test('refuses a drafts.unset key that names nothing, a group of settings, twice, or what a draft also changes', async () => {
    const file = await write(
      'edit-unset-bad.yaml',
      'repository: { has_wiki: false }\nenvironments: [{ name: NPM }]\ndrafts: { repository: { has_projects: true } }\n',
    );

    for (const [keys, message] of [
      [['repository.wiki'], 'repository.wiki in drafts.unset names no setting or list entry'],
      [['actions.selected_actions'], 'actions.selected_actions in drafts.unset names no setting or list entry'],
      [['environments/NPM', 'environments/npm'], 'environments/npm is in drafts.unset more than once'],
      [['repository.has_projects'], 'repository.has_projects is both in drafts.unset and changed by a draft'],
    ] as const) {
      await expect(editProfile(file, [{ path: ['drafts', 'unset'], value: keys }])).rejects.toThrow(message);
    }
  });

  test('warns when drafts.unset names what its own file does not set, though an earlier profile sets it', async () => {
    const base = await write('unset-base.yaml', 'repository: { has_wiki: false }\n');
    const file = await write('unset-override.yaml', 'drafts: { unset: [repository.has_wiki] }\n');

    const resolved = await resolveProfilesTogether([base, file]);
    expect(resolved.warnings).toEqual([
      'Draft unset repository.has_wiki in unset-override.yaml: the file does not set it, so finishing the draft changes nothing',
    ]);
  });

  test('edits draft keys only under a settings section', async () => {
    const file = await write('edit-draft-keys.yaml', 'repository: { has_wiki: false }\n');

    for (const key of [
      ['drafts', 'repository'],
      ['drafts', 'rulesets', 'x'],
    ]) {
      await expect(editProfile(file, [{ path: key, value: true }])).rejects.toThrow('Cannot edit');
    }
  });
});

test('keeps known draft values with invalid objects for validation instead of rejecting their inner keys', async () => {
  const file = await write(
    'draft-property-object.yaml',
    'drafts: { custom_properties: { service: { "a.b": true } } }\n',
  );
  const resolved = await resolveProfile(file);
  expect(resolved.drafts.custom_properties).toEqual({ service: { 'a.b': true } });
  expect(resolved.warnings).toHaveLength(1);
});
