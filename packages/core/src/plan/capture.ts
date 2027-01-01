import type { z } from 'zod';

import type { GitHub, RepoRef } from '../github/client.js';
import { begin, readsAtOnceForOneRepository, withReadLimit } from '../github/reads.js';
import {
  type OwnerConflict,
  type OwnerType,
  partOwnerTypeCannotHold,
  withoutOwnerConflicts,
} from '../profiles/owner.js';
import {
  actionsSettings,
  type ActionsSettings,
  actionPolicy,
  autolink,
  commitPairs,
  type Environment,
  environment,
  environmentKey,
  identifyingRepositoryFields,
  entryName,
  isListSection,
  label,
  type ListSection,
  listSectionEntries,
  mergeFields,
  mergeSettings,
  type NamedEntry,
  type Profile,
  profile as profileSchema,
  repositoryFields,
  repositorySettings,
  ruleset,
  secretEntry,
  type SecretEntry,
  securityAndAnalysis,
  securitySettings,
  variable,
  variableOrSecretKey,
} from '../profiles/schema.js';
import { activeProfileSettings } from '../profiles/setting-dependencies.js';
import { getIn, removeAtPathAndPruneEmptyParents } from '../shared/records.js';
import { sections, type Warning } from './change.js';
import {
  captureEndpoints,
  type CaptureScope,
  loadable,
  readEndpoints,
  type Unavailable,
  unloadableReason,
  warningForUnavailable,
} from './endpoints.js';
import { describeActionPolicy, readActionPolicies } from './sections/action-policies.js';
import { actionsEndpoints, readActions } from './sections/actions.js';
import { describeAutolink, readAutolinks } from './sections/autolinks.js';
import { describeEnvironment, type LiveEnvironment, readEnvironments } from './sections/environments.js';
import { describeLabel, readLabels } from './sections/labels.js';
import { describePages, describeWholePages, readPages } from './sections/pages.js';
import { captureCustomProperties, readCustomProperties } from './sections/properties.js';
import { readRepository, repositoryEndpoints } from './sections/repository.js';
import { readRulesets, unreportedBypassActorsWarning } from './sections/rulesets.js';
import { type LiveSecrets, readSecrets, type SecretPlace } from './sections/secrets.js';
import { liveSecurityAndAnalysis, securityEndpoints } from './sections/security.js';
import { readRepositoryVariables } from './sections/variables.js';

/** A name that looks like a token may be one that someone pasted in the wrong field, so it is never repeated. */
const secretNotNamed = 'the name of a secret looks like a secret itself, so change that one on GitHub';

/**
 * An entry that fails its schema is left out whole, with a warning: a ruleset
 * without one of its rules would have that rule removed on apply, while a
 * profile leaves a ruleset it does not name alone.
 */
function loadableEntries<Entry extends { readonly name: string } | { readonly key_prefix: string }>(
  section: ListSection,
  schema: z.ZodType,
  entries: readonly Entry[],
  warnings: Warning[],
): Entry[] {
  const kept: Entry[] = [];
  for (const entry of entries) {
    const problem = unloadableReason(schema, entry);
    if (problem === undefined) {
      kept.push(entry);
    } else if (section === 'secrets') {
      warnings.push({ section, cause: 'unloadable', message: secretNotNamed });
    } else {
      const key = 'name' in entry ? entry.name : entry.key_prefix;
      warnings.push({ section, key, cause: 'unloadable', message: problem });
    }
  }
  return kept;
}

function conflictPlace({ edit }: OwnerConflict): Pick<Warning, 'section' | 'key' | 'field'> {
  if ('list' in edit) {
    return { section: edit.list, key: edit.name };
  }
  const [section, key, field] = edit.path;
  const known = sections.find((each) => each === section);
  return {
    ...(known === undefined ? {} : { section: known }),
    ...(key === undefined ? {} : { key }),
    ...(field === undefined ? {} : { field }),
  };
}

/** For what a capture leaves out because the owner's type can't have it. */
export function ownerConflictWarning(conflict: OwnerConflict): Warning {
  return { ...conflictPlace(conflict), cause: 'unloadable', message: `${conflict.message}, so it is left out` };
}

