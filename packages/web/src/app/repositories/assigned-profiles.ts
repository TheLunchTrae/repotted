import { type CompanionFile, sameName } from '@repotted/core';

import type { ApplyQueue } from '../apply/apply-queue.js';
import { type Folder, foldersIn, repositoryFoldersKey } from '../preferences/preference-changes.js';
import type { SharedPreferences } from '../preferences/shared-preferences.js';
import { ChangedSinceAsked } from '../profiles/background-work.js';
import { profileFoldersKey, type SavedFolder, savedFoldersIn, withSavedFolders } from '../profiles/profile-folders.js';
import type { ProfileAssignee, Profiles, ProfilesMove, ProfilesSource, ProfileUse } from '../profiles/profiles.js';
import { profileTagsKey, type RepositoryProfiles, tagOverridesIn } from './repository-profiles.js';
import { type Assignment, assignmentsIn, repositoryProfilesKey } from './saved-assignments.js';

type Values = Readonly<Record<string, unknown>>;

/** By path, those a repository or folder can be given: one being deleted would be taken off again. */
export function assignableProfiles(
  profiles: Pick<Profiles, 'listings' | 'pathOf' | 'backgroundChanges'>,
): readonly string[] {
  return profiles.listings.value
    .filter(
      (listing) =>
        listing.problem === null &&
        listing.kind === undefined &&
        profiles.backgroundChanges.changeTo(listing.file)?.filesAre !== 'Deleting',
    )
    .map((listing) => profiles.pathOf(listing));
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
    throw new ChangedSinceAsked('The assignments changed since you were asked. Check the list, then delete again.');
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

/** For a change made while the profiles were being deleted, which may name them still. */
function valuesNotNaming(values: Values, profilePaths: readonly string[]): Values {
  return {
    ...values,
    ...(repositoryFoldersKey in values
      ? { [repositoryFoldersKey]: foldersWithout(foldersIn(values[repositoryFoldersKey]), profilePaths) }
      : {}),
    ...(repositoryProfilesKey in values
      ? {
          [repositoryProfilesKey]: Object.fromEntries(
            Object.entries(assignmentsIn(values[repositoryProfilesKey])).map(([repository, assignment]) => [
              repository,
              { ...assignment, profiles: assignment.profiles.filter((path) => !profilePaths.includes(path)) },
            ]),
          ),
        }
      : {}),
  };
}

const keysNamingProfiles = [repositoryProfilesKey, repositoryFoldersKey, profileTagsKey, profileFoldersKey] as const;

/** With each moved file named by its new path. What that path still names from a file once deleted there gives way. */
function afterMove<Item>(
  items: readonly Item[],
  files: ReadonlyMap<string, string>,
  pathOf: (item: Item) => string,
  withPath: (item: Item, path: string) => Item,
): Item[] {
  const replaced = new Set(items.map((item) => files.get(pathOf(item))));
  return items.flatMap((item) => {
    const path = pathOf(item);
    const to = files.get(path);
    return to !== undefined ? [withPath(item, to)] : replaced.has(path) ? [] : [item];
  });
}

/** The same settings with each moved profile named by its new path, in what was applied too, so a move asks for no new apply. */
function valuesAfterMove(values: Values, { files, savedFolders, folder, ordered }: ProfilesMove): Values {
  const pathsAfterMove = (paths: readonly string[]): string[] =>
    afterMove(
      paths,
      files,
      (path) => path,
      (_, path) => path,
    );
  const assignments = assignmentsIn(values[repositoryProfilesKey]);
  const folders = foldersIn(values[repositoryFoldersKey]);
  const tags = tagOverridesIn(values[profileTagsKey]);
  const namesMoved = ({ profiles, applied = [] }: Assignment): boolean =>
    [...profiles, ...applied.map((item) => item.profile)].some((path) => files.has(path));
  return {
    ...values,
    ...(Object.values(assignments).some(namesMoved)
      ? {
          [repositoryProfilesKey]: Object.fromEntries(
            Object.entries(assignments).map(([repository, assignment]) => [
              repository,
              {
                ...assignment,
                profiles: pathsAfterMove(assignment.profiles),
                ...(assignment.applied === undefined
                  ? {}
                  : {
                      applied: afterMove(
                        assignment.applied,
                        files,
                        (item) => item.profile,
                        (item, path) => ({ ...item, profile: path }),
                      ),
                    }),
              },
            ]),
          ),
        }
      : {}),
    ...(folders.some((item) => (item.profiles ?? []).some((path) => files.has(path)))
      ? {
          [repositoryFoldersKey]: folders.map((item) =>
            item.profiles === undefined ? item : { ...item, profiles: pathsAfterMove(item.profiles) },
          ),
        }
      : {}),
    ...(Object.keys(tags).some((path) => files.has(path))
      ? {
          [profileTagsKey]: Object.fromEntries(
            afterMove(
              Object.entries(tags),
              files,
              ([path]) => path,
              ([, tag], path) => [path, tag],
            ),
          ),
        }
      : {}),
    [profileFoldersKey]: withSavedFolders(values[profileFoldersKey], { added: savedFolders, move: folder, ordered }),
  };
}

/** Which repositories and folders use profiles, for the profiles page to ask about, take back, and move along. */
export class AssignedProfiles implements ProfileUse {
  readonly #preferences: Pick<SharedPreferences, 'read' | 'save' | 'saveInCommit'>;
  readonly #assignments: RepositoryProfiles;
  readonly #applies: Pick<ApplyQueue, 'unfinishedWith'>;

  constructor(
    preferences: Pick<SharedPreferences, 'read' | 'save' | 'saveInCommit'>,
    assignments: RepositoryProfiles,
    applies: Pick<ApplyQueue, 'unfinishedWith'>,
  ) {
    this.#preferences = preferences;
    this.#assignments = assignments;
    this.#applies = applies;
  }

  repositoriesBeingApplied(files: readonly string[]): readonly string[] {
    return this.#applies.unfinishedWith(this.#pathsOf(files));
  }

  repositoriesUsing(files: readonly string[]): readonly string[] {
    return this.#assignments.repositoriesWithProfiles.value.filter((repository) =>
      this.#assignments.profilesOf(repository).some((path) => files.includes(this.#assignments.fileOf(path))),
    );
  }

  assigneesOf(files: readonly string[]): readonly ProfileAssignee[] {
    return assigneesIn(this.#savedValues(), this.#pathsOf(files));
  }

  savedFolders(): readonly SavedFolder[] {
    return savedFoldersIn(this.#preferences.read(profileFoldersKey));
  }

  async unassign(
    files: readonly string[],
    confirmed: readonly ProfileAssignee[],
    emptiedFolders: readonly string[],
  ): Promise<void> {
    const before = this.#savedValues();
    await this.#save(before, {
      ...valuesWithout(before, this.#pathsOf(files), confirmed, this.#hasOwnSettings),
      [profileFoldersKey]: withSavedFolders(before[profileFoldersKey], { added: emptiedFolders }),
    });
  }

  unassignInCommit(
    files: readonly string[],
    confirmed: readonly ProfileAssignee[],
    emptiedFolders: readonly string[],
    source: ProfilesSource,
    commit: (preferences: CompanionFile) => Promise<void>,
  ): Promise<void> {
    const paths = this.#pathsOf(files);
    const withEmptiedFolders = (values: Values): Values => ({
      ...values,
      [profileFoldersKey]: withSavedFolders(values[profileFoldersKey], { added: emptiedFolders }),
    });
    return this.#preferences.saveInCommit(
      source,
      (values) => withEmptiedFolders(valuesWithout(values, paths, confirmed, this.#hasOwnSettings)),
      commit,
      withEmptiedFolders,
      (values) => withEmptiedFolders(valuesNotNaming(values, paths)),
    );
  }

  async follow(move: ProfilesMove): Promise<void> {
    const before = this.#savedValues();
    await this.#save(before, valuesAfterMove(before, move));
  }

  followInCommit(
    move: ProfilesMove,
    source: ProfilesSource,
    commit: (preferences: CompanionFile) => Promise<void>,
  ): Promise<void> {
    const afterMove = (values: Values): Values => valuesAfterMove(values, move);
    return this.#preferences.saveInCommit(source, afterMove, commit, afterMove);
  }

  /** All of them or none: a value the browser refuses puts back those saved before it. */
  async #save(before: Values, after: Values): Promise<void> {
    const saved: string[] = [];
    for (const key of keysNamingProfiles.filter((name) => after[name] !== before[name])) {
      if (!(await this.#preferences.save(key, () => after[key], false))) {
        for (const earlier of saved) {
          await this.#preferences.save(earlier, () => before[earlier], false);
        }
        throw new Error("This browser couldn't save the change to what your profiles are used by.");
      }
      saved.push(key);
    }
  }

  readonly #hasOwnSettings = (repository: string): boolean => this.#assignments.ownSettingsOf(repository).length > 0;

  #savedValues(): Values {
    return Object.fromEntries(keysNamingProfiles.map((key) => [key, this.#preferences.read(key)]));
  }

  #pathsOf(files: readonly string[]): string[] {
    return files.map((file) => this.#assignments.pathOf(file)).filter((path) => path !== undefined);
  }
}
