import { z } from 'zod';

import { type GitHub, readAllPages, repoPath, type RepoRef } from '../../github/client.js';
import { begin } from '../../github/reads.js';
import type { ActionPolicy, ActionPolicyEntry } from '../../profiles/schema.js';
import { isRecord } from '../../shared/records.js';
import type { SectionPlan } from '../change.js';
import { readResource, type Unavailable, unavailableFrom, warningForUnavailable } from '../endpoints.js';
import { planEntriesById } from '../entries.js';
import { matches, overlay } from '../match.js';
import type { PreviousNames } from '../one-time.js';

const policySummary = z.object({ id: z.number().int(), source_type: z.string() });
const policyList = z.object({ total_count: z.number().int(), policies: z.array(policySummary) });
const livePolicy = z.object({
  id: z.number().int(),
  name: z.string(),
  enforcement: z.enum(['active', 'evaluate', 'disabled']),
  conditions: z.record(z.string(), z.unknown()).nullish(),
  rules: z.array(z.object({ type: z.string(), parameters: z.record(z.string(), z.unknown()).optional() })).nullish(),
});

type StoredPolicy = Omit<z.infer<typeof livePolicy>, 'id' | 'rules' | 'conditions'> & {
  conditions?: Record<string, unknown>;
  rules: NonNullable<ActionPolicy['rules']>;
};
interface LivePolicy {
  readonly id: number;
  readonly policy: StoredPolicy;
}
type LivePolicies = { readonly available: true; readonly policies: readonly LivePolicy[] } | Unavailable;

export async function readActionPolicies(github: GitHub, repo: RepoRef): Promise<LivePolicies> {
  const path = `${repoPath(repo)}/actions/policies`;
  let listed: z.infer<typeof policySummary>[];
  try {
    listed = await readAllPages(`${path}?has_parents=false`, async (url) => {
      const page = policyList.parse(await github.request('GET', url));
      return { total: page.total_count, items: page.policies };
    });
  } catch (error) {
    return unavailableFrom(error, path, 'Actions policies');
  }
  const policies: LivePolicy[] = [];
  const policyReads = listed
    .filter((item) => item.source_type === 'Repository')
    .map((item) => begin(github, () => readResource(github, repo, `/actions/policies/${item.id}`, 'Actions policy')));
  for (const readPolicy of policyReads) {
    const read = await readPolicy();
    if (!read.available) {
      return read;
    }
    const { id, conditions, rules, ...policy } = livePolicy.parse(read.value);
    policies.push({
      id,
      policy: {
        ...policy,
        ...(conditions === null || conditions === undefined ? {} : { conditions }),
        rules: rules ?? [],
      },
    });
  }
  return { available: true, policies };
}

// Existing stored conditions may use empty arrays, which GitHub rejects on a new write.
export function describeActionPolicy(policy: StoredPolicy): StoredPolicy {
  const workflow = policy.conditions?.['workflow_path'];
  if (
    !isRecord(workflow) ||
    !Array.isArray(workflow['include']) ||
    !Array.isArray(workflow['exclude']) ||
    workflow['include'].length + workflow['exclude'].length > 0
  ) {
    return policy;
  }
  return { ...policy, conditions: { ...policy.conditions, workflow_path: { include: ['~ALL'], exclude: [] } } };
}

function writePolicy(entry: ActionPolicy, current: StoredPolicy | undefined): StoredPolicy {
  const conditions =
    entry.conditions === undefined ? current?.conditions : overlay(entry.conditions, current?.conditions);
  const rules =
    entry.rules?.map((rule) => {
      const previous = current?.rules.find((item) => item.type === rule.type)?.parameters;
      const parameters = rule.parameters === undefined ? previous : overlay(rule.parameters, previous);
      return {
        type: rule.type,
        ...(parameters === undefined ? {} : { parameters: z.record(z.string(), z.unknown()).parse(parameters) }),
      };
    }) ??
    current?.rules ??
    [];
  for (const rule of rules) {
    const required = { restrict_actions_actors: 'allowed_actors', restrict_action_events: 'allowed_events' }[rule.type];
    if (required !== undefined && rule.parameters?.[required] === undefined) {
      throw new Error(`Actions policy "${entry.name}": ${rule.type} needs ${required}`);
    }
  }
  return describeActionPolicy({
    name: entry.name,
    enforcement: entry.enforcement ?? current?.enforcement ?? 'active',
    ...(conditions === undefined ? {} : { conditions: z.record(z.string(), z.unknown()).parse(conditions) }),
    rules,
  });
}

export function planActionPolicies(
  desired: readonly ActionPolicyEntry[],
  live: LivePolicies,
  repo: RepoRef,
  previousNames: PreviousNames = new Map(),
): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'actions_policies', ...warningForUnavailable(live) }] };
  }
  const byName = new Map(live.policies.map(({ id, policy }) => [policy.name, { id, stored: policy }]));
  if (byName.size !== live.policies.length) {
    throw new Error('Cannot manage Actions policies with duplicate names; their targets are ambiguous');
  }
  // A capture describes empty workflow targets as all workflows, which alone is no change to the policy.
  const differing = desired.filter((entry) => {
    const current = byName.get(entry.name);
    return current === undefined || !matches(entry, describeActionPolicy(current.stored));
  });
  const changes = planEntriesById({
    section: 'actions_policies',
    base: `${repoPath(repo)}/actions/policies`,
    desired: differing,
    live: byName,
    previousNames,
    write: writePolicy,
  });
  return { changes, warnings: [] };
}
