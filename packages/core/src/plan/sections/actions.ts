import { z } from 'zod';

import { type GitHub, repoPath, type RepoRef } from '../../github/client.js';
import { begin } from '../../github/reads.js';
import { actionsEndpointFields, type ActionsSettings } from '../../profiles/schema.js';
import type { Change, SectionPlan, Warning } from '../change.js';
import { activeSettingsForPlan, type Endpoint, type EndpointValue, readResource } from '../endpoints.js';
import { fieldChanges } from '../match.js';

// These apply after the policy.
export const actionsEndpoints: readonly Endpoint[] = [
  {
    kind: 'field',
    key: 'access_level',
    path: '/actions/permissions/access',
    target: 'access from other repositories',
    method: 'PUT',
  },
  {
    kind: 'field',
    key: 'approval_policy',
    path: '/actions/permissions/fork-pr-contributor-approval',
    target: 'approval for fork pull request workflows',
    method: 'PUT',
  },
  {
    kind: 'object',
    key: 'fork_pr_workflows_private_repos',
    path: '/actions/permissions/fork-pr-workflows-private-repos',
    target: 'fork pull request workflows in private repositories',
    method: 'PUT',
    schema: actionsEndpointFields.fork_pr_workflows_private_repos,
  },
  {
    kind: 'object',
    key: 'artifact_and_log_retention',
    path: '/actions/permissions/artifact-and-log-retention',
    target: 'artifact and log retention',
    method: 'PUT',
    schema: actionsEndpointFields.artifact_and_log_retention,
  },
  {
    kind: 'field',
    key: 'max_cache_retention_days',
    path: '/actions/cache/retention-limit',
    target: 'cache retention',
    method: 'PUT',
  },
  {
    kind: 'field',
    key: 'max_cache_size_gb',
    path: '/actions/cache/storage-limit',
    target: 'cache storage',
    method: 'PUT',
  },
  {
    kind: 'object',
    key: 'oidc_customization_sub',
    path: '/actions/oidc/customization/sub',
    target: 'OIDC subject claim',
    method: 'PUT',
    schema: actionsEndpointFields.oidc_customization_sub,
    // GitHub uses the claim keys only in place of the default subject.
    adjust: (desired) => {
      if (desired['include_claim_keys'] === undefined) {
        return { desired };
      }
      if (desired['use_default'] === true) {
        const { include_claim_keys: _keys, ...rest } = desired;
        return {
          desired: rest,
          dropped: {
            fields: ['include_claim_keys'],
            reason: 'GitHub ignores the claim keys while the subject claim uses its default',
          },
        };
      }
      return { desired: { ...desired, use_default: false } };
    },
  },
];

const livePermissions = z.object({
  enabled: z.boolean(),
  allowed_actions: z.enum(['all', 'local_only', 'selected']).optional(),
  sha_pinning_required: z.boolean().optional(),
});

const liveSelected = z.object({
  github_owned_allowed: z.boolean().optional(),
  verified_allowed: z.boolean().optional(),
  patterns_allowed: z.array(z.string()).optional(),
});

const liveWorkflow = z.object({
  default_workflow_permissions: z.enum(['read', 'write']),
  can_approve_pull_request_reviews: z.boolean(),
});

export async function readActionsEnabled(github: GitHub, repo: RepoRef): Promise<EndpointValue> {
  const live = await readResource(github, repo, '/actions/permissions', 'Actions policy');
  return live.available ? { available: true, value: livePermissions.parse(live.value).enabled } : live;
}

export async function readActions(github: GitHub, repo: RepoRef): Promise<ActionsSettings> {
  const base = `${repoPath(repo)}/actions/permissions`;
  const readWorkflow = begin(github, () => github.request('GET', `${base}/workflow`));
  const permissions = livePermissions.parse(await github.request('GET', base));
  const workflow = liveWorkflow.parse(await readWorkflow());
  // GitHub only serves the selected-actions list while the policy is `selected`.
  const selected =
    permissions.allowed_actions === 'selected'
      ? liveSelected.parse(await github.request('GET', `${base}/selected-actions`))
      : undefined;
  return {
    ...permissions,
    ...(selected === undefined ? {} : { selected_actions: selected }),
    ...workflow,
  };
}

