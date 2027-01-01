import { z } from 'zod';

import {
  fitsInPath,
  type GitHub,
  GitHubError,
  pathSegment,
  readAllPages,
  repoPath,
  type RepoRef,
} from '../../github/client.js';
import { begin, readInOrder } from '../../github/reads.js';
import { type Environment, type EnvironmentEntry, environmentKey } from '../../profiles/schema.js';
import { holdsSecretInName } from '../../profiles/variable-values.js';
import { type Change, nameNotInPathWarning, type SectionPlan, type Warning } from '../change.js';
import { refusedRead, type Unavailable, warningForUnavailable } from '../endpoints.js';
import { bodyChanges, matches } from '../match.js';
import { type OneTimeChanges, previousNamesIn, secretsDeletedFrom } from '../one-time.js';
import {
  type LiveSecrets,
  type NamedSecret,
  namedSecrets,
  readSecrets,
  secretDeletes,
  type SecretsPlan,
} from './secrets.js';
import { type LiveVariables, readVariables, variableWrites } from './variables.js';

type Reviewer = NonNullable<Environment['reviewers']>[number];

interface EnvironmentSettings {
  readonly wait_timer: number;
  readonly prevent_self_review: boolean;
  readonly can_admins_bypass: boolean;
  readonly reviewers: Reviewer[];
  readonly deployment_branch_policy: { protected_branches: boolean; custom_branch_policies: boolean } | null;
}

interface BranchPolicy {
  readonly id: number;
  readonly name: string;
  readonly type: 'branch' | 'tag';
}

export interface LiveEnvironment {
  readonly name: string;
  readonly settings: EnvironmentSettings;
  /** Read only under custom branch policies, where they apply. */
  readonly branchPolicies: readonly BranchPolicy[];
  /** Undefined unless they were asked for. */
  readonly variables?: LiveVariables | undefined;
  /** Undefined unless they were asked for. */
  readonly secrets?: LiveSecrets | undefined;
}

export type LiveEnvironments =
  | { readonly available: true; readonly environments: readonly LiveEnvironment[] }
  | Unavailable;

// GitHub reports the settings as protection rules, and leaves a rule out
// while it holds its default.
const protectionRule = z.object({
  type: z.string(),
  wait_timer: z.number().int().optional(),
  prevent_self_review: z.boolean().optional(),
  reviewers: z
    .array(z.object({ type: z.enum(['User', 'Team']), reviewer: z.object({ id: z.number().int() }) }))
    .optional(),
});

const environmentList = z.object({
  total_count: z.number().int(),
  environments: z.array(
    z.object({
      name: z.string(),
      // GitHub's REST description leaves this out, but the endpoints read and
      // write it, and a PUT that leaves it out turns it back on.
      can_admins_bypass: z.boolean().optional(),
      protection_rules: z.array(protectionRule).nullish(),
      deployment_branch_policy: z
        .object({ protected_branches: z.boolean(), custom_branch_policies: z.boolean() })
        .nullish(),
    }),
  ),
});

const policyList = z.object({
  total_count: z.number().int(),
  branch_policies: z.array(
    z.object({ id: z.number().int(), name: z.string(), type: z.enum(['branch', 'tag']).optional() }),
  ),
});

function environmentPath(repo: RepoRef, name: string): string {
  return `${repoPath(repo)}/environments/${pathSegment(name)}`;
}

function namesOf(entries: readonly { readonly name: string }[]): readonly string[] {
  return entries.map(({ name }) => name);
}

function nameUnlessToken(name: string): string {
  const format = holdsSecretInName(name);
  return format === undefined ? name : `a secret whose name looks like ${format}`;
}

function settingsFrom(listed: z.infer<typeof environmentList>['environments'][number]): EnvironmentSettings {
  const rules = listed.protection_rules ?? [];
  const reviewers = rules.find((rule) => rule.type === 'required_reviewers');
  return {
    wait_timer: rules.find((rule) => rule.type === 'wait_timer')?.wait_timer ?? 0,
    prevent_self_review: reviewers?.prevent_self_review ?? false,
    can_admins_bypass: listed.can_admins_bypass ?? true,
    reviewers: (reviewers?.reviewers ?? []).map((entry) => ({ type: entry.type, id: entry.reviewer.id })),
    deployment_branch_policy: listed.deployment_branch_policy ?? null,
  };
}

interface EnvironmentReads {
  /** Leaves the other environments unread and out of the result, for a caller that looks at none of them. */
  readonly onlyNamed?: ReadonlySet<string> | undefined;
  readonly withVariables?: (key: string) => boolean;
  readonly withSecrets?: (key: string) => boolean;
}

