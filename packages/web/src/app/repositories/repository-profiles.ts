import { computed, signal } from '@preact/signals';
import {
  type AuthoritativeSection,
  hexDigest,
  ownSettingsPath,
  repositoryOfOwnSettingsPath,
  resolveProfile,
  stringifyProfile,
} from '@repotted/core';
import * as z from 'zod/mini';

import { basename, join, relative } from '../../engine/path.js';
import { folderByLowerCaseRepository, foldersIn, repositoryFoldersKey } from '../preferences/preference-changes.js';
import { readableEntries } from '../preferences/readable-entries.js';
import type { Change } from '../preferences/shared-preferences.js';
import { reasonOf } from '../profile-editor/profile-repair.js';
import type { ProfileListing } from '../profiles/profiles.js';
import type { ProfileAssignments } from './assignment-review.js';
import {
  type AppliedVersion,
  type Assignment,
  assignmentsIn,
  isSameList,
  type OwnableSection,
  ownableSections,
  repositoryProfilesKey,
} from './saved-assignments.js';

/** By profile path, the tags people chose; every other profile has one made from its name. */
export const profileTagsKey = 'profile-tags';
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
  /** What was recorded as applied when `versions` were compared with it. */
  readonly applied: readonly AppliedVersion[];
  readonly versions: readonly AppliedVersion[];
}

interface ReadVersions {
  /** By profile path, the version of what it sets. */
  readonly versions: ReadonlyMap<string, string>;
  /** Listed as readable, but they stopped resolving when their versions were read. */
  readonly unresolvable: ReadonlySet<string>;
}

export interface PreferenceStore {
  read(key: string): unknown;
  readSaved(key: string): unknown;
  save(key: string, change: Change, notify?: boolean): Promise<boolean>;
}

export interface ProfilesInFolder {
  readonly listings: { readonly value: readonly ProfileListing[] };
  readonly listed: { readonly value: boolean };
  readonly folder: { readonly value: string };
}

export const ownSettingsTag = 'own';

export const savedTag = z.string();

function keyOf(repository: string): string {
  return repository.toLowerCase();
}

function savedStateText(assignment: Assignment | undefined): string {
  return JSON.stringify(assignment ?? null);
}

