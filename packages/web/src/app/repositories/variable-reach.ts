import {
  environmentsAsWritten,
  getIn,
  isDeepEqual,
  type LayeredSettings,
  listSectionEntries,
  resolveProfile,
  sameName,
  variableKey,
  variableReferencesOf,
} from '@repotted/core';

import { dirname, resolve } from '../../engine/path.js';
import { isEntry } from '../profile-editor/entry-forms.js';
import { isSameVariable, variablesOf } from '../profile-editor/variables.js';
import { assignmentKey, ownSettingsFilesOf } from './assignment-review.js';
import {
  type ComparedVersions,
  profileName,
  type RepositoryProfiles,
  type ResolvedProfile,
  versionOf,
} from './repository-profiles.js';
import type { AppliedVersion } from './saved-assignments.js';

export interface ChangedValue {
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

/** A repository's own variable, or that of one of its environments. */
export interface VariablePlace {
  readonly repository: string;
  readonly environment: string | undefined;
}

export interface ReachedPlace extends VariablePlace {
  /** The folder or profile that gives the repository the variable. Undefined when it is assigned to the repository itself. */
  readonly broughtBy: string | undefined;
}

export interface OverriddenPlace extends VariablePlace {
  /** The profile whose value wins there. Undefined for the repository's own settings. */
  readonly from: string | undefined;
}

export interface ReachedRepository {
  readonly repository: string;
  readonly places: readonly ReachedPlace[];
  /** The repository's profiles as they were compared, which must still be so when its variables are written. */
  readonly assignmentKey: string;
  /** What to record once each place has the new value. Undefined unless the repository was up to date with `value` in its place. */
  readonly recordWhenLastAppliedWith: (value: string) => Promise<ComparedVersions | undefined>;
}

/** A shared variable whose value was saved, with every place in view that gets it. */
export interface SavedVariable extends ChangedValue {
  readonly repositories: readonly ReachedRepository[];
  readonly overridden: readonly OverriddenPlace[];
  /** Repositories that use it beside a profile or variable that is missing or can't be read, so what they get isn't known. */
  readonly unknown: readonly string[];
}

/** Undefined when a save changed anything besides the value of the variable that a file shares, its name included. */
export function changedValueOf(
  before: ResolvedProfile | undefined,
  after: ResolvedProfile | undefined,
): ChangedValue | undefined {
  const [was] = before?.profile.variables ?? [];
  const [is] = after?.profile.variables ?? [];
  return after?.kind === 'variable' &&
    was !== undefined &&
    is !== undefined &&
    was.absent !== true &&
    is.absent !== true &&
    was.value !== is.value &&
    isDeepEqual({ ...before?.profile, variables: [{ ...was, value: is.value }] }, after.profile)
    ? { name: is.name, from: was.value, to: is.value }
    : undefined;
}

interface VariableUse {
  /** Undefined for the repository's own variable. */
  readonly environment: string | undefined;
  /** Not where a value typed beside the link is used instead. */
  readonly givesValue: boolean;
}

/** Where a profile uses the variable that `variableFile` shares, that file itself included. */
function usesOfVariable(resolved: ResolvedProfile, variableFile: string, name: string): readonly VariableUse[] {
  const [file = ''] = resolved.chain;
  const isLinked = (references: readonly string[]): boolean =>
    references.some((reference) => resolve(dirname(file), reference) === variableFile);
  const setBy = Object.entries(resolved.sources.variables).find(([variable]) => isSameVariable(variable, name))?.[1];
  const onRepository: readonly VariableUse[] =
    file === variableFile || isLinked(resolved.references?.variables ?? [])
      ? [{ environment: undefined, givesValue: setBy === variableFile }]
      : [];
  const inEnvironments = environmentsAsWritten(resolved)
    .filter(isEntry)
    .flatMap((environment): VariableUse[] => {
      const environmentName = getIn(environment, ['name']);
      return typeof environmentName === 'string' && isLinked(variableReferencesOf(environment))
        ? [
            {
              environment: environmentName,
              givesValue: !variablesOf(environment).some((typed) => isSameVariable(typed['name'], name)),
            },
          ]
        : [];
    });
  return [...onRepository, ...inEnvironments];
}

/** As an apply names what the variable belongs to: the variable itself, or the environment that holds it. */
function settingKeyOf({ environment }: Pick<VariableUse, 'environment'>, name: string): string {
  return environment === undefined
    ? `variables/${variableKey(name)}`
    : `environments/${listSectionEntries.environments.key(environment)}`;
}

/** What the profile set while the shared variable had `value`. */
function profileWithValue(
  resolved: ResolvedProfile,
  variableFile: string,
  { name, value }: { readonly name: string; readonly value: string },
): ResolvedProfile['profile'] {
  const { profile } = resolved;
  const given = usesOfVariable(resolved, variableFile, name).filter((use) => use.givesValue);
  const withValue = (entries: ResolvedProfile['profile']['variables']): typeof entries =>
    entries?.map((entry) => (entry.absent !== true && isSameVariable(entry.name, name) ? { ...entry, value } : entry));
  if (given.length === 0) {
    return profile;
  }
  return {
    ...profile,
    ...(given.some((use) => use.environment === undefined) ? { variables: withValue(profile.variables) } : {}),
    ...(profile.environments === undefined
      ? {}
      : {
          environments: profile.environments.map((environment) =>
            environment.absent !== true &&
            given.some((use) => use.environment !== undefined && sameName(use.environment, environment.name))
              ? { ...environment, variables: withValue(environment.variables) }
              : environment,
          ),
        }),
  };
}

/** Whether any of these files, leaving out those that can't be read, uses the variable. */
export async function areUsingVariable(
  files: readonly string[],
  variableFile: string,
  { name }: ChangedValue,
): Promise<boolean> {
  const uses = await Promise.all(
    files.map((file) =>
      resolveProfile(file).then(
        (resolved) => usesOfVariable(resolved, variableFile, name).length > 0,
        () => false,
      ),
    ),
  );
  return uses.includes(true);
}

interface RepositoryAsSaved {
  readonly repository: string;
  readonly layered: LayeredSettings;
  readonly versions: readonly AppliedVersion[];
  readonly applied: readonly AppliedVersion[] | undefined;
  readonly folderBringingVariable: string | undefined;
}

/** Where a repository gets the new value of the variable that `variableFile` shares, and where another value wins. */
export async function reachOf(
  { name }: ChangedValue,
  variableFile: string,
  { repository, layered, versions, applied, folderBringingVariable }: RepositoryAsSaved,
  assignments: RepositoryProfiles,
): Promise<{ readonly reached: ReachedRepository | undefined; readonly overridden: readonly OverriddenPlace[] }> {
  const layers = [...layered.layers];
  const resolvedByFile = new Map(
    await Promise.all(layers.map(async ([file]) => [file, await resolveProfile(file)] as const)),
  );
  const usesByFile = new Map(
    [...resolvedByFile].map(([file, resolved]) => [file, usesOfVariable(resolved, variableFile, name)]),
  );
  const environmentByKey = new Map(
    [...usesByFile.values()].flat().map((use) => [settingKeyOf(use, name), use.environment]),
  );
  const ownSettings = ownSettingsFilesOf(assignments, repository);
  const broughtBy = (file: string): string | undefined => {
    if (file === variableFile) {
      return folderBringingVariable === undefined ? undefined : `folder ${folderBringingVariable}`;
    }
    return ownSettings.includes(file) ? 'its own settings' : `profile ${profileName(file)}`;
  };
  const places: ReachedPlace[] = [];
  const overridden: OverriddenPlace[] = [];
  for (const [key, environment] of environmentByKey) {
    const [winner = variableFile] = layers.findLast(([, settings]) => settings.has(key)) ?? [];
    if (usesByFile.get(winner)?.some((use) => use.givesValue && settingKeyOf(use, name) === key) === true) {
      places.push({ repository, environment, broughtBy: broughtBy(winner) });
    } else {
      overridden.push({
        repository,
        environment,
        from: ownSettings.includes(winner) ? undefined : profileName(winner),
      });
    }
  }
  const recordWhenLastAppliedWith = async (value: string): Promise<ComparedVersions | undefined> => {
    const versionsWithValue = await Promise.all(
      [...resolvedByFile].map(
        async ([file, resolved]) =>
          [
            assignments.pathOf(file) ?? file,
            await versionOf({ profile: profileWithValue(resolved, variableFile, { name, value }) }),
          ] as const,
      ),
    );
    return applied !== undefined && assignments.wasAppliedAt(repository, new Map(versionsWithValue))
      ? { applied, versions }
      : undefined;
  };
  return {
    reached:
      places.length === 0
        ? undefined
        : {
            repository,
            places: places.toSorted((one, other) => (one.environment ?? '').localeCompare(other.environment ?? '')),
            assignmentKey: assignmentKey(assignments, repository),
            recordWhenLastAppliedWith,
          },
    overridden,
  };
}
