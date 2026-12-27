import { computed, signal } from '@preact/signals';
import {
  type AuthoritativeSection,
  hexDigest,
  listSectionEntries,
  ownSettingsPath,
  repositoryOfOwnSettingsPath,
  resolveProfile,
  stringifyProfile,
  variableOrSecretKey,
} from '@repotted/core';

import { basename, join, relative } from '../../engine/path.js';
import { folderByLowerCaseRepository, foldersIn, repositoryFoldersKey } from '../preferences/preference-changes.js';
import type { Change, SaveOptions } from '../preferences/shared-preferences.js';
import { reasonOf } from '../profile-editor/profile-repair.js';
import type { ProfileListing } from '../profiles/profiles.js';
import {
  type AssignedNouns,
  type AssignedParts,
  type AddingOutcome,
  isVariablePath,
  joinedParts,
  nounsOfAssigned,
  outcomesOfAssigning,
  partsOf,
  shownVariablePath,
  thoseAdded,
  withAssigned,
} from './assigned-variables.js';
import type { ProfileAssignments, RecordOptions } from './assignment-review.js';
import { FillerSecrets } from './filler-secrets.js';
import {
  type AppliedVersion,
  type Assignment,
  assignmentsIn,
  isSameList,
  type OwnableSection,
  ownableSections,
  repositoryProfilesKey,
} from './saved-assignments.js';

export const longestTag = 12;

export type AssignmentStatus =
  | { readonly kind: 'none' }
  /** Until each profile's version is read. */
  | { readonly kind: 'checking' }
  /** Deleted or renamed outside Repotted, or not readable as a profile. */
  | { readonly kind: 'missing'; readonly missing: readonly string[]; readonly unreadable: readonly string[] }
  | { readonly kind: 'not-applied' }
  | {
      readonly kind: 'changed';
      readonly changed: readonly string[];
      readonly notApplied: readonly string[];
      /** Applied last time and taken out of the list since, so an apply of the list now gives something else. */
      readonly removed: readonly string[];
      readonly reordered: boolean;
      readonly ownershipChanged?: true;
    }
  | { readonly kind: 'current' };

export interface StatusAsSaved {
  readonly status: AssignmentStatus;
  readonly versions: readonly AppliedVersion[];
}

export interface ComparedVersions {
  /** The versions last applied must be one of these lists for `versions` to be recorded over them. */
  readonly appliedBefore: readonly (readonly AppliedVersion[])[];
  readonly versions: readonly AppliedVersion[];
}

interface VariableSet {
  readonly name: string;
  /** Undefined when applying deletes the variable. */
  readonly value: string | undefined;
  readonly isLinked: boolean;
}

type OriginInProfiles = 'folder' | 'shared' | 'own-settings' | { readonly profile: string };

/** A variable a repository gets, by its name on GitHub, with where the value that wins comes from. */
export interface RepositoryVariable extends Omit<VariableSet, 'isLinked'> {
  readonly from: OriginInProfiles;
  /** A shared variable whose file is gone or can't be read, so what it holds isn't known. */
  readonly isMissing?: true;
}

interface SecretsNamed {
  /** As the profile writes it. Undefined for the secrets of the repository itself. */
  readonly environment: string | undefined;
  /** None for an environment that names none, or that applying deletes. */
  readonly names: readonly string[];
  readonly isLinked: boolean;
}

/** The secrets a repository or one of its environments needs, by their names on GitHub, with what lists them. */
export interface RepositorySecrets extends Pick<SecretsNamed, 'environment'> {
  readonly secrets: readonly { readonly name: string; readonly from: OriginInProfiles }[];
}

interface ReadProfiles {
  /** By profile path, the version of what it sets. */
  readonly versions: ReadonlyMap<string, string>;
  /** By profile path, the variables it sets on a repository. */
  readonly variables: ReadonlyMap<string, readonly VariableSet[]>;
  /** By profile path, the names of the secrets it lists for a repository and its environments. */
  readonly secrets: ReadonlyMap<string, readonly SecretsNamed[]>;
  /** Listed as readable, but they stopped resolving when their versions were read. */
  readonly unresolvable: ReadonlySet<string>;
}

