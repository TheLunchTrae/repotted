import type { CompanionFile } from '@repotted/core';

import { type Folder, foldersIn, repositoryFoldersKey, sameName } from '../preferences/preference-changes.js';
import type { SharedPreferences } from '../preferences/shared-preferences.js';
import type { ProfileAssignee, ProfilesSource, ProfileUse } from '../profiles/profiles.js';
import type { RepositoryProfiles } from './repository-profiles.js';
import { type Assignment, assignmentsIn, repositoryProfilesKey } from './saved-assignments.js';

type Values = Readonly<Record<string, unknown>>;

class AssignmentsChangedError extends Error {
  constructor() {
    super('The assignments changed since you were asked. Check the list, then delete again.');
    this.name = 'AssignmentsChangedError';
  }
}

/** Folders first, since each stands for the repositories in it. */
function assigneesIn(values: Values, profilePaths: readonly string[]): ProfileAssignee[] {
  const among = (profiles: readonly string[] = []): string[] => profiles.filter((path) => profilePaths.includes(path));
  return [
    ...foldersIn(values[repositoryFoldersKey]).map((folder) => ({
      kind: 'folder' as const,
      name: folder.name,
      repositoryCount: folder.repositories.length,
      profiles: among(folder.profiles),
    })),
    ...Object.entries(assignmentsIn(values[repositoryProfilesKey]))
      .toSorted(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }))
      .map(([name, assignment]) => ({ kind: 'repository' as const, name, profiles: among(assignment.profiles) })),
  ].filter((assignee) => assignee.profiles.length > 0);
}

function isConfirmed(assignee: ProfileAssignee, confirmed: readonly ProfileAssignee[]): boolean {
  return confirmed.some(
    (other) =>
      other.kind === assignee.kind &&
      sameName(other.name, assignee.name) &&
      assignee.profiles.every((path) => other.profiles.includes(path)),
  );
}

function foldersWithout(folders: readonly Folder[], profilePaths: readonly string[]): Folder[] {
  return folders.map((folder) => {
    const { profiles = [], ...withoutAnyProfile } = folder;
    const kept = profiles.filter((path) => !profilePaths.includes(path));
    return kept.length > 0 ? { ...folder, profiles: kept } : withoutAnyProfile;
  });
}

/**
 * What was applied stays recorded, so a repository still shows that what it
 * was given came from a profile it no longer uses. One left with nothing of
 * its own and nothing from its folder is forgotten, as when its last profile
 * is taken off by hand. Its own settings are something of its own.
 */
function assignmentsWithout(
  assignments: Readonly<Record<string, Assignment>>,
  folders: readonly Folder[],
  profilePaths: readonly string[],
  hasOwnSettings: (repository: string) => boolean,
): Record<string, Assignment> | undefined {
  const inheritsProfiles = (repository: string): boolean =>
    folders.some(
      (folder) => (folder.profiles ?? []).length > 0 && folder.repositories.some((name) => sameName(name, repository)),
    );
  const kept = Object.entries(assignments).flatMap(([repository, assignment]): [string, Assignment][] => {
    const profiles = assignment.profiles.filter((path) => !profilePaths.includes(path));
    const isForgotten =
      profiles.length === 0 &&
      assignment.profiles.length > 0 &&
      (assignment.authoritative ?? []).length === 0 &&
      !inheritsProfiles(repository) &&
      !hasOwnSettings(repository);
    return isForgotten ? [] : [[repository, { ...assignment, profiles }]];
  });
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/** Throws when a repository or folder uses one of the profiles without that having been confirmed. */
function valuesWithout(
  values: Values,
  profilePaths: readonly string[],
  confirmed: readonly ProfileAssignee[],
  hasOwnSettings: (repository: string) => boolean,
): Values {
  const assignees = assigneesIn(values, profilePaths);
  if (!assignees.every((assignee) => isConfirmed(assignee, confirmed))) {
    throw new AssignmentsChangedError();
  }
  const folders = foldersWithout(foldersIn(values[repositoryFoldersKey]), profilePaths);
  const isAssignedTo = (kind: ProfileAssignee['kind']): boolean => assignees.some((assignee) => assignee.kind === kind);
  return {
    ...values,
    ...(isAssignedTo('folder') ? { [repositoryFoldersKey]: folders } : {}),
    ...(isAssignedTo('repository')
      ? {
          [repositoryProfilesKey]: assignmentsWithout(
            assignmentsIn(values[repositoryProfilesKey]),
            folders,
            profilePaths,
            hasOwnSettings,
          ),
        }
      : {}),
  };
}

/** Which repositories and folders use profiles, for the profiles page to ask about and take back. */
export class AssignedProfiles implements ProfileUse {
  readonly #preferences: Pick<SharedPreferences, 'read' | 'save' | 'saveInCommit'>;
  readonly #assignments: RepositoryProfiles;

  constructor(preferences: Pick<SharedPreferences, 'read' | 'save' | 'saveInCommit'>, assignments: RepositoryProfiles) {
    this.#preferences = preferences;
    this.#assignments = assignments;
  }

  repositoriesUsing(files: readonly string[]): readonly string[] {
    return this.#assignments.repositoriesWithProfiles.value.filter((repository) =>
      this.#assignments.profilesOf(repository).some((path) => files.includes(this.#assignments.fileOf(path))),
    );
  }

  assigneesOf(files: readonly string[]): readonly ProfileAssignee[] {
    return assigneesIn(this.#savedValues(), this.#pathsOf(files));
  }

  async unassign(files: readonly string[], confirmed: readonly ProfileAssignee[]): Promise<void> {
    const before = this.#savedValues();
    const after = valuesWithout(before, this.#pathsOf(files), confirmed, this.#hasOwnSettings);
    for (const key of [repositoryProfilesKey, repositoryFoldersKey]) {
      if (after[key] !== before[key] && !(await this.#preferences.save(key, () => after[key], false))) {
        throw new Error("This browser couldn't save the change to the assignments.");
      }
    }
  }

  unassignInCommit(
    files: readonly string[],
    confirmed: readonly ProfileAssignee[],
    source: ProfilesSource,
    commit: (preferences: CompanionFile) => Promise<void>,
  ): Promise<void> {
    const paths = this.#pathsOf(files);
    return this.#preferences.saveInCommit(
      source,
      (values) => valuesWithout(values, paths, confirmed, this.#hasOwnSettings),
      commit,
    );
  }

  readonly #hasOwnSettings = (repository: string): boolean => this.#assignments.ownSettingsOf(repository).length > 0;

  #savedValues(): Values {
    return {
      [repositoryProfilesKey]: this.#preferences.read(repositoryProfilesKey),
      [repositoryFoldersKey]: this.#preferences.read(repositoryFoldersKey),
    };
  }

  #pathsOf(files: readonly string[]): string[] {
    return files.map((file) => this.#assignments.pathOf(file)).filter((path) => path !== undefined);
  }
}
