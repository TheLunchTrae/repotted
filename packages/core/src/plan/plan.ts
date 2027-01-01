import { type GitHub, repoPath, type RepoRef } from '../github/client.js';
import { begin, readsAtOnceForOneRepository, withReadLimit } from '../github/reads.js';
import { describeOwnerType, type OwnerType, repositoryOwnerType } from '../profiles/owner.js';
import { ProfileError } from '../profiles/profile-error.js';
import type { Drafts } from '../profiles/profile.js';
import {
  entryName,
  environmentKey,
  isListSection,
  labelKey,
  listSectionEntries,
  type Profile,
} from '../profiles/schema.js';
import { variablesLikeSecrets } from '../profiles/variable-values.js';
import { type Change, changesWholeEntry, type Section, sections, type Warning } from './change.js';
import { planEndpoint, readEndpoints } from './endpoints.js';
import {
  checkRenames,
  oldNames,
  type OneTimeChanges,
  type PreviousNames,
  previousNamesIn,
  secretsDeletedFrom,
} from './one-time.js';
import {
  type AuthoritativeSection,
  authoritativeSchema,
  excludedEntry,
  type Ownership,
  owns,
  ownershipWarnings,
  pruneEntries,
} from './ownership.js';
import { planActionPolicies, readActionPolicies } from './sections/action-policies.js';
import { actionsEndpoints, planActions, readActions, readActionsEnabled } from './sections/actions.js';
import { planAutolinks, readAutolinks } from './sections/autolinks.js';
import { planEnvironments, planEnvironmentSecrets, readEnvironments } from './sections/environments.js';
import { planLabels, readLabels } from './sections/labels.js';
import { planPages, readPages } from './sections/pages.js';
import { planCustomProperties, readCustomProperties } from './sections/properties.js';
import { planRepository, readRepository } from './sections/repository.js';
import { planRulesets, readRulesets } from './sections/rulesets.js';
import { type NamedSecret, planSecrets, readSecrets, type SecretsPlan } from './sections/secrets.js';
import { liveSecurityAndAnalysis, planSecurity, securityEndpoints } from './sections/security.js';
import { planVariables, readRepositoryVariables } from './sections/variables.js';
import { orderSettingChanges } from './setting-order.js';

export interface Skipped {
  readonly section: Section;
  readonly target: string;
  /** From `drafts.unset`: the draft stops managing the target rather than changing it. */
  readonly unset?: true | undefined;
}

export interface Plan extends Ownership {
  readonly source?:
    | { readonly profile: string }
    | { readonly text: string; readonly directory: string }
    | { readonly staged: string }
    | undefined;
  readonly repository: string;
  readonly desired: Profile;
  readonly one_time?: OneTimeChanges;
  readonly changes: readonly Change[];
  /**
   * Each secret the profile names, the repository's before its environments',
   * less those GitHub wouldn't list. None is a change, so what they say never
   * makes a repository differ from its profile. One that an apply deletes is a
   * change instead.
   */
  readonly secrets: readonly NamedSecret[];
  /** The profile's drafts, which the plan leaves out. */
  readonly skipped: readonly Skipped[];
  readonly warnings: readonly Warning[];
}

function draftTargets(drafts: Drafts, section: Section): string[] {
  return isListSection(section)
    ? (drafts[section] ?? []).map((entry) => entryName(section, entry))
    : Object.keys(drafts[section] ?? {});
}

/** A key of `drafts.unset` reads as `repository.has_wiki` or `rulesets/Legacy`. */
function unsetTarget(key: string): { section: Section; target: string } | undefined {
  const at = key.includes('/') ? key.indexOf('/') : key.indexOf('.');
  const section = sections.find((name) => name === key.slice(0, at));
  return section === undefined ? undefined : { section, target: key.slice(at + 1) };
}

export function skippedDrafts(drafts: Drafts): Skipped[] {
  const unset = (drafts.unset ?? []).flatMap((key) => {
    const target = unsetTarget(key);
    return target === undefined ? [] : [{ ...target, unset: true as const }];
  });
  return sections.flatMap((section) => [
    ...draftTargets(drafts, section).map((target) => ({ section, target })),
    ...unset.filter((item) => item.section === section),
  ]);
}

export class OwnerMismatchError extends Error {
  readonly profile: OwnerType;
  readonly repository: OwnerType;