export interface PreferenceStore {
  read(key: string): unknown;
  readSaved(key: string): unknown;
  save(key: string, change: Change, options?: SaveOptions): Promise<boolean>;
}

export interface ProfilesInFolder {
  readonly listings: { readonly value: readonly ProfileListing[] };
  readonly listed: { readonly value: boolean };
  readonly folder: { readonly value: string };
}

export const ownSettingsTag = 'own';

function keyOf(repository: string): string {
  return repository.toLowerCase();
}

function savedStateText(assignment: Assignment | undefined): string {
  return JSON.stringify(assignment ?? null);
}

export function profileName(profilePath: string): string {
  return basename(profilePath).replace(/\.ya?ml$/iu, '');
}

/** Its name, with the folders that set it apart when `other` has the same one. */
export function profileNameBeside(file: string, other: string): string {
  const name = profileName(file);
  if (name !== profileName(other)) {
    return name;
  }
  const segments = file.split('/');
  const otherSegments = other.split('/');
  const firstApart = segments.findIndex((segment, index) => segment !== otherSegments[index]);
  return [...segments.slice(Math.max(firstApart, 0), -1), name].join('/');
}

export const ownSettingsName = 'Own settings';

/** By its path without `.yaml`, which tells two profiles of one name apart, or as a repository's own settings. */
export function shownProfileName(profilePath: string): string {
  if (isVariablePath(profilePath)) {
    return shownVariablePath(profilePath);
  }
  return repositoryOfOwnSettingsPath(profilePath) === undefined
    ? profilePath.replace(/\.ya?ml$/iu, '')
    : ownSettingsName;
}

/** Its place says whose they are too, so a slip in either never changes which settings apply unnoticed. */
function misplacedOwnSettingsProblem(profilePath: string, repository: string | undefined): string | null {
  if (repository === undefined || keyOf(profilePath) === keyOf(ownSettingsPath(repository))) {
    return null;
  }
  return `${profilePath} holds the own settings of ${repository}, so it must be at ${ownSettingsPath(repository)}`;
}

/**
 * A file with a problem counts for the repository it names and for the one its place names, which differ
 * after a slip in either, so it is never passed over: each can't be applied until it is put right.
 */
function repositoriesWithOwnSettingsIn(listing: ProfileListing, profilePath: string): readonly string[] {
  const named = [listing.repository, listing.problem === null ? undefined : repositoryOfOwnSettingsPath(profilePath)];
  return [...new Set(named.filter((repository) => repository !== undefined).map(keyOf))];
}

function tagCandidates(profilePath: string): string[] {
  const name = profileName(profilePath);
  const words = name.split(/[-_.\s]+/u).filter((word) => word !== '');
  const candidates = words.map((_, index) => words.slice(0, index + 1).join('-'));
  return [...new Set([...candidates, name].map((candidate) => candidate.slice(0, longestTag)))];
}

/**
 * The first word of each name, or more of it when that is taken, and a number
 * as a last resort, so every profile's tag is its own.
 */
export function tagsFor(profilePaths: readonly string[]): ReadonlyMap<string, string> {
  const tags = new Map<string, string>();
  const taken = new Set([ownSettingsTag]);
  for (const profilePath of [...new Set(profilePaths)].toSorted()) {
    const candidates = tagCandidates(profilePath);
    let tag = candidates.find((candidate) => !taken.has(candidate.toLowerCase()));
    const stem = (candidates[0] ?? 'profile').slice(0, longestTag - 2);
    for (let number = 2; tag === undefined; number += 1) {
      const numbered = `${stem}${number}`;
      tag = taken.has(numbered.toLowerCase()) ? undefined : numbered;
    }
    tags.set(profilePath, tag);
    taken.add(tag.toLowerCase());
  }
  return tags;
}

const versionsOfResolvedProfiles = new WeakMap<object, string>();

export type ResolvedProfile = Awaited<ReturnType<typeof resolveProfile>>;