/** GitHub answers for these settings together, and leaves one that it doesn't report out without a word. */
function unreportedSettingWarnings(
  path: readonly ['repository' | 'merge' | 'security' | 'actions' | 'pages', ...string[]],
  settings: readonly string[],
  reported: Readonly<Record<string, unknown>>,
  owner: OwnerType | undefined,
): Warning[] {
  const [section, ...group] = path;
  return settings
    .filter((name) => !(name in reported) && partOwnerTypeCannotHold([...path, name], owner) === undefined)
    .map((name) => {
      const [key] = group;
      return {
        section,
        ...(key === undefined ? { key: name } : { key, field: name }),
        cause: 'unavailable',
        message: 'GitHub does not report it for this repository',
      };
    });
}

/** What GitHub holds back while another setting is off may have a value all the same. */
function unreportedActionsSettingWarnings(actions: ActionsSettings, owner: OwnerType | undefined): Warning[] {
  const reportedWhileOn = ['allowed_actions', 'sha_pinning_required'] as const;
  return [
    ...(actions.enabled === false
      ? reportedWhileOn
          .filter((key) => actions[key] === undefined)
          .map((key) => ({ key, message: 'GitHub reports it only while Actions is on' }))
      : []),
    ...(actions.allowed_actions === 'selected'
      ? []
      : [{ key: 'selected_actions', message: 'GitHub reports it only while selected actions are allowed' }]),
  ]
    .map((place): Warning => ({ section: 'actions', cause: 'not_applicable', ...place }))
    .concat(actions.enabled === false ? [] : unreportedSettingWarnings(['actions'], reportedWhileOn, actions, owner));
}

function nameOnly({ name }: { readonly name: string }): { readonly name: string } {
  return { name };
}

/** One variable that a profile can't hold leaves out only itself, since an apply leaves alone what it doesn't name. */
function environmentContents(
  { name: environmentName, variables, secrets }: LiveEnvironment,
  warnings: Warning[],
): Pick<Environment, 'variables' | 'secrets'> {
  const contents = <Entry extends { readonly name: string }>(
    field: 'variables' | 'secrets',
    schema: z.ZodType,
    read: { readonly entries: readonly Entry[] } | Unavailable | undefined,
  ): readonly Entry[] => {
    if (read === undefined) {
      return [];
    }
    if (!('entries' in read)) {
      warnings.push({ section: 'environments', key: environmentName, field, ...warningForUnavailable(read) });
      return [];
    }
    return read.entries.filter((entry) => {
      const problem = unloadableReason(schema, entry);
      if (problem !== undefined) {
        warnings.push({
          section: 'environments',
          key: environmentName,
          field,
          cause: 'unloadable',
          message: field === 'secrets' ? secretNotNamed : `${entry.name}: ${problem}`,
        });
      }
      return problem === undefined;
    });
  };
  const ofVariables = contents(
    'variables',
    variable,
    variables?.available === true ? { entries: variables.variables } : variables,
  );
  const ofSecrets = contents(
    'secrets',
    secretEntry,
    secrets?.available === true ? { entries: secrets.secrets.map(nameOnly) } : secrets,
  );
  return {
    ...(ofVariables.length === 0 ? {} : { variables: [...ofVariables] }),
    ...(ofSecrets.length === 0 ? {} : { secrets: [...ofSecrets] }),
  };
}

/**
 * GitHub can hold what a profile refuses together, such as two rulesets with
 * one name, where neither could be told from the other. Leaves out what each
 * refusal names, until none is left.
 */