  /** `edits` is for an owner type set by one-off edits with no profile, which has no copy to make. */
  constructor(repo: RepoRef, profile: OwnerType, repository: OwnerType, source: 'profile' | 'edits' = 'profile') {
    const belongs = `${repo.owner}/${repo.name} belongs to ${repository === 'user' ? 'a personal account' : 'an organization'}`;
    super(
      source === 'profile'
        ? `This profile is for ${describeOwnerType(profile)}, and ${belongs}. To use its settings there, make a copy of the profile and change the copy's type to ${describeOwnerType(repository)}.`
        : `These one-off edits are for ${describeOwnerType(profile)}, and ${belongs}. Use edits for ${describeOwnerType(repository)}, or take out their owner_type.`,
    );
    this.name = 'OwnerMismatchError';
    this.profile = profile;
    this.repository = repository;
  }
}

const byName = {
  nameOf: (entry: { readonly name: string }): string => entry.name,
  absent: (name: string) => ({ name, absent: true as const }),
};

async function planRepositoryChanges(
  github: GitHub,
  repo: RepoRef,
  desired: Profile,
  skipped: readonly Skipped[],
  ownership: Ownership,
  oneTime: OneTimeChanges,
): Promise<Plan> {
  checkRenames(desired, oneTime);
  authoritativeSchema.parse(ownership.authoritative ?? []);
  if (desired.apply_to !== undefined && desired.apply_to.toLowerCase() !== `${repo.owner}/${repo.name}`.toLowerCase()) {
    throw new ProfileError(
      `The own settings of ${desired.apply_to} apply to no other repository, so they cannot apply to ${repo.owner}/${repo.name}`,
    );
  }
  let repositoryOwner: OwnerType | undefined;
  if (desired.owner_type !== undefined) {
    const owner = repositoryOwnerType(await github.request('GET', repoPath(repo)));
    if (owner !== undefined && owner !== desired.owner_type) {
      throw new OwnerMismatchError(repo, desired.owner_type, owner);
    }
    repositoryOwner = desired.owner_type;
  }
  const changes: Change[] = [];
  const warnings: Warning[] = [];
  const secrets: NamedSecret[] = [];
  const add = (plan: { changes: readonly Change[]; warnings: readonly Warning[] }): void => {
    changes.push(...plan.changes);
    warnings.push(...plan.warnings);
  };
  const addSecrets = (plan: SecretsPlan): void => {
    secrets.push(...plan.secrets);
    add(plan);
  };

  const { security, actions } = desired;
  const readsRepository =
    desired.repository !== undefined || desired.merge !== undefined || security?.security_and_analysis !== undefined;
  const namedSecurityEndpoints = securityEndpoints.filter(
    (endpoint) =>
      Object.hasOwn(security ?? {}, endpoint.key) ||
      (endpoint.key === 'vulnerability_alerts' && security?.automated_security_fixes !== undefined),
  );
  const namedActionsEndpoints = actionsEndpoints.filter((endpoint) => Object.hasOwn(actions ?? {}, endpoint.key));
  const environmentsLosingSecrets = (oneTime.deleted_secrets ?? []).flatMap(({ environment }) => environment ?? []);
  const secretsToDelete = secretsDeletedFrom(oneTime, undefined);
  const manages = (section: AuthoritativeSection): boolean =>
    desired[section] !== undefined || owns(ownership, section);
  // Full ownership deletes what the profile leaves out, so only then does the plan look at entries it does not name.
  const keysOfNamedEntriesUnlessOwned = (
    section: 'rulesets' | 'environments',
    keyOf: (name: string) => string,
  ): ReadonlySet<string> | undefined =>
    owns(ownership, section)
      ? undefined
      : new Set(
          [
            ...(desired[section] ?? []).map((entry) => entry.name),
            ...(section === 'rulesets' ? oldNames(oneTime, section) : environmentsLosingSecrets),
          ].map(keyOf),
        );
  const environmentsByKey = new Map((desired.environments ?? []).map((entry) => [environmentKey(entry.name), entry]));
  // One that is deleted takes its variables and secrets with it, and the plan names them.
  const isEnvironmentDeleted = (key: string): boolean =>
    environmentsByKey.get(key)?.absent === true ||
    (!environmentsByKey.has(key) && owns(ownership, 'environments') && !excludedEntry(ownership, 'environments', key));
  const needsListOfEnvironment =
    (list: 'variables' | 'secrets', alsoNamed: readonly string[] = []) =>
    (key: string): boolean => {
      const entry = environmentsByKey.get(key);
      return (
        isEnvironmentDeleted(key) ||
        (entry !== undefined && entry.absent !== true && (entry[list] ?? []).length > 0) ||
        alsoNamed.some((name) => environmentKey(name) === key)
      );
    };
  const reads = {
    actions: actions !== undefined ? begin(github, () => readActions(github, repo)) : undefined,
    repository: readsRepository
      ? begin(github, () => readRepository(github, repo, Object.keys(desired.repository ?? {})))
      : undefined,
    securityEndpoints: begin(github, () => readEndpoints(github, repo, namedSecurityEndpoints)),
    actionsEndpoints: begin(github, () => readEndpoints(github, repo, namedActionsEndpoints)),
    properties:
      desired.custom_properties !== undefined ? begin(github, () => readCustomProperties(github, repo)) : undefined,
    pages: desired.pages !== undefined ? begin(github, () => readPages(github, repo)) : undefined,
    autolinks: manages('autolinks') ? begin(github, () => readAutolinks(github, repo)) : undefined,
    policies: manages('actions_policies') ? begin(github, () => readActionPolicies(github, repo)) : undefined,
    rulesets: manages('rulesets')
      ? begin(github, () =>
          readRulesets(
            github,
            repo,
            keysOfNamedEntriesUnlessOwned('rulesets', (name) => name),
          ),
        )
      : undefined,
    environments:
      manages('environments') || environmentsLosingSecrets.length > 0
        ? begin(github, () =>
            readEnvironments(github, repo, {
              onlyNamed: keysOfNamedEntriesUnlessOwned('environments', environmentKey),
              withVariables: needsListOfEnvironment('variables'),
              withSecrets: needsListOfEnvironment('secrets', environmentsLosingSecrets),
            }),
          )
        : undefined,
    variables: manages('variables') ? begin(github, () => readRepositoryVariables(github, repo)) : undefined,
    secrets:
      (desired.secrets ?? []).length + secretsToDelete.length > 0
        ? begin(github, () => readSecrets(github, repo))
        : undefined,
    labels: manages('labels') ? begin(github, () => readLabels(github, repo)) : undefined,
  };
  const previousNames = (
    section: Parameters<typeof previousNamesIn>[1],
    { available }: { readonly available: boolean },
    liveNames: readonly string[],
  ): PreviousNames => (available ? previousNamesIn(oneTime, section, liveNames) : new Map());
  const liveActions = await reads.actions?.();
  const enabled = desired.actions?.enabled ?? liveActions?.enabled;
  const needsActions = [security?.code_scanning_default_setup, security?.code_quality_setup].some(
    (setup) => setup !== undefined && setup.state !== 'not-configured',
  );
  const actionsEnabled = !needsActions
    ? undefined
    : enabled === undefined
      ? await readActionsEnabled(github, repo)
      : { available: true as const, value: enabled };
  const liveRepository = await reads.repository?.();
  if (liveRepository !== undefined) {
    add(planRepository(desired, liveRepository, repo));
  }
  if (security !== undefined) {
    add(
      planSecurity(
        security,
        liveSecurityAndAnalysis(liveRepository?.securityAndAnalysis),
        await reads.securityEndpoints(),
        repo,
        actionsEnabled,
      ),
    );
  }
  if (actions !== undefined && liveActions !== undefined) {
    add(planActions(actions, liveActions, repo));
    const live = await reads.actionsEndpoints();
    for (const endpoint of namedActionsEndpoints) {
      const value = live.get(endpoint.key);
      if (value !== undefined) {
        add(planEndpoint('actions', endpoint, Reflect.get(actions, endpoint.key), value, repo));
      }
    }
  }
  if (desired.custom_properties !== undefined && reads.properties !== undefined) {
    add(planCustomProperties(desired.custom_properties, await reads.properties(), repo));
  }
  if (desired.pages !== undefined && reads.pages !== undefined) {
    add(planPages(desired.pages, await reads.pages(), repo));
  }
  if (reads.autolinks !== undefined) {
    const live = await reads.autolinks();
    const liveNames = live.available ? live.autolinks.map((entry) => entry.key_prefix) : [];
    const entries = pruneEntries('autolinks', ownership, desired.autolinks ?? [], liveNames, {
      nameOf: (entry) => entry.key_prefix,
      absent: (key_prefix) => ({ key_prefix, absent: true as const }),
    });
    add(planAutolinks(entries, live, repo));
  }
  if (reads.policies !== undefined) {
    const live = await reads.policies();
    const liveNames = live.available ? live.policies.map((entry) => entry.policy.name) : [];
    const entries = pruneEntries(
      'actions_policies',
      ownership,
      desired.actions_policies ?? [],
      liveNames,
      byName,
      oldNames(oneTime, 'actions_policies'),
    );
    add(planActionPolicies(entries, live, repo, previousNames('actions_policies', live, liveNames)));
  }
  if (reads.rulesets !== undefined) {
    const live = await reads.rulesets();
    const liveNames = live.available ? live.rulesets.map((entry) => entry.ruleset.name) : [];
    const entries = pruneEntries(
      'rulesets',
      ownership,
      desired.rulesets ?? [],
      liveNames,
      byName,
      oldNames(oneTime, 'rulesets'),
    );
    add(planRulesets(entries, live, repo, previousNames('rulesets', live, liveNames)));
  }
  if (reads.secrets !== undefined) {
    addSecrets(planSecrets(desired.secrets ?? [], await reads.secrets(), repo, secretsToDelete));
  }
  if (reads.environments !== undefined) {
    const live = await reads.environments();
    const liveNames = live.available ? live.environments.map((entry) => entry.name) : [];
    const entries = pruneEntries('environments', ownership, desired.environments ?? [], liveNames, byName);
    add(planEnvironments(entries, live, repo, oneTime));
    addSecrets(planEnvironmentSecrets(entries, live, repo, oneTime));
  }
  if (reads.variables !== undefined) {
    const live = await reads.variables();
    const liveNames = live.available ? live.variables.map((entry) => entry.name) : [];
    const entries = pruneEntries(
      'variables',
      ownership,
      desired.variables ?? [],
      liveNames,
      byName,
      oldNames(oneTime, 'variables'),
    );
    add(planVariables(entries, live, repo, previousNames('variables', live, liveNames)));
  }
  if (reads.labels !== undefined) {
    const live = await reads.labels();
    const liveNames = live.available ? live.labels.map((entry) => entry.name) : [];
    const renamedFrom = (desired.labels ?? []).flatMap((entry) =>
      entry.absent === true ? [] : (entry.renamed_from ?? []),
    );
    const entries = pruneEntries('labels', ownership, desired.labels ?? [], liveNames, byName, renamedFrom);
    const kept = entries.filter(
      (entry) =>
        entry.absent === true || entry.renamed_from?.some((name) => excludedEntry(ownership, 'labels', name)) !== true,
    );
    const labels = planLabels(kept, live, repo);
    add(labels);
    // A rename applies even when a draft names the old label, so say so beside the skipped draft.
    for (const draft of skipped.filter((item) => item.section === 'labels')) {
      const rename = labels.changes.find((change) =>
        change.fields.some(
          (field) => field.field === 'name' && labelKey(String(field.from)) === labelKey(draft.target),
        ),
      );
      if (rename !== undefined) {
        warnings.push({
          section: 'labels',
          key: draft.target,
          message: `Label "${rename.target}" renames "${draft.target}", which the profile skips as a draft`,
        });
      }
    }
  }

  warnings.push(
    ...variablesLikeSecrets(desired).map(({ name, environment, message }): Warning =>
      environment === undefined
        ? { section: 'variables', key: name, message }
        : { section: 'environments', key: environment, message },
    ),
  );
  for (const change of changes) {
    if (
      change.action !== 'delete' ||
      change.entry === undefined ||
      !changesWholeEntry(change) ||
      !owns(ownership, change.section)
    ) {
      continue;
    }
    const { key } = listSectionEntries[change.section];
    if (skipped.some((draft) => draft.section === change.section && key(draft.target) === key(change.entry.name))) {
      warnings.push({
        section: change.section,
        key: change.entry.name,
        message: `${change.entry.name} is only a draft in the profile, so full ownership deletes the ${change.entry.name} already on the repository. Exclude it to keep it.`,
      });
    }
  }
  if (repositoryOwner === undefined && owns(ownership, 'rulesets')) {
    repositoryOwner = repositoryOwnerType(await github.request('GET', repoPath(repo)));
  }
  ownershipWarnings(changes, warnings, ownership, repositoryOwner);
  return {
    repository: `${repo.owner}/${repo.name}`,
    desired,
    changes: orderSettingChanges(changes),
    secrets,
    skipped,
    warnings,
    ...(ownership.authoritative === undefined ? {} : { authoritative: ownership.authoritative }),
    ...(ownership.exclude === undefined ? {} : { exclude: ownership.exclude }),
    ...(Object.keys(oneTime).length === 0 ? {} : { one_time: oneTime }),
  };
}

/** `skipped` lists the profile's drafts, which `desired` never holds, so the plan can say what it left out. */
export async function createPlan(
  github: GitHub,
  repo: RepoRef,
  desired: Profile,
  skipped: readonly Skipped[] = [],
  ownership: Ownership = {},
  oneTime: OneTimeChanges = {},
): Promise<Plan> {
  return withReadLimit(github, readsAtOnceForOneRepository, (limited) =>
    planRepositoryChanges(limited, repo, desired, skipped, ownership, oneTime),
  );
}
