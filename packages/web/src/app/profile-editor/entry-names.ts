/** Each with its type on GitHub, its name in the editor, and what it does. */
export const ruleKinds: readonly (readonly [string, string, string])[] = [
  [
    'deletion',
    'Restrict deletions',
    'Only people who can bypass the ruleset can delete the branches or tags the ruleset covers.',
  ],
  [
    'non_fast_forward',
    'Block force pushes',
    'Only people who can bypass the ruleset can force push to the branches or tags the ruleset covers.',
  ],
  [
    'creation',
    'Restrict creations',
    'Only people who can bypass the ruleset can create the branches or tags the ruleset covers.',
  ],
  [
    'update',
    'Restrict updates',
    'Only people who can bypass the ruleset can push to the branches or tags the ruleset covers.',
  ],
  [
    'required_linear_history',
    'Require linear history',
    'Merge commits cannot be pushed to the branches or tags the ruleset covers.',
  ],
  [
    'required_signatures',
    'Require signed commits',
    'Commits pushed to the branches or tags the ruleset covers must be signed.',
  ],
  [
    'pull_request',
    'Require a pull request before merging',
    'Changes reach the branches the ruleset covers only through a pull request.',
  ],
  [
    'required_status_checks',
    'Require status checks to pass',
    'The checks below must pass before a change reaches the branches or tags the ruleset covers.',
  ],
];

export const pullRequestFlags: readonly (readonly [string, string])[] = [
  ['dismiss_stale_reviews_on_push', 'Dismiss approvals when new commits are pushed'],
  ['require_code_owner_review', 'Require review from code owners'],
  ['require_last_push_approval', 'Require approval of the most recent push'],
  ['required_review_thread_resolution', 'Require conversations to be resolved'],
];

/** What an entry's keys on GitHub are called here. */
export const entryFieldNames = {
  target: 'Applies to',
  bypass_actors: 'Bypass list',
  required_approving_review_count: 'Required approvals',
  strict_required_status_checks_policy: 'Require branches to be up to date before merging',
  wait_timer: 'Wait timer, in minutes',
  reviewers: 'Required reviewers',
  prevent_self_review: 'Prevent self-review',
  can_admins_bypass: 'Allow administrators to bypass',
  deployment_branch_policy: 'Deployment branches',
  branch_policies: 'Branch and tag patterns',
  renamed_from: 'Renamed from',
  url_template: 'Target URL',
} as const;

interface EntryName {
  readonly pattern: RegExp;
  readonly name: string;
}

function namesOfFields(fields: Readonly<Record<string, string>>): readonly EntryName[] {
  return Object.entries(fields).map(([field, name]) => ({
    pattern: new RegExp(`"${field}":|(?:^|\\.)${field}(?:$|[.[])`, 'mu'),
    name,
  }));
}

const {
  target,
  bypass_actors,
  required_approving_review_count,
  strict_required_status_checks_policy,
  renamed_from,
  url_template,
  ...environmentFields
} = entryFieldNames;

const namesBySection: Readonly<Record<string, readonly EntryName[]>> = {
  rulesets: [
    ...ruleKinds.map(([type, name]) => ({ pattern: new RegExp(`"type":"${type}"|^rules\\[${type}\\]`, 'mu'), name })),
    ...namesOfFields({
      ...Object.fromEntries(pullRequestFlags),
      target,
      bypass_actors,
      required_approving_review_count,
      strict_required_status_checks_policy,
    }),
  ],
  environments: namesOfFields(environmentFields),
  labels: namesOfFields({ renamed_from }),
  autolinks: namesOfFields({ url_template }),
};

/** What the editor calls the fields and rules in `text`, which holds paths, each on a line, or JSON. */
export function entryNamesIn(section: string, text: string): string {
  return (namesBySection[section] ?? [])
    .filter(({ pattern }) => pattern.test(text))
    .map(({ name }) => name)
    .join(' ');
}
