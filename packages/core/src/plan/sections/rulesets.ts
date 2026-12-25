import { z } from 'zod';

import { type GitHub, GitHubError, readAllPages, repoPath, type RepoRef } from '../../github/client.js';
import { readInOrder } from '../../github/reads.js';
import { bypassActorIdGitHubKeeps, withIdsGitHubKeeps } from '../../profiles/bypass-actors.js';
import type { Ruleset, RulesetEntry } from '../../profiles/schema.js';
import type { SectionPlan } from '../change.js';
import { type Unavailable, warningForUnavailable } from '../endpoints.js';
import { planEntriesById } from '../entries.js';
import { overlay } from '../match.js';

// The name only saves reads, so one in an unexpected form counts as left out.
const summary = z.object({
  id: z.number().int(),
  name: z.string().optional().catch(undefined),
  source_type: z.string().optional(),
});

type Rule = NonNullable<Ruleset['rules']>[number];

export interface StoredRuleset {
  readonly name: string;
  readonly target: 'branch' | 'tag' | 'push';
  readonly enforcement: 'active' | 'evaluate' | 'disabled';
  readonly bypass_actors: {
    actor_id: number | null;
    actor_type: string;
    bypass_mode: 'always' | 'pull_request' | 'exempt';
  }[];
  readonly conditions?: Record<string, unknown>;
  readonly rules: Rule[];
}

// Looser than the profile schema: GitHub omits actor_id for some actor types
// and documents `always` as the default bypass mode.
const liveRuleset = z.object({
  id: z.number().int(),
  name: z.string(),
  target: z.enum(['branch', 'tag', 'push']),
  enforcement: z.enum(['active', 'evaluate', 'disabled']),
  bypass_actors: z
    .array(
      z.object({
        actor_id: z.number().int().nullish(),
        actor_type: z.string(),
        bypass_mode: z.enum(['always', 'pull_request', 'exempt']).optional(),
      }),
    )
    .nullish(),
  conditions: z.record(z.string(), z.unknown()).nullish(),
  rules: z.array(z.object({ type: z.string(), parameters: z.record(z.string(), z.unknown()).optional() })).nullish(),
});

export interface LiveRuleset {
  readonly id: number;
  readonly ruleset: StoredRuleset;
}

export type LiveRulesets = { readonly available: true; readonly rulesets: readonly LiveRuleset[] } | Unavailable;

function normalize(data: unknown): LiveRuleset {
  const live = liveRuleset.parse(data);
  const conditions = live.conditions ?? undefined;
  return {
    id: live.id,
    ruleset: {
      name: live.name,
      target: live.target,
      enforcement: live.enforcement,
      bypass_actors: (live.bypass_actors ?? []).map((actor) => ({
        actor_id: bypassActorIdGitHubKeeps(actor.actor_type, actor.actor_id ?? null),
        actor_type: actor.actor_type,
        bypass_mode: actor.bypass_mode ?? 'always',
      })),
      ...(conditions === undefined ? {} : { conditions }),
      rules: live.rules ?? [],
    },
  };
}

/**
 * GitHub lists rulesets without their rules, so each takes a read of its own.
 * `onlyNamed` leaves the ones GitHub lists under another name unread and out
 * of the result, for a caller that looks at none of them.
 */
export async function readRulesets(
  github: GitHub,
  repo: RepoRef,
  onlyNamed?: ReadonlySet<string>,
): Promise<LiveRulesets> {
  const base = `${repoPath(repo)}/rulesets`;
  let listed: z.infer<typeof summary>[];
  try {
    listed = await readAllPages(`${base}?includes_parents=false`, async (url) => ({
      items: z.array(summary).parse(await github.request('GET', url)),
    }));
  } catch (error) {
    // Private repositories on free plans have no rulesets; GitHub answers 403 with an upgrade prompt.
    if (error instanceof GitHubError && error.status === 403 && /upgrade/iu.test(error.message)) {
      return { available: false, cause: 'unavailable', reason: 'this repository’s plan does not support rulesets' };
    }
    throw error;
  }
  const ids = listed
    .filter(
      (item) =>
        (item.source_type ?? 'Repository') === 'Repository' &&
        (onlyNamed === undefined || item.name === undefined || onlyNamed.has(item.name)),
    )
    .map((item) => item.id);
  const rulesets = await readInOrder(github, ids, async (id) =>
    normalize(await github.request('GET', `${base}/${id}`)),
  );
  return { available: true, rulesets };
}

// Parameters the rulesets API requires but gives a documented default. A new
// rule gets them unless the profile sets them, and the plan shows them.
const ruleDefaults: Record<string, Record<string, unknown>> = {
  pull_request: {
    dismiss_stale_reviews_on_push: false,
    require_code_owner_review: false,
    require_last_push_approval: false,
    required_approving_review_count: 0,
    required_review_thread_resolution: false,
  },
  required_status_checks: { strict_required_status_checks_policy: false },
  update: { update_allows_fetch_and_merge: false },
};

// Each desired rule lays its parameters over the live rule of the same type,
// so parameters the profile leaves out keep their values.
function writeRules(desired: readonly Rule[], live: readonly Rule[]): Rule[] {
  const unused = [...live];
  return desired.map((rule) => {
    const index = unused.findIndex((candidate) => candidate.type === rule.type);
    const current = index === -1 ? undefined : unused.splice(index, 1)[0];
    const base = current === undefined ? ruleDefaults[rule.type] : current.parameters;
    const parameters = rule.parameters === undefined ? base : overlay(rule.parameters, base ?? {});
    return parameters === undefined
      ? { type: rule.type }
      : { type: rule.type, parameters: z.record(z.string(), z.unknown()).parse(parameters) };
  });
}

function writeRuleset(entry: Ruleset, current: StoredRuleset | undefined): StoredRuleset {
  const conditions =
    entry.conditions === undefined ? current?.conditions : overlay(entry.conditions, current?.conditions);
  return {
    name: entry.name,
    target: entry.target ?? current?.target ?? 'branch',
    enforcement: entry.enforcement ?? current?.enforcement ?? 'active',
    bypass_actors: entry.bypass_actors ?? current?.bypass_actors ?? [],
    ...(conditions === undefined ? {} : { conditions: z.record(z.string(), z.unknown()).parse(conditions) }),
    rules: entry.rules === undefined ? (current?.rules ?? []) : writeRules(entry.rules, current?.rules ?? []),
  };
}

function withBypassActorIdsGitHubKeeps(entry: RulesetEntry): RulesetEntry {
  return entry.absent === true || entry.bypass_actors === undefined
    ? entry
    : { ...entry, bypass_actors: withIdsGitHubKeeps(entry.bypass_actors) };
}

export function planRulesets(desired: readonly RulesetEntry[], live: LiveRulesets, repo: RepoRef): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'rulesets', ...warningForUnavailable(live) }] };
  }
  const changes = planEntriesById({
    section: 'rulesets',
    base: `${repoPath(repo)}/rulesets`,
    desired: desired.map(withBypassActorIdsGitHubKeeps),
    live: new Map(live.rulesets.map(({ id, ruleset }) => [ruleset.name, { id, stored: ruleset }])),
    write: writeRuleset,
  });
  return { changes, warnings: [] };
}

/** A ruleset as GitHub's Export ruleset writes it, which carries GitHub's own fields, such as its id and source. */
export function rulesetFromGitHubExport(exported: Record<string, unknown>): StoredRuleset {
  return normalize({ id: 0, ...exported }).ruleset;
}