async function readAll(
  github: GitHub,
  repo: RepoRef,
  { onlyNamed, withVariables, withSecrets }: EnvironmentReads,
): Promise<LiveEnvironment[]> {
  const listed = await readAllPages(`${repoPath(repo)}/environments`, async (url) => {
    const page = environmentList.parse(await github.request('GET', url));
    return { total: page.total_count, items: page.environments };
  });
  const wanted = onlyNamed === undefined ? listed : listed.filter((entry) => onlyNamed.has(environmentKey(entry.name)));
  return readInOrder(github, wanted, async (entry) => {
    const settings = settingsFrom(entry);
    const hasAddress = fitsInPath(entry.name);
    const variables =
      hasAddress && withVariables?.(environmentKey(entry.name)) === true
        ? begin(github, () => readVariables(github, environmentPath(repo, entry.name), 'its variables'))
        : undefined;
    const secrets =
      hasAddress && withSecrets?.(environmentKey(entry.name)) === true
        ? begin(github, () => readSecrets(github, repo, entry.name))
        : undefined;
    const branchPolicies =
      settings.deployment_branch_policy?.custom_branch_policies === true && hasAddress
        ? await readAllPages(`${environmentPath(repo, entry.name)}/deployment-branch-policies`, async (url) => {
            const page = policyList.parse(await github.request('GET', url));
            return {
              total: page.total_count,
              items: page.branch_policies.map((policy) => ({ ...policy, type: policy.type ?? 'branch' })),
            };
          })
        : [];
    return { name: entry.name, settings, branchPolicies, variables: await variables?.(), secrets: await secrets?.() };
  });
}

/**
 * An environment's name patterns, its variables and its secrets each take a
 * read of their own. What asks for them goes by `environmentKey`.
 */
export async function readEnvironments(
  github: GitHub,
  repo: RepoRef,
  reads: EnvironmentReads = {},
): Promise<LiveEnvironments> {
  try {
    return { available: true, environments: await readAll(github, repo, reads) };
  } catch (error) {
    if (error instanceof GitHubError && error.status === 403 && !error.rateLimited) {
      return refusedRead(error, `${repoPath(repo)}/environments`, 'environments');
    }
    throw error;
  }
}

export function describeEnvironment(live: LiveEnvironment): Environment {
  return {
    name: live.name,
    ...live.settings,
    ...(live.settings.deployment_branch_policy?.custom_branch_policies === true
      ? { branch_policies: live.branchPolicies.map((policy) => ({ name: policy.name, type: policy.type })) }
      : {}),
  };
}

// The endpoint replaces every setting, so each one the profile leaves out is
// sent with its live value, or its default for a new environment.
function writeSettings(entry: Environment, current: EnvironmentSettings | undefined): EnvironmentSettings {
  const reviewers = entry.reviewers ?? current?.reviewers ?? [];
  return {
    wait_timer: entry.wait_timer ?? current?.wait_timer ?? 0,
    // Removing every reviewer removes the rule that holds prevent_self_review.
    prevent_self_review:
      entry.prevent_self_review ?? (reviewers.length === 0 ? false : current?.prevent_self_review) ?? false,
    can_admins_bypass: entry.can_admins_bypass ?? current?.can_admins_bypass ?? true,
    reviewers,
    deployment_branch_policy:
      entry.deployment_branch_policy === undefined
        ? (current?.deployment_branch_policy ?? null)
        : entry.deployment_branch_policy,
  };
}

function desiredSettings(entry: Environment): Omit<Environment, 'name' | 'branch_policies' | 'variables' | 'secrets'> {
  const { name: _name, branch_policies: _policies, variables: _variables, secrets: _secrets, ...settings } = entry;
  return settings;
}

export class EnvironmentSettingsError extends Error {
  constructor(name: string) {
    super(`Environment "${name}" sets prevent_self_review but would have no reviewers; add reviewers to the profile`);
    this.name = 'EnvironmentSettingsError';
  }
}

/**
 * Environment writes come first, so custom branch policies are on before
 * their name patterns are added. Patterns the profile drops are deleted
 * before new ones are added, so no branch or tag outside both lists can
 * deploy in between. An environment's variables follow, once it is there, and
 * environments the profile removes go last.
 */
