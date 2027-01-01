import { z } from 'zod';

import { fitsInPath, repoPattern } from '../github/client.js';
import { relativePathPattern } from '../shared/file-paths.js';
import { hiddenCharacterIn, visibleText } from '../shared/visible-text.js';
import { suggestingKnownKeys } from './closest-known-key.js';
import { ownerConflicts, ownerTypes } from './owner.js';
import { branchNameProblem, branchPatternProblem } from './ref-names.js';
import { activeSettings } from './setting-dependencies.js';
import { holdsSecretInName, variableValueProblem } from './variable-values.js';

/** Refuses a string the check has a problem with, in the check's own words. */
function checkedWith(check: (text: string) => string | undefined): (text: string, context: z.RefinementCtx) => void {
  return (text, context) => {
    const problem = check(text);
    if (problem !== undefined) {
      context.addIssue({ code: 'custom', message: problem });
    }
  };
}

function hiddenCharacterProblem(name: string): string | undefined {
  const hidden = hiddenCharacterIn(name);
  return hidden === undefined
    ? undefined
    : `A name can't hold a control or invisible character, as this one holds ${visibleText(hidden)}`;
}

function nameNotInPathProblem(name: string): string | undefined {
  return fitsInPath(name) ? undefined : `GitHub's API has no address for the name ${name}`;
}

const entryNameText = z.string().min(1).superRefine(checkedWith(hiddenCharacterProblem));

/** For an entry that GitHub's API finds by its name rather than by an ID. */
const entryNameInPath = entryNameText.superRefine(checkedWith(nameNotInPathProblem));

const branchName = z.string().min(1).superRefine(checkedWith(branchNameProblem));

// Field names are the GitHub REST API's own, so a profile maps onto requests
// without translation and the REST docs describe every key.

export const repositoryFields = {
  description: z.string(),
  homepage: z.string(),
  visibility: z.enum(['public', 'private']),
  default_branch: branchName,
  is_template: z.boolean(),
  allow_forking: z.boolean(),
  has_issues: z.boolean(),
  has_projects: z.boolean(),
  has_wiki: z.boolean(),
  has_discussions: z.boolean(),
  has_pull_requests: z.boolean(),
  pull_request_creation_policy: z.enum(['all', 'collaborators_only']),
  allow_auto_merge: z.boolean(),
  allow_update_branch: z.boolean(),
  delete_branch_on_merge: z.boolean(),
  web_commit_signoff_required: z.boolean(),
};

/**
 * These name one repository rather than describe a setup, so a capture leaves
 * them out and a captured profile does not carry them to other repositories.
 */
export const identifyingRepositoryFields: ReadonlySet<string> = new Set([
  'description',
  'homepage',
  'visibility',
  'topics',
]);

const topic = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,49}$/u, 'A topic is lowercase letters, digits and hyphens, at most 50 characters');

/**
 * Each is named for its path, as `immutable_releases` is for
 * `/repos/{owner}/{repo}/immutable-releases`, and an object holds that
 * endpoint's own fields.
 */
export const repositoryEndpointFields = {
  topics: z.array(topic).max(20),
  immutable_releases: z.boolean(),
  pull_request_creation_cap: z
    .object({
      enabled: z.boolean(),
      max_open_pull_requests: z.number().int().min(1),
      include_drafts: z.boolean(),
    })
    .partial(),
};

export const mergeFields = {
  allow_merge_commit: z.boolean(),
  allow_squash_merge: z.boolean(),
  allow_rebase_merge: z.boolean(),
  merge_commit_title: z.enum(['PR_TITLE', 'MERGE_MESSAGE']),
  merge_commit_message: z.enum(['PR_BODY', 'PR_TITLE', 'BLANK']),
  squash_merge_commit_title: z.enum(['PR_TITLE', 'COMMIT_OR_PR_TITLE']),
  squash_merge_commit_message: z.enum(['PR_BODY', 'COMMIT_MESSAGES', 'BLANK']),
};

// GitHub takes only the title and message pairs that its settings page
// offers, and rejects any other pair with a 422.
export const commitPairs = [
  {
    title: 'merge_commit_title',
    message: 'merge_commit_message',
    allowed: ['MERGE_MESSAGE PR_TITLE', 'PR_TITLE BLANK', 'PR_TITLE PR_BODY'],
  },
  {
    title: 'squash_merge_commit_title',
    message: 'squash_merge_commit_message',
    allowed: ['COMMIT_OR_PR_TITLE COMMIT_MESSAGES', 'PR_TITLE BLANK', 'PR_TITLE COMMIT_MESSAGES', 'PR_TITLE PR_BODY'],
  },
] as const;

/**
 * A setting left out is not checked, so a profile alone and a profile laid
 * over live settings both pass through here.
 */