function only<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const result: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

/** Repotted's own key goes into the list GitHub holds: the one the profiles set, or the live one when none does. */
function withAdditionalPatterns(
  desired: NonNullable<ActionsSettings['selected_actions']>,
  live: ActionsSettings['selected_actions'],
): NonNullable<ActionsSettings['selected_actions']> {
  const { additional_patterns_allowed: additional, ...selected } = desired;
  return additional === undefined
    ? selected
    : {
        ...selected,
        patterns_allowed: [...new Set([...(selected.patterns_allowed ?? live?.patterns_allowed ?? []), ...additional])],
      };
}

/**
 * The endpoints must run in this order: the policy, then its selected-actions
 * list, then workflow token permissions. Each write is a PUT, so its body
 * carries live values for the keys the profile omits.
 */
export function planActions(input: ActionsSettings, live: ActionsSettings, repo: RepoRef): SectionPlan {
  const base = `${repoPath(repo)}/actions/permissions`;
  const changes: Change[] = [];
  const warnings: Warning[] = [];
  const desired = activeSettingsForPlan(
    'actions',
    only(input, [
      'enabled',
      'allowed_actions',
      'selected_actions',
      'sha_pinning_required',
      'default_workflow_permissions',
      'can_approve_pull_request_reviews',
    ]),
    live,
    warnings,
  );

  const enabled = desired.enabled ?? live.enabled ?? true;
  const allowed = desired.allowed_actions ?? live.allowed_actions;
  const shaPinning = desired.sha_pinning_required ?? live.sha_pinning_required;
  const policy = only(desired, enabled ? ['enabled', 'allowed_actions', 'sha_pinning_required'] : ['enabled']);
  const policyFields = fieldChanges(policy, live);
  if (policyFields.length > 0) {
    changes.push({
      section: 'actions',
      action: 'update',
      target: 'Actions permissions',
      fields: policyFields,
      request: {
        method: 'PUT',
        path: base,
        body: {
          enabled,
          ...(enabled && allowed !== undefined ? { allowed_actions: allowed } : {}),
          ...(enabled && shaPinning !== undefined ? { sha_pinning_required: shaPinning } : {}),
        },
      },
    });
  }

  if (desired.selected_actions !== undefined) {
    if (!enabled || allowed !== 'selected') {
      warnings.push({
        section: 'actions',
        key: 'selected_actions',
        cause: 'not_applicable',
        message: 'it only applies while Actions is enabled and allows only selected actions',
      });
    } else {
      const selected = withAdditionalPatterns(desired.selected_actions, live.selected_actions);
      const fields = fieldChanges(selected, live.selected_actions);
      if (fields.length > 0) {
        changes.push({
          section: 'actions',
          action: 'update',
          target: 'selected actions',
          fields: fields.map((field) => ({ ...field, field: `selected_actions.${field.field}` })),
          request: {
            method: 'PUT',
            path: `${base}/selected-actions`,
            body: { ...live.selected_actions, ...selected },
          },
        });
      }
    }
  }

  const workflowKeys = ['default_workflow_permissions', 'can_approve_pull_request_reviews'] as const;
  const workflowFields = fieldChanges(only(desired, workflowKeys), live);
  if (workflowFields.length > 0) {
    changes.push({
      section: 'actions',
      action: 'update',
      target: 'workflow permissions',
      fields: workflowFields,
      request: {
        method: 'PUT',
        path: `${base}/workflow`,
        body: { ...only(live, workflowKeys), ...only(desired, workflowKeys) },
      },
    });
  }

  return { changes, warnings };
}
