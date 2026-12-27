import {
  environmentsAsWritten,
  getIn,
  isDeepEqual,
  type LayeredSettings,
  listSectionEntries,
  resolveProfile,
  sameName,
  variableOrSecretKey,
  variableReferencesOf,
} from '@repotted/core';

import { dirname, resolve } from '../../engine/path.js';
import { isEntry } from '../profile-editor/entry-forms.js';
import { isSameVariable, variablesOf } from '../profile-editor/variables.js';
import { assignmentKey, ownSettingsFilesOf } from './assignment-review.js';
import { type RepositoryProfiles, type ResolvedProfile, shownProfileName, versionOf } from './repository-profiles.js';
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
  /** Whether what gives the variable there was last applied while the variable had `value`. */
  readonly wasLastAppliedWith: (value: string) => Promise<boolean>;
}

export interface OverriddenPlace extends VariablePlace {
  /** What wins over the shared variable there. Undefined for the repository's own settings. */
  readonly from: string | undefined;
  readonly effect: 'gives-another-value' | 'removes-variable' | 'leaves-variable-out';
}

export interface ReachedRepository {
  readonly repository: string;
  /** GitHub refuses every change to it. */
  readonly isArchived: boolean;
  readonly places: readonly ReachedPlace[];
  /** The repository's profiles as they were at the save, which must still be so when its variables are written. */
  readonly assignmentKey: string;
  /** The versions of the repository's profiles as they were at the save, but with `value` for the variable. */
  readonly versionsWith: (value: string) => Promise<readonly AppliedVersion[]>;
}

/** A shared variable whose value was saved, with every place in view that gets it. */
export interface SavedVariable extends ChangedValue {
  readonly repositories: readonly ReachedRepository[];
  readonly overridden: readonly OverriddenPlace[];
  /** Repositories that use it beside a profile or variable that is missing or can't be read, so what they get isn't known. */
  readonly unknown: readonly string[];
  /** How many repositories out of view use it. */
  readonly hiddenRepositories: number;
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
    ? `variables/${variableOrSecretKey(name)}`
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

function effectOn(
  { profile }: Pick<ResolvedProfile, 'profile'>,
  name: string,
  environment: string | undefined,
): OverriddenPlace['effect'] {
  const holder =
    environment === undefined ? profile : profile.environments?.find((entry) => sameName(entry.name, environment));
  if (holder !== undefined && 'absent' in holder && holder.absent === true) {
    return 'removes-variable';
  }
  const entry = holder?.variables?.find((item) => isSameVariable(item.name, name));
  return entry === undefined
    ? 'leaves-variable-out'
    : entry.absent === true
      ? 'removes-variable'
      : 'gives-another-value';
}

interface RepositoryAsSaved {
  readonly repository: string;
  readonly isArchived: boolean;
  readonly layered: LayeredSettings;
  readonly folderBringingVariable: string | undefined;
}

/** Where a repository gets the new value of the variable that `variableFile` shares, and where another value wins. */
export async function reachOf(
  { name }: ChangedValue,
  variableFile: string,
  { repository, isArchived, layered, folderBringingVariable }: RepositoryAsSaved,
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
  const pathOf = (file: string): string => assignments.pathOf(file) ?? file;
  const versionWith = async (file: string, resolved: ResolvedProfile, value: string): Promise<AppliedVersion> => ({
    profile: pathOf(file),
    version: await versionOf({ profile: profileWithValue(resolved, variableFile, { name, value }) }),
  });
  const broughtBy = (file: string): string | undefined => {
    if (file === variableFile) {
      return folderBringingVariable === undefined ? undefined : `folder ${folderBringingVariable}`;
    }
    return ownSettings.includes(file) ? 'its own settings' : `profile ${shownProfileName(pathOf(file))}`;
  };
  const places: ReachedPlace[] = [];
  const overridden: OverriddenPlace[] = [];
  for (const [key, environment] of environmentByKey) {
    const [winner = variableFile] = layers.findLast(([, settings]) => settings.has(key)) ?? [];
    const resolved = resolvedByFile.get(winner);
    if (
      resolved !== undefined &&
      usesByFile.get(winner)?.some((use) => use.givesValue && settingKeyOf(use, name) === key) === true
    ) {
      places.push({
        repository,
        environment,
        broughtBy: broughtBy(winner),
        wasLastAppliedWith: async (value) => {
          const { profile, version } = await versionWith(winner, resolved, value);
          return (
            assignments
              .assignment(repository)
              ?.applied?.some((applied) => applied.profile === profile && applied.version === version) === true
          );
        },
      });
    } else {
      const winningPath = pathOf(winner);
      overridden.push({
        repository,
        environment,
        from: ownSettings.includes(winner)
          ? undefined
          : `${assignments.isVariable(winningPath) ? 'the shared variable ' : ''}${shownProfileName(winningPath)}`,
        effect: resolved === undefined ? 'leaves-variable-out' : effectOn(resolved, name, environment),
      });
    }
  }
  return {
    reached:
      places.length === 0
        ? undefined
        : {
            repository,
            isArchived,
            places: places.toSorted((one, other) => (one.environment ?? '').localeCompare(other.environment ?? '')),
            assignmentKey: assignmentKey(assignments, repository),
            versionsWith: (value) =>
              Promise.all([...resolvedByFile].map(([file, resolved]) => versionWith(file, resolved, value))),
          },
    overridden,
  };
}