function withoutWhatCannotStandTogether(captured: Profile, warnings: Warning[]): Profile {
  const kept = structuredClone(captured);
  for (;;) {
    const [issue] = profileSchema.safeParse(kept).error?.issues ?? [];
    if (issue === undefined) {
      return kept;
    }
    const [section, key] = issue.path;
    const known = sections.find((each) => each === section);
    if (known === undefined) {
      throw new Error(`What the repository has can't be loaded: ${issue.message}`);
    }
    if (isListSection(known) && typeof key === 'number') {
      const entries: readonly NamedEntry[] = kept[known] ?? [];
      const keyOf = (entry: NamedEntry): string => listSectionEntries[known].key(entryName(known, entry));
      const refused = entries[key];
      if (refused !== undefined) {
        const left = entries.filter((entry) => keyOf(entry) !== keyOf(refused));
        Object.assign(kept, { [known]: left });
        warnings.push({ section: known, key: entryName(known, refused), cause: 'unloadable', message: issue.message });
        continue;
      }
    }
    const path: string[] = [];
    for (const part of issue.path) {
      if (typeof part !== 'string' || getIn(kept, [...path, part]) === undefined) {
        break;
      }
      path.push(part);
    }
    removeAtPathAndPruneEmptyParents(kept, path);
    warnings.push({
      section: known,
      ...(path[1] === undefined ? {} : { key: path[1] }),
      ...(path[2] === undefined ? {} : { field: path[2] }),
      cause: 'unloadable',
      message: issue.message,
    });
  }
}

/** A secret the repository has, with when it was last set. */
export type ExistingSecret = SecretPlace & { readonly updated_at: string };

export interface ExistingSettings {
  readonly profile: Profile;
  readonly warnings: readonly Warning[];
  /** Of the secrets in `profile`, its environments' included. */
  readonly secrets: readonly ExistingSecret[];
}

