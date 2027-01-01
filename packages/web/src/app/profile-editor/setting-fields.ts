import { settingCondition, type SettingCondition } from '@repotted/core';

export interface SettingOption {
  readonly label: string;
  readonly value: unknown;
}

/** Text that says one thing of a profile and another of one apply's changes. */
export type EditorText = string | { readonly inProfile: string; readonly inOneApply: string };

export function textFor(text: EditorText, { changesOneApply }: { readonly changesOneApply: boolean }): string {
  return typeof text === 'string' ? text : changesOneApply ? text.inOneApply : text.inProfile;
}

interface FieldDetails {
  readonly section: string;
  readonly key: string;
  readonly label: string;
  readonly kind: 'choice' | 'number' | 'text' | 'list';
  readonly options: readonly SettingOption[];
  readonly indentedUnderPreviousSetting: boolean;
  readonly note: EditorText | undefined;
  readonly tooltip: string | undefined;
  readonly allowsEmpty: boolean;
  readonly emptyIsNull: boolean;
  readonly dependsOn: SettingCondition | undefined;
  readonly excludesOtherSettingsInSection: boolean;
}

export interface SettingField extends FieldDetails {
  readonly path: readonly string[];
  readonly under: () => SettingField;
  readonly noted: (note: EditorText) => SettingField;
  readonly explained: (tooltip: string) => SettingField;
  readonly standsAlone: () => SettingField;
}

function settingField(details: FieldDetails): SettingField {
  return {
    ...details,
    path: [details.section, ...details.key.split('.')],
    under: () => settingField({ ...details, indentedUnderPreviousSetting: true }),
    noted: (note) => settingField({ ...details, note }),
    explained: (tooltip) => settingField({ ...details, tooltip }),
    standsAlone: () => settingField({ ...details, excludesOtherSettingsInSection: true }),
  };
}

export interface SettingGroup {
  readonly title: string;
  readonly description: EditorText;
  readonly fields: readonly SettingField[];
}

export interface SettingSection {
  readonly name: string;
  readonly section: string;
  readonly groups: readonly SettingGroup[];
}

function field(
  section: string,
  key: string,
  label: string,
  kind: FieldDetails['kind'],
  options: readonly SettingOption[] = [],
  text: { readonly allowsEmpty?: boolean; readonly emptyIsNull?: boolean } = {},
): SettingField {
  return settingField({
    section,
    key,
    label,
    kind,
    options,
    indentedUnderPreviousSetting: false,
    note: undefined,
    tooltip: undefined,
    allowsEmpty: text.allowsEmpty ?? false,
    emptyIsNull: text.emptyIsNull ?? false,
    dependsOn: settingCondition(section, key),
    excludesOtherSettingsInSection: false,
  });
}

function choice(section: string, key: string, label: string, ...options: (readonly [string, unknown])[]): SettingField {
  return field(
    section,
    key,
    label,
    'choice',
    options.map(([name, value]) => ({ label: name, value })),
  );
}

function onOff(section: string, key: string, label: string): SettingField {
  return choice(section, key, label, ['On', true], ['Off', false]);
}

/** GitHub turns a feature under `security_and_analysis` on and off by a status. */
function feature(key: string, label: string): SettingField {
  return choice(
    'security',
    `security_and_analysis.${key}`,
    label,
    ['On', { status: 'enabled' }],
    ['Off', { status: 'disabled' }],
  );
}

function list(section: string, key: string, label: string): SettingField {
  return field(section, key, label, 'list');
}

function number(section: string, key: string, label: string): SettingField {
  return field(section, key, label, 'number');
}

function text(
  section: string,
  key: string,
  label: string,
  options: { readonly allowsEmpty?: boolean; readonly emptyIsNull?: boolean } = {},
): SettingField {
  return field(section, key, label, 'text', [], options);
}

function runnerType(setup: string, label: string): SettingField {
  return choice('security', `${setup}.runner_type`, label, ['Standard', 'standard'], ['Labeled', 'labeled']);
}

function runnerLabel(setup: string): SettingField {
  return text('security', `${setup}.runner_label`, 'Runner label', { emptyIsNull: true })
    .under()
    .noted('Used only with labeled runners. Leave it empty for no label.');
}

function withNoFieldFor(parts: string, description?: string): EditorText {
  const start = description === undefined ? '' : `${description} `;
  return {
    inProfile: `${start}${parts} are set in the profile file, not here.`,
    inOneApply: `${start}${parts} can't be changed here.`,
  };
}

function group(title: string, description: EditorText, fields: readonly SettingField[]): SettingGroup {
  return { title, description, fields };
}

function section(name: string, key: string, groups: readonly SettingGroup[]): SettingSection {
  return { name, section: key, groups };
}