export async function versionOf({ profile }: Pick<ResolvedProfile, 'profile'>): Promise<string> {
  const version = versionsOfResolvedProfiles.get(profile) ?? (await hexDigest('SHA-256', stringifyProfile(profile)));
  versionsOfResolvedProfiles.set(profile, version);
  return version;
}

/** What the profile sets, with what it references, so an edit to a draft changes nothing. */
export async function profileVersion(file: string): Promise<string> {
  return versionOf(await resolveProfile(file));
}

function variablesSetBy({ profile, sources, chain }: ResolvedProfile): readonly VariableSet[] {
  return (profile.variables ?? []).map((entry) => ({
    name: entry.name,
    value: entry.absent === true ? undefined : entry.value,
    isLinked: sources.variables[entry.name] !== chain[0],
  }));
}

function secretsNamedBy({ profile, sources, chain }: ResolvedProfile): readonly SecretsNamed[] {
  return [
    { environment: undefined, names: (profile.secrets ?? []).map(({ name }) => name), isLinked: false },
    ...(profile.environments ?? []).map((environment) => ({
      environment: environment.name,
      names: environment.absent === true ? [] : (environment.secrets ?? []).map(({ name }) => name),
      isLinked: sources.environments[environment.name] !== chain[0],
    })),
  ];
}

/**
 * Which profiles each repository uses, kept in the shared preferences so they
 * follow the profiles to their config repository. Saving a list applies
 * nothing: an apply records the version of each profile it applied, which is
 * how a repository whose profiles changed since is told apart.
 */