export function planEnvironments(
  desired: readonly EnvironmentEntry[],
  live: LiveEnvironments,
  repo: RepoRef,
  oneTime: OneTimeChanges = {},
): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'environments', ...warningForUnavailable(live) }] };
  }
  const byName = new Map(live.environments.map((entry) => [environmentKey(entry.name), entry]));
  const writes: Change[] = [];
  const policyDeletes: Change[] = [];
  const policyCreates: Change[] = [];
  const variables: Change[] = [];
  const deletes: Change[] = [];
  const warnings: Warning[] = [];

  for (const entry of desired) {
    const current = byName.get(environmentKey(entry.name));
    // GitHub matches names without case, so requests use the name it holds.
    const name = current?.name ?? entry.name;
    if (!fitsInPath(name)) {
      warnings.push(nameNotInPathWarning('environments', name));
      continue;
    }
    const path = environmentPath(repo, name);
    if (entry.absent === true) {
      if (current !== undefined) {
        deletes.push({
          section: 'environments',
          action: 'delete',
          target: name,
          entry: { name: entry.name },
          fields: [],
          request: { method: 'DELETE', path },
          also_deletes: {
            ...(current.variables?.available === true ? { variables: namesOf(current.variables.variables) } : {}),
            ...(current.secrets?.available === true
              ? { secrets: namesOf(current.secrets.secrets).map(nameUnlessToken) }
              : {}),
          },
        });
        for (const [list, read] of [
          ['variables', current.variables],
          ['secrets', current.secrets],
        ] as const) {
          if (read?.available === false) {
            warnings.push({
              section: 'environments',
              key: entry.name,
              message: `Deleting environment "${name}" also deletes its ${list}, which this plan can't name: ${read.reason}`,
            });
          }
        }
      }
      continue;
    }
    const body = writeSettings(entry, current?.settings);
    if (body.prevent_self_review && body.reviewers.length === 0) {
      throw new EnvironmentSettingsError(name);
    }
    if (current === undefined || !matches(desiredSettings(entry), current.settings)) {
      writes.push({
        section: 'environments',
        action: current === undefined ? 'create' : 'update',
        target: name,
        entry: { name: entry.name },
        fields: bodyChanges(body, current?.settings),
        request: { method: 'PUT', path, body },
      });
    }
    if (current?.variables?.available === false) {
      warnings.push({
        section: 'environments',
        key: entry.name,
        field: 'variables',
        ...warningForUnavailable(current.variables),
      });
    } else {
      const liveVariables = current?.variables?.variables ?? [];
      for (const { name: variable, ...write } of variableWrites(
        entry.variables ?? [],
        liveVariables,
        path,
        previousNamesIn(oneTime, 'variables', namesOf(liveVariables), entry.name),
      )) {
        variables.push({
          section: 'environments',
          target: `${name}: variable ${variable}`,
          entry: { name: entry.name, variable: { name: variable } },
          ...write,
        });
      }
    }
    if (entry.branch_policies === undefined) {
      continue;
    }
    const unused = [...(current?.branchPolicies ?? [])];
    for (const policy of entry.branch_policies) {
      const type = policy.type ?? 'branch';
      const index = unused.findIndex((candidate) => candidate.name === policy.name && candidate.type === type);
      if (index === -1) {
        policyCreates.push({
          section: 'environments',
          action: 'create',
          target: `${name}: ${type} ${policy.name}`,
          entry: { name: entry.name, branch_policy: { name: policy.name, type } },
          fields: [
            { field: 'name', to: policy.name },
            { field: 'type', to: type },
          ],
          request: { method: 'POST', path: `${path}/deployment-branch-policies`, body: { name: policy.name, type } },
        });
      } else {
        unused.splice(index, 1);
      }
    }
    for (const policy of unused) {
      policyDeletes.push({
        section: 'environments',
        action: 'delete',
        target: `${name}: ${policy.type} ${policy.name}`,
        entry: { name: entry.name, branch_policy: { name: policy.name, type: policy.type } },
        fields: [],
        request: { method: 'DELETE', path: `${path}/deployment-branch-policies/${policy.id}` },
      });
    }
  }

  return { changes: [...writes, ...policyDeletes, ...policyCreates, ...variables, ...deletes], warnings };
}

/** Every secret named for an environment that the repository doesn't have yet is missing. */
export function planEnvironmentSecrets(
  desired: readonly EnvironmentEntry[],
  live: LiveEnvironments,
  repo: RepoRef,
  oneTime: OneTimeChanges = {},
): SecretsPlan {
  if (!live.available) {
    return { secrets: [], changes: [], warnings: [] };
  }
  const byName = new Map(live.environments.map((entry) => [environmentKey(entry.name), entry]));
  const secrets: NamedSecret[] = [];
  const warnings: Warning[] = [];
  for (const { name, ...entry } of desired) {
    if (entry.absent === true || entry.secrets === undefined) {
      continue;
    }
    const read = byName.get(environmentKey(name))?.secrets;
    if (read?.available === false) {
      warnings.push({ section: 'environments', key: name, field: 'secrets', ...warningForUnavailable(read) });
    } else {
      secrets.push(...namedSecrets(entry.secrets, read?.secrets ?? [], name));
    }
  }
  const goesWhole = new Set(desired.filter((entry) => entry.absent === true).map(({ name }) => environmentKey(name)));
  const changes: Change[] = [];
  for (const { name: environment, secrets: read } of live.environments) {
    const deleted = secretsDeletedFrom(oneTime, environment).map(({ name }) => ({ name, environment }));
    if (deleted.length === 0 || goesWhole.has(environmentKey(environment))) {
      continue;
    }
    if (read?.available === true) {
      changes.push(
        ...secretDeletes(deleted, read.secrets, repo).map(({ name, ...write }): Change => ({
          section: 'environments',
          target: `${environment}: secret ${name}`,
          entry: { name: environment, secret: { name } },
          ...write,
        })),
      );
    } else if (read === undefined) {
      warnings.push({
        section: 'environments',
        key: environment,
        field: 'secrets',
        cause: 'not_applicable',
        message: "GitHub's API has no address for this environment, so delete its secrets on GitHub",
      });
    } else if (!warnings.some(({ key }) => key !== undefined && environmentKey(key) === environmentKey(environment))) {
      warnings.push({ section: 'environments', key: environment, field: 'secrets', ...warningForUnavailable(read) });
    }
  }
  return { secrets, changes, warnings };
}