export function tagOverridesIn(value: unknown): Readonly<Record<string, string>> {
  return readableEntries(savedTag, value);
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
 * A tag people chose comes first; the rest take the first word of the name,
 * or more of it when that is taken, and a number as a last resort, so every
 * profile's tag is its own.
 */
export function tagsFor(
  profilePaths: readonly string[],
  overrides: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> {
  const tags = new Map<string, string>();
  const taken = new Set([ownSettingsTag]);
  const sorted = [...new Set(profilePaths)].toSorted();
  for (const profilePath of sorted) {
    const chosen = overrides[profilePath]?.trim().slice(0, longestTag);
    if (chosen !== undefined && chosen !== '' && !taken.has(chosen.toLowerCase())) {
      tags.set(profilePath, chosen);
      taken.add(chosen.toLowerCase());
    }
  }
  for (const profilePath of sorted) {
    if (tags.has(profilePath)) {
      continue;
    }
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

/** What the profile sets, with what it references, so an edit to a draft changes nothing. */
export async function profileVersion(file: string): Promise<string> {
  const { profile } = await resolveProfile(file);
  const version = versionsOfResolvedProfiles.get(profile) ?? (await hexDigest('SHA-256', stringifyProfile(profile)));
  versionsOfResolvedProfiles.set(profile, version);
  return version;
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
  readonly #read = signal<ReadVersions>({ versions: new Map(), unresolvable: new Set() });
  #checkTurn = 0;

  constructor(preferences: PreferenceStore, profiles: ProfilesInFolder) {
    this.#preferences = preferences;
    this.#profiles = profiles;
  }

  readonly #assignments = computed(() => assignmentsIn(this.#preferences.read(repositoryProfilesKey)));
  readonly #tagOverrides = computed(() => tagOverridesIn(this.#preferences.read(profileTagsKey)));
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
      [
        ...[...this.#listed.value.keys()].filter((profilePath) => !this.#ownSettingsPaths.value.has(profilePath)),
        ...Object.values(this.#assignments.value).flatMap((item) => item.profiles),
        ...this.#folders.value.flatMap((folder) => folder.profiles ?? []),
      ],
      this.#tagOverrides.value,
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

  assignment(repository: string): Assignment | undefined {
    return this.#assignments.value[keyOf(repository)];
  }

  savedStateOf(repository: string): string {
    return savedStateText(assignmentsIn(this.#preferences.readSaved(repositoryProfilesKey))[keyOf(repository)]);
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
    const read = await this.#readVersions();
    if (turn === this.#checkTurn) {
      this.#read.value = read;
    }
  }

  async #readVersions(): Promise<ReadVersions> {
    const used = new Set([
      ...Object.values(this.#assignments.peek()).flatMap((item) => item.profiles),
      ...this.#folders.peek().flatMap((folder) => folder.profiles ?? []),
      ...this.#ownSettingsPaths.peek(),
    ]);
    const versions = new Map<string, string>();
    const unresolvable = new Set<string>();
    for (const profilePath of used) {
      if (!this.isListed(profilePath)) {
        continue;
      }
      try {
        versions.set(profilePath, await profileVersion(this.fileOf(profilePath)));
      } catch {
        unresolvable.add(profilePath);
      }
    }
    return { versions, unresolvable };
  }

  status(repository: string): AssignmentStatus {
    return this.#statusWith(repository, this.#read.value);
  }

  /** By repository, in lower case, by its profiles as they are saved now, without waiting for a check. */
  async readStatuses(): Promise<ReadonlyMap<string, StatusAsSaved>> {
    const read = await this.#readVersions();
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

  #statusWith(repository: string, { versions, unresolvable }: ReadVersions): AssignmentStatus {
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

  #appliesWithoutOwnProfiles(repository: string): boolean {
    return this.inheritedProfilesOf(repository).length > 0 || this.ownSettingsOf(repository).length > 0;
  }

  /** Keep the applied baseline with inherited layers, so removing own layers still reports drift. */
  setProfiles(repository: string, profiles: readonly string[], authoritative?: readonly AuthoritativeSection[]): void {
    const owned = ownableSections.filter((section) =>
      (authoritative ?? this.authoritativeOf(repository)).includes(section),
    );
    const unique = [...new Set(profiles)];
    this.#change(repository, (current) =>
      unique.length === 0 && !this.#appliesWithoutOwnProfiles(repository) && owned.length === 0
        ? undefined
        : { ...current, profiles: unique, authoritative: owned },
    ).catch(() => undefined);
  }

  /** Records the effective layers without copying inherited ones into the repository's own list. */
  recordApplied(
    repository: string,
    applied: readonly AppliedVersion[],
    authoritative: readonly AuthoritativeSection[] = [],
    notify = true,
    onlyOverSavedState?: string,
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
      notify,
      onlyOverSavedState,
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
    notify = true,
    onlyOverSavedState?: string,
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
      notify,
      onlyOverSavedState,
    );
  }

  /**
   * Counts the versions compared as applied, for repositories they give
   * nothing new to write. One whose record changed since then keeps it.
   */
  async recordNothingToApply(comparedByRepository: ReadonlyMap<string, ComparedVersions>): Promise<void> {
    if (comparedByRepository.size === 0) {
      return;
    }
    await this.#preferences.save(
      repositoryProfilesKey,
      (saved) => {
        const all = assignmentsIn(saved);
        return Object.fromEntries(
          Object.entries(all).map(([repository, assignment]) => {
            const compared = comparedByRepository.get(repository);
            return compared === undefined || JSON.stringify(compared.applied) !== JSON.stringify(assignment.applied)
              ? [repository, assignment]
              : [repository, { ...assignment, applied: [...compared.versions] }];
          }),
        );
      },
      false,
    );
  }

  /** The repositories, in lower case, whose profiles changed since they were last applied. */
  readonly changedRepositories = computed(() =>
    this.repositoriesWithProfiles.value.filter((repository) => this.status(repository).kind === 'changed'),
  );

  #change(
    repository: string,
    change: (current: Assignment | undefined) => Assignment | undefined,
    notify = true,
    onlyOverSavedState?: string,
  ): Promise<boolean> {
    const key = keyOf(repository);
    return this.#preferences.save(
      repositoryProfilesKey,
      (saved) => {
        const all = assignmentsIn(saved);
        if (onlyOverSavedState !== undefined && savedStateText(all[key]) !== onlyOverSavedState) {
          return saved;
        }
        const next = change(all[key]);
        const kept = Object.fromEntries(Object.entries(all).filter(([other]) => other !== key));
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
        return Object.keys(kept).length > 0 ? kept : undefined;
      },
      notify,
    );
  }
}