export function mergeSettingsProblems(merge: MergeSettings): string[] {
  const problems: string[] = [];
  const { settings } = activeSettings('merge', merge);
  for (const pair of commitPairs) {
    const title = settings[pair.title];
    const message = settings[pair.message];
    if (
      title !== undefined &&
      message !== undefined &&
      !(pair.allowed as readonly string[]).includes(`${title} ${message}`)
    ) {
      problems.push(
        `GitHub does not allow ${pair.title}: ${title} with ${pair.message}: ${message}. Allowed pairs: ${pair.allowed.map((entry) => entry.replace(' ', ' with ')).join(', ')}`,
      );
    }
  }
  if (merge.allow_merge_commit === false && merge.allow_squash_merge === false && merge.allow_rebase_merge === false) {
    problems.push('Every merge method is off; GitHub needs at least one');
  }
  return problems;
}

export const repositorySettings = z.object({ ...repositoryFields, ...repositoryEndpointFields }).partial();

export const mergeSettings = z.object(mergeFields).partial();

export const selectedActions = z
  .object({
    github_owned_allowed: z.boolean(),
    verified_allowed: z.boolean(),
    patterns_allowed: z.array(z.string()),
    /** Repotted's own key: patterns joined to the list that would otherwise apply, for one repository's own settings. */
    additional_patterns_allowed: z.array(z.string()),
  })
  .partial();

/**
 * An endpoint under `actions/` with one field goes by that field's name; one
 * with several goes by its path, as `fork_pr_workflows_private_repos` does,
 * and holds its fields.
 */
export const actionsEndpointFields = {
  access_level: z.enum(['none', 'user', 'organization']),
  approval_policy: z.enum([
    'first_time_contributors_new_to_github',
    'first_time_contributors',
    'all_external_contributors',
  ]),
  artifact_and_log_retention: z.object({ days: z.number().int().min(1) }).partial(),
  fork_pr_workflows_private_repos: z
    .object({
      run_workflows_from_fork_pull_requests: z.boolean(),
      send_write_tokens_to_workflows: z.boolean(),
      send_secrets_and_variables: z.boolean(),
      require_approval_for_fork_pr_workflows: z.boolean(),
    })
    .partial(),
  max_cache_retention_days: z.number().int().min(1),
  max_cache_size_gb: z.number().int().min(1),
  oidc_customization_sub: z
    .object({
      use_default: z.boolean(),
      include_claim_keys: z.array(z.string().regex(/^\w+$/u, 'A claim key is letters, digits and underscores')),
      use_immutable_subject: z.boolean(),
    })
    .partial(),
};

export const actionsSettings = z
  .object({
    enabled: z.boolean(),
    allowed_actions: z.enum(['all', 'local_only', 'selected']),
    selected_actions: selectedActions,
    sha_pinning_required: z.boolean(),
    default_workflow_permissions: z.enum(['read', 'write']),
    can_approve_pull_request_reviews: z.boolean(),
    ...actionsEndpointFields,
  })
  .partial();

const status = z.object({ status: z.enum(['enabled', 'disabled']) });

/**
 * GitHub reports `dependabot_security_updates` there too, but sets it only
 * through `automated_security_fixes`.
 */
export const securityAndAnalysis = z
  .object({
    advanced_security: status,
    code_security: status,
    secret_scanning: status,
    secret_scanning_push_protection: status,
    secret_scanning_ai_detection: status,
    secret_scanning_non_provider_patterns: status,
    secret_scanning_delegated_alert_dismissal: status,
    secret_scanning_delegated_bypass: status,
    // GitHub Enterprise Cloud only.
    secret_scanning_validity_checks: status,
    secret_scanning_delegated_bypass_options: z.object({
      reviewers: z.array(
        z.object({
          reviewer_id: z.number().int(),
          reviewer_type: z.enum(['TEAM', 'ROLE']),
          mode: z.enum(['ALWAYS', 'EXEMPT']).optional(),
        }),
      ),
    }),
  })
  .partial();

const runnerSetup = {
  runner_type: z.enum(['standard', 'labeled']),
  runner_label: z.string().min(1).nullable(),
};

/**
 * Named for their endpoints' paths under the repository, except
 * `security_and_analysis`, which is a field of the repository itself.
 */
export const securityFields = {
  security_and_analysis: securityAndAnalysis,
  vulnerability_alerts: z.boolean(),
  automated_security_fixes: z.boolean(),
  private_vulnerability_reporting: z.boolean(),
  code_scanning_default_setup: z
    .object({
      state: z.enum(['configured', 'not-configured']),
      ...runnerSetup,
      // As GitHub takes them, which a capture leaves out.
      languages: z.array(
        z.enum(['actions', 'c-cpp', 'csharp', 'go', 'java-kotlin', 'javascript-typescript', 'python', 'ruby', 'swift']),
      ),
      query_suite: z.enum(['default', 'extended']),
      threat_model: z.enum(['remote', 'remote_and_local']),
    })
    .partial(),
  code_scanning_ai_scan: z.object({ pr_scan: z.enum(['enabled', 'disabled']) }).partial(),
  code_quality_setup: z
    .object({
      state: z.enum(['configured', 'not-configured']),
      ...runnerSetup,
      languages: z.array(z.enum(['csharp', 'go', 'java-kotlin', 'javascript-typescript', 'python', 'ruby'])),
      ai_findings_option: z.enum(['disabled', 'on_push']),
    })
    .partial(),
  dependabot_runner_settings: z
    .object({
      runner_type: z.enum(['standard', 'labeled']),
      runner_labels: z.array(z.string().min(1)).max(1),
      // GitHub reports no group as an empty one.
      runner_group: z.string(),
    })
    .partial(),
};