export class RepositoryProfiles implements ProfileAssignments {
  readonly #preferences: PreferenceStore;
  readonly #profiles: ProfilesInFolder;
  readonly #read = signal<ReadProfiles>({
    versions: new Map(),
    variables: new Map(),
    secrets: new Map(),
    unresolvable: new Set(),
  });
  #checkTurn = 0;

  readonly fillers: FillerSecrets;

  constructor(preferences: PreferenceStore, profiles: ProfilesInFolder) {
    this.#preferences = preferences;
    this.fillers = new FillerSecrets(preferences);
    this.#profiles = profiles;
  }

  readonly #assignments = computed(() => assignmentsIn(this.#preferences.read(repositoryProfilesKey)));
  readonly #folders = computed(() => foldersIn(this.#preferences.read(repositoryFoldersKey)));
  readonly #folderByLowerCaseRepository = computed(() => folderByLowerCaseRepository(this.#folders.value));

  /** By path in the profiles folder, every file listed there. Own settings outside their place have a problem. */
  readonly #listed = computed<ReadonlyMap<string, ProfileListing>>(
    () =>
      new Map(
        this.#profiles.listings.value.map((listing) => {
          const profilePath = relative(this.#profiles.folder.value, listing.file);
          const problem = listing.problem ?? misplacedOwnSettingsProblem(profilePath, listing.repository);
          return [profilePath, { ...listing, problem }];
        }),
      ),
  );

  /** By repository, in lower case, the files that hold its own settings: one, unless another was added by hand. */
  readonly #ownSettings = computed<ReadonlyMap<string, readonly string[]>>(() => {
    const found = new Map<string, readonly string[]>();
    for (const [profilePath, listing] of this.#listed.value) {
      for (const repository of repositoriesWithOwnSettingsIn(listing, profilePath)) {
        found.set(repository, [...(found.get(repository) ?? []), profilePath]);
      }
    }
    return found;
  });

  readonly #ownSettingsPaths = computed<ReadonlySet<string>>(
    () => new Set([...this.#ownSettings.value.values()].flat()),
  );

  /** Until they are, a repository's own settings are not known, so nothing it uses can be told or applied. */
  readonly areProfilesListed = computed(() => this.#profiles.listed.value);

  readonly tags = computed(() =>
    tagsFor(
      this.partsOf([
        ...[...this.#listed.value.keys()].filter((profilePath) => !this.#ownSettingsPaths.value.has(profilePath)),
        ...Object.values(this.#assignments.value).flatMap((item) => item.profiles),
        ...this.#folders.value.flatMap((folder) => folder.profiles ?? []),
      ]).profiles,
    ),
  );

  /** The repositories, in lower case, that use any profile or have settings of their own. */
  readonly repositoriesWithProfiles = computed(() => [
    ...new Set([
      ...Object.entries(this.#assignments.value).flatMap(([repository, item]) =>
        item.profiles.length > 0 || (item.authoritative?.length ?? 0) > 0 ? [repository] : [],
      ),
      ...this.#folders.value.flatMap((folder) =>
        (folder.profiles ?? []).length > 0 ? folder.repositories.map(keyOf) : [],
      ),
      ...this.#ownSettings.value.keys(),
    ]),
  ]);

  /** Whether it was given profiles or settings of its own here, even if it has none of them now but what was applied. */
  wasSetUp(repository: string): boolean {
    return this.assignment(repository) !== undefined || this.ownSettingsOf(repository).length > 0;
  }

  assignment(repository: string): Assignment | undefined {
    return this.#assignments.value[keyOf(repository)];
  }

  savedStateOf(repository: string): string {
    return savedStateText(assignmentsIn(this.#preferences.readSaved(repositoryProfilesKey))[keyOf(repository)]);
  }

  readonly isVariable = (profilePath: string): boolean => {
    const listing = this.#listed.value.get(profilePath);
    // One that is gone or can't be read may name no kind.
    return listing?.kind === undefined && listing?.problem !== null
      ? isVariablePath(profilePath)
      : listing.kind === 'variable';
  };

  partsOf(assigned: readonly string[]): AssignedParts {
    return partsOf(assigned, this.isVariable);
  }

  nounsOf(assigned: readonly string[]): AssignedNouns {
    return nounsOfAssigned(this.partsOf(assigned));
  }

  /** As an apply names them, those among everything the repository uses. */
  shownVariablesOf(repository: string): readonly string[] {
    return this.partsOf(this.profilesOf(repository)).variables.map(shownProfileName);
  }

  /** As GitHub has it, which its file can be named differently from. */
  readonly variableNameOf = (profilePath: string): string =>
    variableOrSecretKey(this.#listed.value.get(profilePath)?.variable?.name ?? profileName(profilePath));

  /** The value that wins for each variable the repository gets, in the order what sets it applies. */
  variablesOf(repository: string): readonly RepositoryVariable[] {
    const inherited = this.inheritedProfilesOf(repository);
    const winning = new Map<string, RepositoryVariable>();
    const missing: RepositoryVariable[] = [];
    for (const profilePath of this.profilesOf(repository)) {
      const isShared = this.isVariable(profilePath);
      const isFromFolder = isShared && inherited.includes(profilePath);
      if (isShared && this.areProfilesListed.value && !this.isListed(profilePath)) {
        missing.push({
          name: profileName(profilePath),
          value: undefined,
          from: isFromFolder ? 'folder' : 'shared',
          isMissing: true,
        });
        continue;
      }
      for (const { name, value, isLinked } of this.#variablesSetBy(profilePath)) {
        const key = variableOrSecretKey(name);
        winning.delete(key);
        winning.set(key, {
          name: key,
          value,
          from: isFromFolder ? 'folder' : isShared ? 'shared' : this.#originOf(repository, profilePath, isLinked),
        });
      }
    }
    return [...winning.values(), ...missing];
  }

  /** Those of the repository itself, then of each environment, as an apply puts them together, less the lists with no name. */
  secretsOf(repository: string): readonly RepositorySecrets[] {
    const own = new Map<string, RepositorySecrets['secrets'][number]>();
    const byEnvironment = new Map<string, RepositorySecrets>();
    for (const profilePath of this.profilesOf(repository)) {
      for (const { environment, names, isLinked } of this.#read.value.secrets.get(profilePath) ?? []) {
        const from = this.#originOf(repository, profilePath, isLinked);
        const secrets = names.map((name) => ({ name: variableOrSecretKey(name), from }));
        if (environment === undefined) {
          // Listing a name again changes nothing, so it comes from what lists it first.
          for (const secret of secrets.filter(({ name }) => !own.has(name))) {
            own.set(secret.name, secret);
          }
        } else {
          // A later profile's environment replaces an earlier one whole, its secrets included.
          byEnvironment.set(listSectionEntries.environments.key(environment), { environment, secrets });
        }
      }
    }
    return [{ environment: undefined, secrets: [...own.values()] }, ...byEnvironment.values()].filter(
      ({ secrets }) => secrets.length > 0,
    );
  }

  /** For what a profile sets. Own settings can link it from a library, where it's shared. */
  #originOf(repository: string, profilePath: string, isLinked: boolean): OriginInProfiles {
    return !this.ownSettingsOf(repository).includes(profilePath)
      ? { profile: profilePath }
      : isLinked
        ? 'shared'
        : 'own-settings';
  }

  /** A shared variable's listing tells what it holds before its file is read. */
  #variablesSetBy(profilePath: string): readonly VariableSet[] {
    const shared = this.#listed.value.get(profilePath)?.variable;
    return (
      this.#read.value.variables.get(profilePath) ?? (shared === undefined ? [] : [{ ...shared, isLinked: false }])
    );
  }

  /** In the order they apply, the repository's own settings last, so they win over every profile. */
  profilesOf(repository: string): readonly string[] {
    return [...this.profilesUnderOwnSettingsOf(repository), ...this.ownSettingsOf(repository)];
  }

  profilesUnderOwnSettingsOf(repository: string): readonly string[] {
    const ownSettings = this.ownSettingsOf(repository);
    return [...new Set([...this.inheritedProfilesOf(repository), ...this.ownProfilesOf(repository)])].filter(
      (profilePath) => !ownSettings.includes(profilePath),
    );
  }

  ownSettingsOf(repository: string): readonly string[] {
    return this.#ownSettings.value.get(keyOf(repository)) ?? [];
  }

  /** The one of its files in the place Repotted keeps it, where it is edited; any other has a problem. */
  editableOwnSettingsOf(repository: string): string | undefined {
    const place = keyOf(ownSettingsPath(repository));
    return this.ownSettingsOf(repository).find((profilePath) => keyOf(profilePath) === place);
  }

  /** Where the repository's own settings are, or will be once it has any. */
  ownSettingsFileOf(repository: string): string {
    return this.fileOf(this.editableOwnSettingsOf(repository) ?? ownSettingsPath(repository));
  }

  /** Why no profile can be applied to the repository: its own settings, which always apply too, can't be read. */
  ownSettingsProblemOf(repository: string): string | undefined {
    return this.ownSettingsOf(repository)
      .map((profilePath) => this.problemOf(profilePath))
      .find((problem) => problem !== undefined);
  }

  problemOf(profilePath: string): string | undefined {
    const { problem = null, file = '' } = this.#listed.value.get(profilePath) ?? {};
    return problem === null ? undefined : reasonOf(problem, file);
  }

  authoritativeOf(repository: string): readonly OwnableSection[] {
    return this.assignment(repository)?.authoritative ?? [];
  }

  inheritedProfilesOf(repository: string): readonly string[] {
    return this.#folderByLowerCaseRepository.value.get(keyOf(repository))?.folder.profiles ?? [];
  }

  ownProfilesOf(repository: string): readonly string[] {
    return this.assignment(repository)?.profiles ?? [];
  }

  tagOf(profilePath: string): string {
    return this.#ownSettingsPaths.value.has(profilePath)
      ? ownSettingsTag
      : (this.tags.value.get(profilePath) ?? profileName(profilePath).slice(0, longestTag));
  }

  /** Undefined for a file outside the profiles folder, such as one built into Repotted. */
  pathOf(file: string): string | undefined {
    const folder = this.#profiles.folder.value;
    const path = relative(folder, file);
    return path.startsWith('..') || path.startsWith('/') ? undefined : path;
  }

  fileOf(profilePath: string): string {
    return join(this.#profiles.folder.value, profilePath);
  }

  isListed(profilePath: string): boolean {
    return this.#listed.value.get(profilePath)?.problem === null;
  }

  isMissing(profilePath: string): boolean {
    return !this.#listed.value.has(profilePath);
  }

  /** Reads the version of every profile a repository uses, so each repository's status can be told. */
  async check(): Promise<void> {
    const turn = (this.#checkTurn += 1);
    const read = await this.#readProfiles();
    if (turn === this.#checkTurn) {
      this.#read.value = read;
    }
  }

  async #readProfiles(): Promise<ReadProfiles> {
    const used = new Set([
      ...Object.values(this.#assignments.peek()).flatMap((item) => item.profiles),
      ...this.#folders.peek().flatMap((folder) => folder.profiles ?? []),
      ...this.#ownSettingsPaths.peek(),
    ]);
    const versions = new Map<string, string>();
    const variables = new Map<string, readonly VariableSet[]>();
    const secrets = new Map<string, readonly SecretsNamed[]>();
    const unresolvable = new Set<string>();
    for (const profilePath of used) {
      if (!this.isListed(profilePath)) {
        continue;
      }
      try {
        const resolved = await resolveProfile(this.fileOf(profilePath));
        versions.set(profilePath, await versionOf(resolved));
        variables.set(profilePath, variablesSetBy(resolved));
        secrets.set(profilePath, secretsNamedBy(resolved));
      } catch {
        unresolvable.add(profilePath);
      }
    }
    return { versions, variables, secrets, unresolvable };
  }

  status(repository: string): AssignmentStatus {
    return this.#statusWith(repository, this.#read.value);
  }

  /** By repository, in lower case, by its profiles as they are saved now, without waiting for a check. */
  async readStatuses(): Promise<ReadonlyMap<string, StatusAsSaved>> {
    const read = await this.#readProfiles();
    return new Map(
      this.repositoriesWithProfiles.peek().map((repository) => [
        repository,
        {
          status: this.#statusWith(repository, read),
          versions: this.profilesOf(repository).flatMap((profile): AppliedVersion[] => {
            const version = read.versions.get(profile);
            return version === undefined ? [] : [{ profile, version }];
          }),
        },
      ]),
    );
  }

  #statusWith(repository: string, { versions, unresolvable }: ReadProfiles): AssignmentStatus {
    const assignment = { ...this.assignment(repository), profiles: this.profilesOf(repository) };
    const authoritative = this.authoritativeOf(repository);
    if (assignment.profiles.length === 0 && authoritative.length === 0) {
      return { kind: 'none' };
    }
    if (!this.areProfilesListed.value) {
      return { kind: 'checking' };
    }
    const missing = assignment.profiles.filter((profilePath) => this.isMissing(profilePath));
    const unreadable = assignment.profiles.filter(
      (profilePath) =>
        this.#listed.value.has(profilePath) && (!this.isListed(profilePath) || unresolvable.has(profilePath)),
    );
    if (missing.length > 0 || unreadable.length > 0) {
      return { kind: 'missing', missing, unreadable };
    }
    if (assignment.profiles.some((profilePath) => !versions.has(profilePath))) {
      return { kind: 'checking' };
    }
    const applied = assignment.applied ?? [];
    if (assignment.applied === undefined || (applied.length === 0 && assignment.profiles.length > 0)) {
      return { kind: 'not-applied' };
    }
    const appliedVersion = new Map(applied.map((item) => [item.profile, item.version]));
    const notApplied = assignment.profiles.filter((profilePath) => !appliedVersion.has(profilePath));
    const changed = assignment.profiles.filter(
      (profilePath) => appliedVersion.has(profilePath) && appliedVersion.get(profilePath) !== versions.get(profilePath),
    );
    const removed = applied
      .map((item) => item.profile)
      .filter((profilePath) => !assignment.profiles.includes(profilePath));
    const reordered = !isSameList(
      applied.map((item) => item.profile).filter((profilePath) => assignment.profiles.includes(profilePath)),
      assignment.profiles.filter((profilePath) => appliedVersion.has(profilePath)),
    );
    const ownershipChanged = !isSameList(
      ownableSections.filter((section) => authoritative.includes(section)),
      ownableSections.filter((section) => assignment.appliedAuthoritative?.includes(section) === true),
    );
    return changed.length === 0 && notApplied.length === 0 && removed.length === 0 && !reordered && !ownershipChanged
      ? { kind: 'current' }
      : {
          kind: 'changed',
          changed,
          notApplied,
          removed,
          reordered,
          ...(ownershipChanged ? { ownershipChanged: true } : {}),
        };
  }

  /** Text that changes whenever what the repository's profiles and own settings set does; undefined until that is known. */
  versionsTextOf(repository: string): string | undefined {
    const profiles = this.profilesOf(repository);
    const { versions, unresolvable } = this.#read.value;
    return !this.areProfilesListed.value ||
      profiles.some((path) => this.isListed(path) && !versions.has(path) && !unresolvable.has(path))
      ? undefined
      : JSON.stringify(profiles.map((path) => [path, versions.get(path) ?? null]));
  }

  #appliesWithoutOwnProfiles(repository: string): boolean {
    return this.inheritedProfilesOf(repository).length > 0 || this.ownSettingsOf(repository).length > 0;
  }

  /** The repository's own profiles alone: its own shared variables stay, and keep their places among them. */
  setProfiles(repository: string, profiles: readonly string[], authoritative?: readonly AuthoritativeSection[]): void {
    const owned = ownableSections.filter((section) =>
      (authoritative ?? this.authoritativeOf(repository)).includes(section),
    );
    this.#change(repository, (current) =>
      this.#withOwnList(
        repository,
        (own) => joinedParts(own, { profiles: [...new Set(profiles)], variables: this.partsOf(own).variables }),
        { ...current, authoritative: owned },
      ),
    ).catch(() => undefined);
  }

  /** The repository's own shared variables alone, as `setProfiles` does its profiles. */
  setVariables(repository: string, variables: readonly string[]): Promise<boolean> {
    return this.#change(
      repository,
      (current) =>
        this.#withOwnList(
          repository,
          (own) => joinedParts(own, { profiles: this.partsOf(own).profiles, variables: [...new Set(variables)] }),
          current,
        ),
      { notify: false },
    );
  }

  /** By path, whether `addVariables` adds it to the repository's own list. One of its folder's is there already. */
  outcomesOfAddingVariables(repository: string, variables: readonly string[]): ReadonlyMap<string, AddingOutcome> {
    return this.#outcomesOfAdding(this.ownProfilesOf(repository), repository, variables);
  }

  /** Gives each repository the shared variables it lacks, in one save. */
  addVariables(repositories: readonly string[], variables: readonly string[]): Promise<boolean> {
    return this.#changeEach(
      repositories,
      (current, repository) =>
        this.#withOwnList(
          repository,
          (own) => withAssigned(own, thoseAdded(this.#outcomesOfAdding(own, repository, variables)), this.isVariable),
          current,
        ),
      { notify: false },
    );
  }

  #outcomesOfAdding(
    own: readonly string[],
    repository: string,
    variables: readonly string[],
  ): ReadonlyMap<string, AddingOutcome> {
    const inherited = this.inheritedProfilesOf(repository);
    const outcomes = outcomesOfAssigning(
      own,
      variables.filter((profilePath) => !inherited.includes(profilePath)),
      this.variableNameOf,
      this.isVariable,
    );
    return new Map(variables.map((profilePath) => [profilePath, outcomes.get(profilePath) ?? 'already-there']));
  }

  /** Keep the applied baseline with inherited layers, so removing own layers still reports drift. */
  #withOwnList(
    repository: string,
    change: (own: readonly string[]) => readonly string[],
    current: Partial<Assignment> = {},
  ): Assignment | undefined {
    const profiles = change(current.profiles ?? []);
    return profiles.length === 0 &&
      !this.#appliesWithoutOwnProfiles(repository) &&
      (current.authoritative ?? []).length === 0
      ? undefined
      : { ...current, profiles };
  }

  /** Records the effective layers without copying inherited ones into the repository's own list. */
  recordApplied(
    repository: string,
    applied: readonly AppliedVersion[],
    authoritative: readonly AuthoritativeSection[] = [],
    options: RecordOptions = {},
  ): Promise<boolean> {
    const appliesWithoutOwnProfiles = this.#appliesWithoutOwnProfiles(repository);
    return this.#change(
      repository,
      (current) =>
        current === undefined && !appliesWithoutOwnProfiles
          ? undefined
          : {
              ...current,
              profiles: current?.profiles ?? [],
              applied: [...applied],
              appliedAuthoritative: ownableSections.filter((section) => authoritative.includes(section)),
            },
      options,
    );
  }

  /**
   * One profile applied by itself, added to the end of the repository's list.
   * Without a version, as after an apply that left some of it out, it counts as not applied yet.
   * The repository's own settings are applied with it, and stay after it.
   */
  recordAdded(
    repository: string,
    profilePath: string,
    version: string | undefined,
    ownSettings: readonly AppliedVersion[] = [],
    options: RecordOptions = {},
  ): Promise<boolean> {
    return this.#change(
      repository,
      (current) => {
        const ownPaths = this.ownSettingsOf(repository);
        const before = (current?.applied ?? []).filter((item) => item.profile !== profilePath);
        return {
          ...current,
          profiles: [...(current?.profiles ?? []).filter((other) => other !== profilePath), profilePath],
          applied:
            version === undefined
              ? before
              : [
                  ...before.filter((item) => !ownPaths.includes(item.profile)),
                  { profile: profilePath, version },
                  ...(ownSettings.length > 0 ? ownSettings : before.filter((item) => ownPaths.includes(item.profile))),
                ],
        };
      },
      options,
    );
  }

  /**
   * Counts the versions compared as applied, for repositories that have
   * nothing left to write of them. One last applied otherwise keeps its record.
   */
  recordNothingToApply(
    comparedByRepository: ReadonlyMap<string, ComparedVersions>,
    { commitAfter }: Pick<SaveOptions, 'commitAfter'> = {},
  ): Promise<boolean> {
    if (comparedByRepository.size === 0) {
      return Promise.resolve(true);
    }
    return this.#preferences.save(
      repositoryProfilesKey,
      (saved) => {
        const all = assignmentsIn(saved);
        return Object.fromEntries(
          Object.entries(all).map(([repository, assignment]) => {
            const compared = comparedByRepository.get(repository);
            const isLastApplied = (versions: readonly AppliedVersion[]): boolean =>
              JSON.stringify(versions) === JSON.stringify(assignment.applied);
            return compared?.appliedBefore.some(isLastApplied) === true
              ? [repository, { ...assignment, applied: [...compared.versions] }]
              : [repository, assignment];
          }),
        );
      },
      { notify: false, commitAfter },
    );
  }

  /** The repositories, in lower case, whose profiles changed since they were last applied. */
  readonly changedRepositories = computed(() =>
    this.repositoriesWithProfiles.value.filter((repository) => this.status(repository).kind === 'changed'),
  );

  #change(
    repository: string,
    change: (current: Assignment | undefined) => Assignment | undefined,
    options: RecordOptions = {},
  ): Promise<boolean> {
    return this.#changeEach([repository], change, options);
  }

  #changeEach(
    repositories: readonly string[],
    change: (current: Assignment | undefined, repository: string) => Assignment | undefined,
    { onlyOverSavedState, ...options }: RecordOptions,
  ): Promise<boolean> {
    return this.#preferences.save(
      repositoryProfilesKey,
      (saved) => {
        const all = assignmentsIn(saved);
        if (
          onlyOverSavedState !== undefined &&
          repositories.some((repository) => savedStateText(all[keyOf(repository)]) !== onlyOverSavedState)
        ) {
          return saved;
        }
        const changing = new Set(repositories.map(keyOf));
        const kept = Object.fromEntries(Object.entries(all).filter(([other]) => !changing.has(other)));
        for (const key of changing) {
          const next = change(all[key], key);
          if (next !== undefined) {
            kept[key] = {
              profiles: next.profiles,
              ...((next.authoritative?.length ?? 0) > 0 ? { authoritative: next.authoritative } : {}),
              ...(next.applied === undefined ? {} : { applied: next.applied }),
              ...((next.appliedAuthoritative?.length ?? 0) > 0
                ? { appliedAuthoritative: next.appliedAuthoritative }
                : {}),
            };
          }
        }
        return Object.keys(kept).length > 0 ? kept : undefined;
      },
      options,
    );
  }
}
