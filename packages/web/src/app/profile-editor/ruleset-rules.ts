/** Each with its type on GitHub, its name in the editor, and what it does. */
export const ruleKinds: readonly (readonly [string, string, string])[] = [
  ['deletion', 'Restrict deletions', 'Only people who can bypass the ruleset can delete matching refs.'],
  ['non_fast_forward', 'Block force pushes', 'Nobody can force push to matching refs.'],
  ['creation', 'Restrict creations', 'Only people who can bypass the ruleset can create matching refs.'],
  ['update', 'Restrict updates', 'Only people who can bypass the ruleset can push to matching refs.'],
  ['required_linear_history', 'Require linear history', 'Merge commits cannot be pushed to matching refs.'],
  ['required_signatures', 'Require signed commits', 'Commits pushed to matching refs must be signed.'],
  [
    'pull_request',
    'Require a pull request before merging',
    'Changes reach matching branches only through a pull request.',
  ],
  [
    'required_status_checks',
    'Require status checks to pass',
    'The checks below must pass before a change reaches matching refs.',
  ],
];

export const pullRequestFlags: readonly (readonly [string, string])[] = [
  ['dismiss_stale_reviews_on_push', 'Dismiss approvals when new commits are pushed'],
  ['require_code_owner_review', 'Require review from code owners'],
  ['require_last_push_approval', 'Require approval of the most recent push'],
  ['required_review_thread_resolution', 'Require conversations to be resolved'],
];