export const securitySettings = z.object(securityFields).partial();

/**
 * Null clears a value. GitHub documents a property name as 1 to 75 of `a-z`,
 * `A-Z`, `0-9`, `_`, `-`, `$` and `#`.
 */
export const customProperties = z
  .record(z.string(), z.union([z.string(), z.array(z.string()), z.null()]))
  .superRefine((value, context) => {
    // Checked here rather than as the record's key, whose own message would not say what a name allows.
    for (const name of Object.keys(value).filter((key) => !/^[\w$#-]{1,75}$/u.test(key))) {
      context.addIssue({
        code: 'custom',
        message: 'A custom property name is 1 to 75 letters, digits, _, -, $ or #',
        path: [name],
      });
    }
  });

/**
 * `absent: true` marks an entry that removes, and `draft: true` a draft in a
 * profile file. Every other branch leaves the key out, so entry unions pick
 * their branch by it, and an error names the field that fails rather than the
 * whole entry.
 */
const unmarked = z.undefined().optional();

function markingKeyError(key: 'absent' | 'draft'): { error: z.core.$ZodErrorMap } {
  return { error: (issue) => (issue.code === 'invalid_union' ? `${key} is true or left out` : undefined) };
}

/** `described` with `absent` left out, or only `identity` with `absent: true`, which removes the entry. */
function entryOf<Identity extends z.core.$ZodShape, Described extends z.core.$ZodShape>(
  identity: Identity,
  described: z.ZodObject<Described>,
) {
  return z.discriminatedUnion(
    'absent',
    [
      z.object({ ...identity, absent: z.literal(true), draft: unmarked }),
      described.extend({ absent: unmarked, draft: unmarked }),
    ],
    markingKeyError('absent'),
  );
}

export const autolink = z.object({
  key_prefix: entryNameText,
  url_template: z.string().includes('<num>', { error: 'url_template needs <num>' }),
  is_alphanumeric: z.boolean().optional(),
});

export const autolinkEntry = entryOf({ key_prefix: entryNameText }, autolink);

export const pagesSite = z
  .object({
    build_type: z.enum(['legacy', 'workflow']),
    source: z
      .object({
        branch: branchName,
        path: z.enum(['/', '/docs']),
      })
      .partial(),
    cname: z.string().nullable(),
    https_enforced: z.boolean(),
    // Whether anyone may see the site, rather than only people with read
    // access to the repository. GitHub Enterprise Cloud only.
    public: z.boolean(),
  })
  .partial();

const absentPages = z.object({ absent: z.literal(true) });

export const pagesEntry = z.discriminatedUnion(
  'absent',
  [absentPages, pagesSite.extend({ absent: unmarked })],
  markingKeyError('absent'),
);

export const bypassActor = z.object({
  actor_id: z.number().int().nullable(),
  actor_type: z.string(),
  bypass_mode: z.enum(['always', 'pull_request', 'exempt']),
});

const patternParameters = z
  .looseObject({ operator: z.enum(['starts_with', 'ends_with', 'contains', 'regex']) })
  .partial();

export const policyActorTypes = [
  'User',
  'Bot',
  'Team',
  'BusinessTeam',
  'EnterpriseTeam',
  'IntegrationInstallation',
  'App',
  'RepositoryRole',
] as const;

/**
 * The parameter values GitHub's REST description allows for known rule types.
 * Each parameter is optional, since a rule keeps the live parameters the
 * profile leaves out. Other parameters, and other rule types, stay open.
 */
const ruleParameters: ReadonlyMap<string, z.ZodType> = new Map(
  Object.entries({
    pull_request: z
      .looseObject({
        allowed_merge_methods: z
          .array(z.enum(['merge', 'squash', 'rebase']))
          .min(1, { error: 'allowed_merge_methods needs at least one merge method' }),
        required_approving_review_count: z.number().int().min(0).max(10),
      })
      .partial(),
    merge_queue: z
      .looseObject({
        check_response_timeout_minutes: z.number().int().min(1).max(360),
        grouping_strategy: z.enum(['ALLGREEN', 'HEADGREEN']),
        max_entries_to_build: z.number().int().min(0).max(100),
        max_entries_to_merge: z.number().int().min(0).max(100),
        merge_method: z.enum(['MERGE', 'SQUASH', 'REBASE']),
        min_entries_to_merge: z.number().int().min(0).max(100),
        min_entries_to_merge_wait_minutes: z.number().int().min(0).max(360),
      })
      .partial(),
    commit_message_pattern: patternParameters,
    commit_author_email_pattern: patternParameters,
    committer_email_pattern: patternParameters,
    branch_name_pattern: patternParameters,
    tag_name_pattern: patternParameters,
    code_quality: z.looseObject({ severity: z.enum(['errors', 'warnings', 'notes', 'all']) }).partial(),
    max_file_path_length: z.looseObject({ max_file_path_length: z.number().int().min(1).max(32_767) }).partial(),
    restrict_actions_actors: z
      .looseObject({
        allowed_actors: z.array(
          z.object({
            id: z.number().int(),
            type: z.enum(policyActorTypes),
          }),
        ),
      })
      .partial(),
    restrict_action_events: z
      .looseObject({
        allowed_events: z.array(
          z.enum([
            'branch_protection_rule',
            'check_run',
            'check_suite',
            'create',
            'delete',
            'deployment',
            'deployment_status',
            'discussion',
            'discussion_comment',
            'fork',
            'gollum',
            'image_version',
            'issue_comment',
            'issues',
            'label',
            'merge_group',
            'milestone',
            'page_build',
            'project',
            'project_card',
            'project_column',
            'public',
            'pull_request',
            'pull_request_review',
            'pull_request_review_comment',
            'pull_request_target',
            'push',
            'registry_package',
            'release',
            'repository_dispatch',
            'schedule',
            'status',
            'watch',
            'workflow_call',
            'workflow_dispatch',
            'workflow_run',
          ]),
        ),
      })
      .partial(),
    max_file_size: z.looseObject({ max_file_size: z.number().int().min(1).max(100) }).partial(),
  }),
);

export const rule = z
  .object({
    type: z.string(),
    parameters: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((value, context) => {
    const result = ruleParameters.get(value.type)?.safeParse(value.parameters ?? {});
    for (const issue of result?.error?.issues ?? []) {
      context.addIssue({ code: 'custom', message: issue.message, path: ['parameters', ...issue.path] });
    }
  });

export const actionPolicy = z.object({
  name: entryNameText,
  enforcement: z.enum(['active', 'evaluate', 'disabled']).optional(),
  conditions: z
    .object({
      workflow_path: z
        .object({
          include: z.array(z.string().min(1)),
          exclude: z.array(z.string().min(1)),
        })
        .superRefine((value, context) => {
          if (value.include.length + value.exclude.length === 0) {
            context.addIssue({
              code: 'custom',
              message: 'Choose included or excluded workflows; use ~ALL for all workflows',
            });
          }
          if (value.include.includes('~ALL') && value.include.length !== 1) {
            context.addIssue({
              code: 'custom',
              message: '~ALL must be the only included workflow pattern',
              path: ['include'],
            });
          }
          if (value.exclude.includes('~ALL')) {
            context.addIssue({ code: 'custom', message: '~ALL cannot exclude workflows', path: ['exclude'] });
          }
        })
        .optional(),
    })
    .optional(),
  rules: z.array(rule).optional(),
});

export const actionPolicyEntry = entryOf({ name: entryNameText }, actionPolicy);

export const ruleset = z.object({
  name: entryNameText,
  target: z.enum(['branch', 'tag', 'push']).optional(),
  enforcement: z.enum(['active', 'evaluate', 'disabled']).optional(),
  bypass_actors: z.array(bypassActor).optional(),
  conditions: z.record(z.string(), z.unknown()).optional(),
  rules: z.array(rule).optional(),
});

export const rulesetEntry = entryOf({ name: entryNameText }, ruleset);

// Far above any name in use. What GitHub takes is for GitHub to say.
const longestVariableOrSecretName = 1000;

/** GitHub names variables and secrets by the same rule. */
function variableOrSecretName(noun: 'variable' | 'secret') {
  return z
    .string()
    .max(longestVariableOrSecretName, `A ${noun} name can be at most ${longestVariableOrSecretName} characters`)
    .regex(/^[A-Z_a-z]\w*$/u, `A ${noun} name is letters, digits and underscores, and cannot start with a digit`)
    .refine(
      (name) => !/^GITHUB_/iu.test(name),
      `A ${noun} name cannot start with GITHUB_, which GitHub keeps for itself`,
    );
}

/** GitHub treats the names of variables and secrets as case-insensitive and stores them in uppercase, so entries pair by this key. */
export function variableOrSecretKey(name: string): string {
  return name.toUpperCase();
}

const variableName = variableOrSecretName('variable');

export const variable = z.object({
  name: variableName,
  // YAML reads 42 and true as a number and a boolean, so such a value has to be quoted.
  value: z
    .string({
      error: (issue) =>
        issue.input === undefined ? undefined : "value is text, so put a number, true or false in quotes, as '42'",
    })
    .superRefine(checkedWith(variableValueProblem)),
});

export const variableEntry = entryOf({ name: variableName }, variable);

const nameNeverValue = "A profile holds a secret's name, never its value";

function refusingUnknownSecretFields(issue: z.core.$ZodRawIssue): string | undefined {
  return issue.code === 'unrecognized_keys' ? `${nameNeverValue}, so name is all an entry can have` : undefined;
}

const refusingTokenAsName = checkedWith((name) => {
  const format = holdsSecretInName(name);
  return format === undefined ? undefined : `${nameNeverValue}, and this name looks like ${format}`;
});

export const secretName = variableOrSecretName('secret').superRefine(refusingTokenAsName);

/** Whether the name has its own problem already, which doesn't repeat it as one about a duplicate would. */
function isRefusedAsSecretName(list: string, name: string): boolean {
  return list === 'secrets' && holdsSecretInName(name) !== undefined;
}

/** Strict, since a field dropped as unknown could be a secret's value. */
export const secretEntry = z.strictObject(
  {
    name: secretName,
    absent: z.undefined({ error: "A profile can't delete a secret, so its entry can't have absent" }).optional(),
    draft: unmarked,
  },
  { error: refusingUnknownSecretFields },
);

const draftSecret = z.strictObject(
  { name: secretName, draft: z.literal(true) },
  { error: refusingUnknownSecretFields },
);

export const environmentReviewer = z.object({
  type: z.enum(['User', 'Team']),
  id: z.number().int(),
});

export const deploymentBranchPolicy = z
  .object({
    protected_branches: z.boolean(),
    custom_branch_policies: z.boolean(),
  })
  .refine((value) => value.protected_branches !== value.custom_branch_policies, {
    error: 'Set exactly one of protected_branches and custom_branch_policies to true',
  });

export const branchPolicy = z.object({
  name: z.string().superRefine(checkedWith(branchPatternProblem)),
  type: z.enum(['branch', 'tag']).optional(),
});

export const environment = z
  .object({
    name: entryNameInPath,
    wait_timer: z.number().int().min(0).max(43_200).optional(),
    prevent_self_review: z.boolean().optional(),
    can_admins_bypass: z.boolean().optional(),
    reviewers: z.array(environmentReviewer).max(6).optional(),
    deployment_branch_policy: deploymentBranchPolicy.nullable().optional(),
    branch_policies: z.array(branchPolicy).optional(),
    variables: z.array(variableEntry).optional(),
    secrets: z.array(secretEntry).optional(),
  })
  .superRefine((value, context) => {
    for (const [list, noun] of [
      ['variables', 'Variable'],
      ['secrets', 'Secret'],
    ] as const) {
      const keys = new Set<string>();
      for (const [index, { name }] of (value[list] ?? []).entries()) {
        if (keys.has(variableOrSecretKey(name)) && !isRefusedAsSecretName(list, name)) {
          context.addIssue({
            code: 'custom',
            message: `${noun} "${name}" appears more than once`,
            path: [list, index, 'name'],
          });
        }
        keys.add(variableOrSecretKey(name));
      }
    }
    // Name patterns only apply, and GitHub only accepts them, under custom policies.
    if (value.branch_policies !== undefined && value.deployment_branch_policy?.custom_branch_policies !== true) {
      context.addIssue({
        code: 'custom',
        message: 'branch_policies needs deployment_branch_policy with custom_branch_policies: true',
        path: ['branch_policies'],
      });
    }
    const patterns = new Set<string>();
    for (const [index, policy] of (value.branch_policies ?? []).entries()) {
      const key = `${policy.type ?? 'branch'} ${policy.name}`;
      if (patterns.has(key)) {
        context.addIssue({
          code: 'custom',
          message: `Pattern "${key}" appears more than once`,
          path: ['branch_policies', index, 'name'],
        });
      }
      patterns.add(key);
    }
    // GitHub keeps prevent_self_review on its required-reviewers rule, which needs a reviewer.
    if (value.prevent_self_review === true && value.reviewers?.length === 0) {
      context.addIssue({
        code: 'custom',
        message: 'prevent_self_review needs at least one reviewer',
        path: ['prevent_self_review'],
      });
    }
  });

const absentEnvironment = {
  name: entryNameInPath,
  secrets: z.undefined({ error: `An environment with absent: true can't list secrets. ${nameNeverValue}` }).optional(),
};

export const environmentEntry = entryOf(absentEnvironment, environment);

const referencedFile = z.string().regex(relativePathPattern, {
  error: ({ input }) =>
    `"${String(input)}" is not a path from this file's folder with / between folders, such as shared/main.yaml`,
});

export function namesReferencedFile(reference: unknown): reference is string {
  return referencedFile.safeParse(reference).success;
}

const referencePaths = z.array(referencedFile);

/** Resolving a file replaces the references with the variables they bring. */
export const environmentEntryInFile = entryOf(
  absentEnvironment,
  environment.extend({
    references: z
      .strictObject({ variables: referencePaths.optional() }, { error: suggestingKnownKeys(['variables']) })
      .optional(),
  }),
);

/** GitHub treats environment names as case-insensitive, so entries pair by this key. */
export function environmentKey(name: string): string {
  return name.toLowerCase();
}

// YAML reads digits alone, as `000000`, as a number, so the color has to be quoted.
const labelColor = z
  .string({
    error: (issue) => (issue.input === undefined ? undefined : "color is six hex digits in quotes, as '000000'"),
  })
  // eslint-disable-next-line regexp/use-ignore-case -- JSON Schema patterns carry no flags, so editors would refuse uppercase
  .regex(/^#?[\dA-Fa-f]{6}$/u, 'color is six hex digits, as d73a4a');

const labelName = entryNameInPath.max(50);

export const label = z.object({
  name: labelName,
  color: labelColor.optional(),
  description: z.string().max(100).optional(),
  /**
   * Names the label had before. A repository with one of them and no label
   * of this name has it renamed, so issues and pull requests keep it.
   */
  renamed_from: z.array(labelName).min(1).optional(),
});

export const labelEntry = entryOf({ name: labelName }, label);

/** GitHub treats label names as case-insensitive, so entries pair by this key. */
export function labelKey(name: string): string {
  return name.toLowerCase();
}

/**
 * The sections that are lists of named entries. Their order shows: a plan's
 * sections end with them, and problems and warnings list entries in it.
 */
export const listSections = [
  'autolinks',
  'actions_policies',
  'rulesets',
  'environments',
  'variables',
  'secrets',
  'labels',
] as const;

export type ListSection = (typeof listSections)[number];

/** Secrets are only named: a plan never changes one, so no apply can own them. */
export const writtenListSection = z.enum(listSections).exclude(['secrets']);

export type WrittenListSection = z.infer<typeof writtenListSection>;

interface ListSectionEntries {
  /** One entry in a message, as in `ruleset "Main"`. */
  readonly noun: string;
  readonly nameField: 'key_prefix' | 'name';
  /** Entries whose names give the same key are one entry. */
  readonly key: (name: string) => string;
  readonly schema: z.ZodType;
}

export const listSectionEntries: Readonly<Record<ListSection, ListSectionEntries>> = {
  autolinks: { noun: 'autolink', nameField: 'key_prefix', key: (name) => name, schema: autolinkEntry },
  actions_policies: { noun: 'Actions policy', nameField: 'name', key: (name) => name, schema: actionPolicyEntry },
  rulesets: { noun: 'ruleset', nameField: 'name', key: (name) => name, schema: rulesetEntry },
  environments: { noun: 'environment', nameField: 'name', key: environmentKey, schema: environmentEntryInFile },
  variables: { noun: 'variable', nameField: 'name', key: variableOrSecretKey, schema: variableEntry },
  secrets: { noun: 'secret', nameField: 'name', key: variableOrSecretKey, schema: secretEntry },
  labels: { noun: 'label', nameField: 'name', key: labelKey, schema: labelEntry },
};

export function isListSection(name: string): name is ListSection {
  return Object.hasOwn(listSectionEntries, name);
}

export function entryName(list: ListSection, entry: Readonly<Record<string, unknown>>): string {
  return String(entry[listSectionEntries[list].nameField]);
}

/**
 * Old names that cannot rename: one that is a label the profile also lists,
 * which would rename one label into another, or one that two labels claim.
 */
function addRenameIssues(entries: readonly z.infer<typeof labelEntry>[], context: z.RefinementCtx): void {
  const names = new Set(entries.map((entry) => labelKey(entry.name)));
  const claimed = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    for (const [at, old] of (('renamed_from' in entry ? entry.renamed_from : undefined) ?? []).entries()) {
      const path = ['labels', index, 'renamed_from', at];
      const owner = claimed.get(labelKey(old));
      if (owner === index) {
        context.addIssue({
          code: 'custom',
          message: `Label "${entry.name}" lists "${old}" in renamed_from twice`,
          path,
        });
      } else if (names.has(labelKey(old))) {
        context.addIssue({
          code: 'custom',
          message: `Label "${entry.name}" is renamed from "${old}", which the profile also lists as a label`,
          path,
        });
      } else if (owner !== undefined) {
        context.addIssue({
          code: 'custom',
          message: `"${old}" is renamed to both "${entries[owner]?.name ?? ''}" and "${entry.name}"`,
          path,
        });
      }
      claimed.set(labelKey(old), index);
    }
  }
}

export type NamedEntry = Readonly<Record<string, unknown>>;

/** What the profile's schema refuses in one value, and where in that value: an empty path is the value itself. */
export interface ValueProblem {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/** `all` is the file's own list, which holds its entries and its drafts, so a problem points at the place in the file. */
export function duplicateEntries(
  list: ListSection,
  entries: readonly NamedEntry[] | undefined,
  all: readonly NamedEntry[] | undefined,
  draft: boolean,
): ValueProblem[] {
  const { key, nameField, noun } = listSectionEntries[list];
  const described = draft ? `Draft ${noun}` : `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`;
  const keys = new Set<string>();
  const problems: ValueProblem[] = [];
  for (const entry of entries ?? []) {
    const name = entryName(list, entry);
    if (keys.has(key(name)) && !isRefusedAsSecretName(list, name)) {
      problems.push({
        path: [list, all?.indexOf(entry) ?? 0, nameField],
        message: `${described} "${name}" appears more than once`,
      });
    }
    keys.add(key(name));
  }
  return problems;
}

export const ownerType = z.enum(ownerTypes);

const repositoryName = z.string().regex(repoPattern, 'Use owner/name');

export const profile = z
  .object({
    /** The one repository the settings are for, when they include a repository's own. */
    apply_to: repositoryName,
    owner_type: ownerType,
    repository: repositorySettings,
    merge: mergeSettings,
    actions: actionsSettings,
    security: securitySettings,
    custom_properties: customProperties,
    pages: pagesEntry,
    autolinks: z.array(autolinkEntry),
    actions_policies: z.array(actionPolicyEntry),
    rulesets: z.array(rulesetEntry),
    environments: z.array(environmentEntry),
    variables: z.array(variableEntry),
    secrets: z.array(secretEntry),
    labels: z.array(labelEntry),
  })
  .partial()
  .superRefine((value, context) => {
    for (const message of mergeSettingsProblems(value.merge ?? {})) {
      context.addIssue({ code: 'custom', message, path: ['merge'] });
    }
    if (value.actions?.enabled === false) {
      for (const [key, name] of [
        ['code_scanning_default_setup', 'code scanning default setup'],
        ['code_quality_setup', 'code quality setup'],
      ] as const) {
        if (value.security?.[key]?.state === 'configured') {
          context.addIssue({
            code: 'custom',
            message: `Enable Actions or turn off ${name}`,
            path: ['security', key, 'state'],
          });
        }
      }
    }
    for (const list of listSections) {
      for (const { path, message } of duplicateEntries(list, value[list], value[list], false)) {
        context.addIssue({ code: 'custom', message, path: [...path] });
      }
    }
    addRenameIssues(value.labels ?? [], context);
    for (const conflict of ownerConflicts(value, value.owner_type)) {
      context.addIssue({ code: 'custom', message: conflict.message, path: [...conflict.path] });
    }
  });

/** Only a draft's name has to be valid: the rest may be unfinished, and plan and apply leave it out. */
export const draftEntry = z.looseObject({
  name: entryNameText,
  draft: z.literal(true),
});

/** Its secrets are names even while it is unfinished. */
const draftEnvironment = draftEntry.extend({
  secrets: z
    .array(
      z.strictObject({ name: z.string().superRefine(refusingTokenAsName) }, { error: refusingUnknownSecretFields }),
    )
    .nullish(),
});

export const draftAutolink = z.looseObject({
  key_prefix: entryNameText,
  draft: z.literal(true),
});

const draftValues = z.record(z.string(), z.unknown());

/** Known fields are selected before parsing; their draft values may be unfinished. */
export const draftSettings = z
  .strictObject(
    {
      repository: draftValues,
      merge: draftValues,
      actions: draftValues,
      security: draftValues,
      custom_properties: draftValues,
      pages: draftValues,
      /**
       * What finishing the draft stops managing, as `repository.has_wiki` or
       * `rulesets/Legacy`: the profile file's own value or entry goes, so a
       * base profile's applies again, or else the repository keeps its own.
       */
      unset: z.array(z.string().min(1)),
    },
    {
      error: (issue) =>
        issue.code === 'unrecognized_keys'
          ? `drafts holds settings, not secrets or environments; give an entry of those lists draft: true instead. ${nameNeverValue}`
          : undefined,
    },
  )
  .partial();

export const definitionSections = {
  'actions-policy': 'actions_policies',
  ruleset: 'rulesets',
  environment: 'environments',
  variable: 'variables',
} as const;
export type DefinitionKind = keyof typeof definitionSections;
export const definitionKind = z.enum(['actions-policy', 'ruleset', 'environment', 'variable']);

/** A `repository` file holds one repository's own settings, which apply over its profiles. */
export const profileFileKind = z.enum([...definitionKind.options, 'repository']);
export type ProfileFileKind = z.infer<typeof profileFileKind>;

/** The one section a reusable definition sets; undefined for a profile or a repository's own settings. */
export function definitionSectionOf(
  kind: ProfileFileKind | undefined,
): (typeof definitionSections)[DefinitionKind] | undefined {
  return kind === undefined || kind === 'repository' ? undefined : definitionSections[kind];
}
export const profileReferences = z.strictObject(
  {
    actions_policies: referencePaths.optional(),
    rulesets: referencePaths.optional(),
    environments: referencePaths.optional(),
    variables: referencePaths.optional(),
  },
  { error: suggestingKnownKeys(Object.values(definitionSections)) },
);
export type ProfileReferences = z.infer<typeof profileReferences>;

export const profileFile = z.object({
  kind: profileFileKind.optional(),
  apply_to: repositoryName.optional(),
  references: profileReferences.optional(),
  // Refused rather than dropped as an unknown key, so a profile written to build
  // on another never applies without what it built on.
  extends: z
    .never({
      error:
        'A profile cannot extend another. Copy the settings it needs into this file, or apply the profiles together.',
    })
    .optional(),
  owner_type: ownerType.optional(),
  repository: repositorySettings.optional(),
  merge: mergeSettings.optional(),
  actions: actionsSettings.optional(),
  security: securitySettings.optional(),
  custom_properties: customProperties.optional(),
  pages: pagesEntry.optional(),
  autolinks: z
    .array(z.discriminatedUnion('draft', [draftAutolink, autolinkEntry], markingKeyError('draft')))
    .optional(),
  actions_policies: z
    .array(z.discriminatedUnion('draft', [draftEntry, actionPolicyEntry], markingKeyError('draft')))
    .optional(),
  rulesets: z.array(z.discriminatedUnion('draft', [draftEntry, rulesetEntry], markingKeyError('draft'))).optional(),
  environments: z
    .array(z.discriminatedUnion('draft', [draftEnvironment, environmentEntryInFile], markingKeyError('draft')))
    .optional(),
  variables: z.array(z.discriminatedUnion('draft', [draftEntry, variableEntry], markingKeyError('draft'))).optional(),
  secrets: z.array(z.discriminatedUnion('draft', [draftSecret, secretEntry], markingKeyError('draft'))).optional(),
  labels: z.array(z.discriminatedUnion('draft', [draftEntry, labelEntry], markingKeyError('draft'))).optional(),
  drafts: draftSettings.optional(),
});

/** A key that only another kind of the entry uses, as the target of a ruleset to delete, is left unused rather than refused. */
function takeKeysOfOtherBranches(union: z.core.JSONSchema.BaseSchema): void {
  const branches = (union.oneOf ?? []).flatMap((branch) => branch.oneOf ?? [branch]);
  const keys = branches.flatMap((branch) => Object.keys(branch.properties ?? {}));
  for (const branch of branches) {
    branch.properties = { ...Object.fromEntries(keys.map((key) => [key, {}])), ...branch.properties };
  }
}

/**
 * It holds each key and the values it takes, but not the checks that span
 * keys, such as merge commit pairs and repeated names, which only Repotted
 * makes. It is Draft 7, which editors' YAML support reads.
 */
export function profileFileJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(profileFile, {
    target: 'draft-07',
    io: 'input',
    // `undefined` is `unmarked`: an entry branch that leaves a marking key out.
    unrepresentable: ({ zodSchema }) => (zodSchema._zod.def.type === 'undefined' ? { not: {} } : 'throw'),
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema instanceof z.ZodObject && zodSchema.def.catchall === undefined) {
        jsonSchema.additionalProperties = false;
      }
      if (zodSchema instanceof z.ZodDiscriminatedUnion) {
        takeKeysOfOtherBranches(jsonSchema);
      }
    },
  });
}

export type RepositorySettings = z.infer<typeof repositorySettings>;
export type MergeSettings = z.infer<typeof mergeSettings>;
export type ActionPolicy = z.infer<typeof actionPolicy>;
export type ActionPolicyEntry = z.infer<typeof actionPolicyEntry>;
export type ActionsSettings = z.infer<typeof actionsSettings>;
export type SecuritySettings = z.infer<typeof securitySettings>;
export type CustomProperties = z.infer<typeof customProperties>;
export type AutolinkEntry = z.infer<typeof autolinkEntry>;
export type PagesEntry = z.infer<typeof pagesEntry>;
export type Ruleset = z.infer<typeof ruleset>;
export type RulesetTarget = NonNullable<Ruleset['target']>;
export type RulesetEntry = z.infer<typeof rulesetEntry>;
export type Environment = z.infer<typeof environment>;
export type EnvironmentEntry = z.infer<typeof environmentEntry>;
export type EnvironmentEntryInFile = z.infer<typeof environmentEntryInFile>;
export type Variable = z.infer<typeof variable>;
export type VariableEntry = z.infer<typeof variableEntry>;
export type SecretEntry = z.infer<typeof secretEntry>;
export type Label = z.infer<typeof label>;
export type LabelEntry = z.infer<typeof labelEntry>;
export type Profile = z.infer<typeof profile>;
export type ProfileFile = z.infer<typeof profileFile>;
export type DraftEntry = z.infer<typeof draftEntry>;
export type DraftAutolink = z.infer<typeof draftAutolink>;