async function captureRepository(
  github: GitHub,
  repo: RepoRef,
  scope: CaptureScope,
): Promise<{ profile: Profile; warnings: Warning[]; secrets: readonly ExistingSecret[] }> {
  const takesEverything = scope === 'everything';
  const warnings: Warning[] = [];
  const reads = {
    repository: begin(github, () => readRepository(github, repo)),
    securityEndpoints: begin(github, () => readEndpoints(github, repo, securityEndpoints)),
    actionsEndpoints: begin(github, () => readEndpoints(github, repo, actionsEndpoints)),
    actions: begin(github, () => readActions(github, repo)),
    properties: begin(github, () => readCustomProperties(github, repo)),
    pages: begin(github, () => readPages(github, repo)),
    autolinks: begin(github, () => readAutolinks(github, repo)),
    policies: begin(github, () => readActionPolicies(github, repo)),
    rulesets: begin(github, () => readRulesets(github, repo)),
    environments: begin(github, () =>
      readEnvironments(github, repo, takesEverything ? { withVariables: () => true, withSecrets: () => true } : {}),
    ),
    variables: takesEverything ? begin(github, () => readRepositoryVariables(github, repo)) : undefined,
    secrets: takesEverything ? begin(github, () => readSecrets(github, repo)) : undefined,
    labels: begin(github, () => readLabels(github, repo)),
  };
  const live = await reads.repository();
  const repositoryEndpointSettings = captureEndpoints(
    'repository',
    repositoryEndpoints,
    live.endpoints,
    warnings,
    scope,
  );
  const repository = loadable(
    { section: 'repository' },
    repositorySettings,
    Object.fromEntries(
      Object.entries({ ...live.repository, ...repositoryEndpointSettings }).filter(
        ([key]) => takesEverything || !identifyingRepositoryFields.has(key),
      ),
    ),
    warnings,
  );
  if (takesEverything) {
    warnings.push(
      ...unreportedSettingWarnings(['repository'], Object.keys(repositoryFields), live.repository, live.owner),
      ...unreportedSettingWarnings(['merge'], Object.keys(mergeFields), live.merge, live.owner),
      ...unreportedSettingWarnings(
        ['security', 'security_and_analysis'],
        Object.keys(securityAndAnalysis.shape),
        live.securityAndAnalysis ?? {},
        live.owner,
      ),
    );
  }
  const loadableMerge = loadable({ section: 'merge' }, mergeSettings, live.merge, warnings);
  // GitHub takes a commit message setting only with its title setting, so
  // when one of a pair is left out, the other goes too.
  const merge: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(loadableMerge)) {
    const pair = commitPairs.find(({ title, message }) => key === title || key === message);
    const other = pair === undefined ? undefined : key === pair.title ? pair.message : pair.title;
    if (other !== undefined && other in live.merge && !(other in loadableMerge)) {
      warnings.push({
        section: 'merge',
        key,
        cause: 'unloadable',
        message: `GitHub takes it only with ${other}, which is left out`,
      });
    } else {
      merge[key] = value;
    }
  }

  const securityEndpointSettings = captureEndpoints(
    'security',
    securityEndpoints,
    await reads.securityEndpoints(),
    warnings,
    scope,
  );
  const reported = liveSecurityAndAnalysis(live.securityAndAnalysis);
  const securityAndAnalysisSettings =
    reported === undefined
      ? {}
      : loadable({ section: 'security', key: 'security_and_analysis' }, securityAndAnalysis, reported, warnings);
  const security = loadable(
    { section: 'security' },
    securitySettings,
    {
      ...(Object.keys(securityAndAnalysisSettings).length === 0
        ? {}
        : { security_and_analysis: securityAndAnalysisSettings }),
      ...securityEndpointSettings,
    },
    warnings,
  );

  const actionsEndpointSettings = captureEndpoints(
    'actions',
    actionsEndpoints,
    await reads.actionsEndpoints(),
    warnings,
    scope,
  );
  const liveActions = await reads.actions();
  if (takesEverything) {
    warnings.push(...unreportedActionsSettingWarnings(liveActions, live.owner));
  }
  const actions = loadable(
    { section: 'actions' },
    actionsSettings,
    { ...liveActions, ...actionsEndpointSettings },
    warnings,
  );

  const properties = await reads.properties();
  const pages = await reads.pages();
  if (takesEverything && pages.available && pages.site !== null) {
    warnings.push(
      ...unreportedSettingWarnings(
        ['pages'],
        ['https_enforced', 'public', ...(pages.site.build_type === null ? [] : ['build_type'])],
        describeWholePages(pages.site),
        live.owner,
      ),
    );
  }
  const autolinks = await reads.autolinks();
  const policies = await reads.policies();
  const rulesets = await reads.rulesets();
  const environments = await reads.environments();
  const variables = await reads.variables?.();
  const secrets = await reads.secrets?.();
  const labels = await reads.labels();
  // A section the repository does not have is no news to a profile; one GitHub hides is.
  for (const [section, read] of [
    ['custom_properties', properties],
    ['pages', pages],
    ['autolinks', autolinks],
    ['actions_policies', policies],
    ['rulesets', rulesets],
    ['environments', environments],
    ['variables', variables],
    ['secrets', secrets],
    ['labels', labels],
  ] as const) {
    if (read?.available === false && (read.cause === 'refused' || takesEverything)) {
      warnings.push({ section, ...warningForUnavailable(read) });
    }
  }
  const customProperties = properties.available ? captureCustomProperties(properties.values) : {};
  const capturedAutolinks = autolinks.available
    ? loadableEntries('autolinks', autolink, autolinks.autolinks.map(describeAutolink), warnings)
    : [];
  const capturedPolicies = policies.available
    ? loadableEntries(
        'actions_policies',
        actionPolicy,
        policies.policies.map((entry) => describeActionPolicy(entry.policy)),
        warnings,
      )
    : undefined;
  for (const entry of rulesets.available ? rulesets.rulesets : []) {
    if (entry.ruleset.bypass_actors === undefined) {
      warnings.push(unreportedBypassActorsWarning(entry.ruleset.name));
    }
  }
  const capturedRulesets = rulesets.available
    ? loadableEntries(
        'rulesets',
        ruleset,
        rulesets.rulesets.map((entry) => entry.ruleset),
        warnings,
      )
    : undefined;
  const capturedEnvironments = environments.available
    ? loadableEntries(
        'environments',
        environment,
        environments.environments.map((live) => ({
          ...describeEnvironment(live),
          ...(takesEverything ? environmentContents(live, warnings) : {}),
        })),
        warnings,
      )
    : undefined;
  const capturedLabels = labels.available
    ? loadableEntries('labels', label, labels.labels.map(describeLabel), warnings)
    : undefined;
  const capturedVariables =
    variables?.available === true ? loadableEntries('variables', variable, variables.variables, warnings) : undefined;
  const capturedSecrets =
    secrets?.available === true
      ? loadableEntries('secrets', secretEntry, secrets.secrets.map(nameOnly), warnings)
      : undefined;
  const captured: Profile = {
    ...(live.owner === undefined ? {} : { owner_type: live.owner }),
    repository,
    merge,
    actions,
    ...(Object.keys(security).length > 0 ? { security } : {}),
    ...(Object.keys(customProperties).length > 0 ? { custom_properties: customProperties } : {}),
    ...(!pages.available
      ? {}
      : pages.site !== null
        ? { pages: takesEverything ? describeWholePages(pages.site) : describePages(pages.site) }
        : takesEverything
          ? { pages: { absent: true as const } }
          : {}),
    ...(capturedAutolinks.length > 0 ? { autolinks: capturedAutolinks } : {}),
    ...(capturedPolicies === undefined || capturedPolicies.length === 0 ? {} : { actions_policies: capturedPolicies }),
    ...(capturedRulesets === undefined ? {} : { rulesets: capturedRulesets }),
    ...(capturedEnvironments === undefined ? {} : { environments: capturedEnvironments }),
    ...(capturedVariables === undefined ? {} : { variables: capturedVariables }),
    ...(capturedSecrets === undefined ? {} : { secrets: capturedSecrets }),
    ...(capturedLabels === undefined || capturedLabels.length === 0 ? {} : { labels: capturedLabels }),
  };
  // GitHub may report what the owner doesn't have, such as allow_forking for a personal account.
  const { value: fitsOwner, dropped } = withoutOwnerConflicts(
    takesEverything ? captured : activeProfileSettings(captured),
    live.owner,
  );
  warnings.push(...dropped.map(ownerConflictWarning));
  const profile = takesEverything ? withoutWhatCannotStandTogether(fitsOwner, warnings) : fitsOwner;
  const existingSecretsOf = (
    list: readonly SecretEntry[] | undefined,
    read: LiveSecrets | undefined,
  ): ExistingSecret[] =>
    read?.available === true
      ? read.secrets.filter(({ name }) =>
          (list ?? []).some((entry) => variableOrSecretKey(entry.name) === variableOrSecretKey(name)),
        )
      : [];
  const environmentEntries = new Map(
    (profile.environments ?? []).flatMap((entry) =>
      entry.absent === true ? [] : [[environmentKey(entry.name), entry] as const],
    ),
  );
  return {
    profile,
    secrets: [
      ...existingSecretsOf(profile.secrets, secrets),
      ...(environments.available ? environments.environments : []).flatMap(({ name: environmentName, secrets: read }) =>
        existingSecretsOf(environmentEntries.get(environmentKey(environmentName))?.secrets, read).map((secret) => ({
          ...secret,
          environment: environmentName,
        })),
      ),
    ],
    warnings: warnings.flatMap((warning): Warning[] => {
      const path = [warning.section, warning.key, warning.field].filter((part) => part !== undefined);
      const cannotHold = partOwnerTypeCannotHold(path, live.owner);
      if (cannotHold === undefined) {
        return [warning];
      }
      if (takesEverything) {
        return [];
      }
      if (warning.cause !== 'refused') {
        return [warning];
      }
      const { remedy: _refusalRemedy, ...rest } = warning;
      return [{ ...rest, cause: 'unloadable', message: `${cannotHold}, so it is left out` }];
    }),
  };
}

/**
 * Settings that name the repository, such as its description, stay out, so the
 * profile can describe other repositories too.
 */
export async function captureProfile(
  github: GitHub,
  repo: RepoRef,
): Promise<{ profile: Profile; warnings: Warning[] }> {
  const { profile, warnings } = await withReadLimit(github, readsAtOnceForOneRepository, (limited) =>
    captureRepository(limited, repo, 'profile'),
  );
  return { profile, warnings };
}

/**
 * Everything the repository has that a profile could set, for one apply that
 * changes part of it: also what names the repository, its variables, the names
 * of its secrets, and settings that do nothing while another is off. Each
 * thing it has and the settings leave out has a warning, so what couldn't be
 * read never looks like what isn't there. A setting that its owner can't have
 * is no such thing, though GitHub may report a value for it.
 */
export async function captureEverything(github: GitHub, repo: RepoRef): Promise<ExistingSettings> {
  return withReadLimit(github, readsAtOnceForOneRepository, (limited) =>
    captureRepository(limited, repo, 'everything'),
  );
}