export const settingSections: readonly SettingSection[] = [
  section('Repository', 'repository', [
    group(
      'About',
      {
        inProfile:
          'The description, website, and visibility describe one repository, so a captured profile leaves them out. Topics, custom properties, and autolinks are set in the profile file, not here.',
        inOneApply: "What the repository is. Topics, custom properties, and autolinks can't be changed here.",
      },
      [
        text('repository', 'description', 'Description', { allowsEmpty: true }),
        text('repository', 'homepage', 'Website', { allowsEmpty: true }),
        text('repository', 'default_branch', 'Default branch'),
        choice('repository', 'visibility', 'Visibility', ['Public', 'public'], ['Private', 'private']).noted(
          'A plan says what a change of visibility does before it applies.',
        ),
        onOff('repository', 'is_template', 'Template repository'),
        onOff('repository', 'allow_forking', 'Allow forking'),
      ],
    ),
    group('Features', 'What the repository shows on GitHub.', [
      onOff('repository', 'has_issues', 'Issues').noted(
        'Limiting issues to collaborators and closing issues when a linked pull request merges can be set on GitHub only.',
      ),
      onOff('repository', 'has_projects', 'Projects'),
      onOff('repository', 'has_wiki', 'Wiki').noted('Restricting editing to collaborators can be set on GitHub only.'),
      onOff('repository', 'has_discussions', 'Discussions'),
      onOff('repository', 'has_pull_requests', 'Pull requests'),
      choice(
        'repository',
        'pull_request_creation_policy',
        'Who can create pull requests',
        ['Everyone', 'all'],
        ['Collaborators only', 'collaborators_only'],
      ).under(),
      onOff('repository', 'pull_request_creation_cap.enabled', 'Limit open pull requests per user')
        .under()
        .noted('Exemptions by account age or merged pull requests can be set on GitHub only.'),
      number('repository', 'pull_request_creation_cap.max_open_pull_requests', 'Open pull requests allowed').under(),
      onOff('repository', 'pull_request_creation_cap.include_drafts', 'Count draft pull requests').under(),
    ]),
    group('Pull requests', 'How branches update and clean up after a merge.', [
      onOff('repository', 'allow_auto_merge', 'Allow auto-merge'),
      onOff('repository', 'allow_update_branch', 'Suggest updating branches'),
      onOff('repository', 'delete_branch_on_merge', 'Delete head branches after merge'),
      onOff('repository', 'web_commit_signoff_required', 'Require sign-off on web commits'),
    ]),
    group('Releases', "Whether a published release's tag and assets are locked.", [
      onOff('repository', 'immutable_releases', 'Immutable releases').explained(
        "Once a release is published, its tag and files can't change, and its tag name can't be used again. Only future releases are affected.",
      ),
    ]),
  ]),
  section('Merge', 'merge', [
    group(
      'Merge methods',
      'How pull requests can merge, and what each kind of commit says. GitHub needs at least one method, and takes only the commit title and message pairs its settings page offers.',
      [
        onOff('merge', 'allow_merge_commit', 'Allow merge commits'),
        choice(
          'merge',
          'merge_commit_title',
          'Merge commit title',
          ['Pull request title', 'PR_TITLE'],
          ['Default message', 'MERGE_MESSAGE'],
        ).under(),
        choice(
          'merge',
          'merge_commit_message',
          'Merge commit message',
          ['Pull request body', 'PR_BODY'],
          ['Pull request title', 'PR_TITLE'],
          ['Blank', 'BLANK'],
        ).under(),
        onOff('merge', 'allow_squash_merge', 'Allow squash merging'),
        choice(
          'merge',
          'squash_merge_commit_title',
          'Squash commit title',
          ['Pull request title', 'PR_TITLE'],
          ['Commit or pull request title', 'COMMIT_OR_PR_TITLE'],
        ).under(),
        choice(
          'merge',
          'squash_merge_commit_message',
          'Squash commit message',
          ['Pull request body', 'PR_BODY'],
          ['Commit messages', 'COMMIT_MESSAGES'],
          ['Blank', 'BLANK'],
        ).under(),
        onOff('merge', 'allow_rebase_merge', 'Allow rebase merging'),
      ],
    ),
  ]),
  section('Actions', 'actions', [
    group('Policy', 'Whether workflows run, and which actions they may use.', [
      onOff('actions', 'enabled', 'Actions'),
      choice(
        'actions',
        'allowed_actions',
        'Allowed actions',
        ['All', 'all'],
        ["This owner's", 'local_only'],
        ['Selected', 'selected'],
      )
        .under()
        .explained(
          "“This owner's” blocks every action from outside your account or organization, including GitHub's own, such as actions/checkout. “Selected” allows only the kinds and patterns you choose below.",
        ),
      onOff('actions', 'selected_actions.github_owned_allowed', 'Actions by GitHub').under(),
      onOff('actions', 'selected_actions.verified_allowed', 'Actions by verified creators').under(),
      list('actions', 'selected_actions.patterns_allowed', 'Allowed action patterns')
        .under()
        .noted('One pattern a line, such as octo-org/*. Start one with ! to block it.'),
      list('actions', 'selected_actions.additional_patterns_allowed', 'Added action patterns')
        .under()
        .noted(
          "One pattern a line. They join the allowed patterns of the repository's profiles, or GitHub's own when no profile sets any.",
        ),
      onOff('actions', 'sha_pinning_required', 'Require pinning to a full commit SHA')
        .under()
        .explained(
          "Every action has to be named by its full commit ID, GitHub's own included. A workflow that uses a tag such as actions/checkout@v4 fails, unless it has a GitHub workflow lockfile.",
        ),
    ]),
    group('Workflow permissions', 'What the GITHUB_TOKEN may do.', [
      choice(
        'actions',
        'default_workflow_permissions',
        'Default permissions',
        ['Read', 'read'],
        ['Read and write', 'write'],
      ).explained(
        "With “Read”, the token workflows get can only read the repository's contents and packages. A workflow can still ask for more in its own file.",
      ),
      onOff('actions', 'can_approve_pull_request_reviews', 'Allow creating and approving pull requests'),
    ]),
    group(
      'Access',
      "Whether workflows in other private repositories can use this one's actions and reusable workflows. Private repositories only.",
      [
        choice(
          'actions',
          'access_level',
          'Accessible from',
          ['Nowhere else', 'none'],
          ["This user's repositories", 'user'],
          ["This organization's repositories", 'organization'],
        ),
      ],
    ),
    group('Fork pull requests', 'When workflows from forks run, and what they get.', [
      choice(
        'actions',
        'approval_policy',
        'Require approval for',
        ['New GitHub users', 'first_time_contributors_new_to_github'],
        ['First-time contributors', 'first_time_contributors'],
        ['All outside contributors', 'all_external_contributors'],
      ).explained(
        'For pull requests from forks of public repositories. With the first two choices, anyone who has had even one small change merged no longer needs approval.',
      ),
      onOff(
        'actions',
        'fork_pr_workflows_private_repos.run_workflows_from_fork_pull_requests',
        'Run workflows from fork pull requests',
      ).noted('Private repositories only.'),
      onOff(
        'actions',
        'fork_pr_workflows_private_repos.send_write_tokens_to_workflows',
        'Send write tokens to workflows',
      ).under(),
      onOff('actions', 'fork_pr_workflows_private_repos.send_secrets_and_variables', 'Send secrets and variables')
        .under()
        .explained(
          "Gives workflows started from a fork's pull request the repository's secrets. Anyone who can open one could then read them.",
        ),
      onOff(
        'actions',
        'fork_pr_workflows_private_repos.require_approval_for_fork_pr_workflows',
        'Require approval for each run',
      ).under(),
    ]),
    group('Artifacts and caches', 'How long workflow output stays, and how much the cache holds.', [
      number('actions', 'artifact_and_log_retention.days', 'Artifact and log retention, in days'),
      number('actions', 'max_cache_retention_days', 'Cache retention, in days'),
      number('actions', 'max_cache_size_gb', 'Cache size limit, in GB'),
    ]),
    group(
      'OpenID Connect',
      withNoFieldFor('Claim keys', 'The subject claim in the tokens workflows get from GitHub.'),
      [
        onOff('actions', 'oidc_customization_sub.use_default', 'Use the default subject claim').explained(
          'Cloud providers such as AWS check this text before they let a workflow sign in. If you change it, update what they expect too.',
        ),
        onOff('actions', 'oidc_customization_sub.use_immutable_subject', 'Use immutable IDs in the subject'),
      ],
    ),
  ]),
  section('Security', 'security', [
    group('Advanced Security', 'GitHub shows and changes these for repository admins only.', [
      feature('advanced_security', 'GitHub Advanced Security').explained(
        'The older setting that covers GitHub Code Security and Secret Protection together. A repository uses either this or those two.',
      ),
      feature('code_security', 'GitHub Code Security'),
      onOff('security', 'private_vulnerability_reporting', 'Private vulnerability reporting'),
    ]),
    group('Dependabot', 'Alerts and pull requests for vulnerable dependencies.', [
      onOff('security', 'vulnerability_alerts', 'Dependabot alerts').noted(
        'Malware alerts, Dependabot rules, and preventing direct dismissals are set on GitHub or in a security configuration.',
      ),
      onOff('security', 'automated_security_fixes', 'Dependabot security updates')
        .under()
        .noted('To group security updates, use groups in dependabot.yml.'),
      runnerType('dependabot_runner_settings', 'Dependabot runners').noted(withNoFieldFor('Runner labels')),
      text('security', 'dependabot_runner_settings.runner_group', 'Runner group', { allowsEmpty: true })
        .under()
        .noted('Used only with labeled runners. Leave it empty for no group.'),
    ]),
    group('Code scanning', withNoFieldFor('Languages', 'Finds problems in the code with CodeQL.'), [
      choice(
        'security',
        'code_scanning_default_setup.state',
        'Default setup',
        ['Configured', 'configured'],
        ['Not configured', 'not-configured'],
      )
        .explained(
          'GitHub runs CodeQL for you, with no workflow file. Turning it on disables a CodeQL workflow the repository already has.',
        )
        .noted(
          'Copilot Autofix, Agentic Autofix, and preventing direct dismissals are set on GitHub or in a security configuration.',
        ),
      choice(
        'security',
        'code_scanning_default_setup.query_suite',
        'Query suite',
        ['Default', 'default'],
        ['Extended', 'extended'],
      ).under(),
      choice(
        'security',
        'code_scanning_default_setup.threat_model',
        'Threat model',
        ['Remote', 'remote'],
        ['Remote and local', 'remote_and_local'],
      ).under(),
      runnerType('code_scanning_default_setup', 'Runner type').under(),
      runnerLabel('code_scanning_default_setup'),
      choice(
        'security',
        'code_scanning_ai_scan.pr_scan',
        'AI Scan on pull requests',
        ['On', 'enabled'],
        ['Off', 'disabled'],
      ),
    ]),
    group('Code quality', withNoFieldFor('Languages', 'Finds maintainability and reliability problems.'), [
      choice(
        'security',
        'code_quality_setup.state',
        'Code quality',
        ['Configured', 'configured'],
        ['Not configured', 'not-configured'],
      ),
      choice(
        'security',
        'code_quality_setup.ai_findings_option',
        'AI findings',
        ['Off', 'disabled'],
        ['On push', 'on_push'],
      ).under(),
      runnerType('code_quality_setup', 'Runner type').under(),
      runnerLabel('code_quality_setup'),
    ]),
    group('Secret scanning', 'Finds secrets pushed to the repository.', [
      feature('secret_scanning', 'Secret Protection'),
      feature('secret_scanning_push_protection', 'Push protection')
        .under()
        .explained(
          'Blocks a push that contains a secret GitHub recognizes. By default, anyone who can push can give a reason and go ahead.',
        )
        .noted('Push protection for AI-detected secrets is set only in a security configuration.'),
      feature('secret_scanning_ai_detection', 'AI detection').under(),
      feature('secret_scanning_non_provider_patterns', 'Non-provider patterns').under(),
      feature('secret_scanning_validity_checks', 'Validity checks')
        .under()
        .explained('GitHub sends a secret it finds to the service that issued it, to check whether it still works.')
        .noted('GitHub Enterprise Cloud only. Extended metadata is set only in a security configuration.'),
      feature('secret_scanning_delegated_alert_dismissal', 'Delegated alert dismissal').under(),
      feature('secret_scanning_delegated_bypass', 'Delegated bypass')
        .under()
        .explained(
          'People have to ask before they push a secret past the block, and the reviewers you choose approve or refuse.',
        )
        .noted(withNoFieldFor('The reviewers who can approve a bypass')),
    ]),
  ]),
  section('Pages', 'pages', [
    group('GitHub Pages', 'The site GitHub publishes from the repository.', [
      choice('pages', 'absent', 'Take the site down', ['Yes', true]).standsAlone().noted({
        inProfile: 'It deletes the site on each repository. Leave it out to describe a site instead.',
        inOneApply: 'It deletes the GitHub Pages site.',
      }),
      choice('pages', 'build_type', 'Build from', ['A branch', 'legacy'], ['GitHub Actions', 'workflow']),
      text('pages', 'source.branch', 'Branch').under(),
      choice('pages', 'source.path', 'Folder', ['/ (root)', '/'], ['/docs', '/docs']).under(),
      text('pages', 'cname', 'Custom domain').noted({
        inProfile: 'To clear a domain, set cname to null in the profile file.',
        inOneApply: 'A domain can be changed here, but not cleared.',
      }),
      onOff('pages', 'https_enforced', 'Enforce HTTPS'),
      choice('pages', 'public', 'Who can see the site', ['Everyone', true], ['People with access', false]).noted(
        'GitHub Enterprise Cloud only.',
      ),
    ]),
  ]),
];
