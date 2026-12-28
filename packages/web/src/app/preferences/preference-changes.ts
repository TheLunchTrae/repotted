import { type ConfigChange, isDeepEqual, sameName } from '@repotted/core';
import * as z from 'zod/mini';

import { byPosition } from '../chosen-order.js';
import { folderOrderChange, profileFoldersKey, savedFolderChanges } from '../profiles/profile-folders.js';
import { type IsVariable, isVariablePath } from '../repositories/assigned-variables.js';
import { fillerSecretChanges, fillerSecretsKey } from '../repositories/filler-secrets.js';
import { assignmentsIn, isSameList, repositoryProfilesKey } from '../repositories/saved-assignments.js';
import {
  addProfileListChanges,
  addProfileSettingChange,
  assignmentChanges,
  type ProfileChanges,
  profileConfigChanges,
  type ProfileTarget,
} from './assignment-changes.js';
import { readableItems } from './readable-entries.js';

export const hiddenOwnersKey = 'hidden-repository-owners';
export const hiddenRepositoriesKey = 'hidden-repositories';
/** Archived repositories are hidden unless something says otherwise, as being in this list does. */
export const shownArchivedRepositoriesKey = 'shown-archived-repositories';
export const repositoryFoldersKey = 'repository-folders';

/** Its repositories are by `owner/name`, in the order they were put in, or in the one chosen for them. */
export interface Folder {
  readonly name: string;
  readonly repositories: readonly string[];
  /** Whether the order of its repositories was chosen, and so is how they are listed. */
  readonly ordered?: boolean;
  /** Its place in the list, once the folders were put in order. */
  readonly position?: number;
  readonly profiles?: readonly string[];
  readonly applyProfilesOnMove?: boolean;
}

export const savedRepositoryFolder = z.object({
  name: z.string(),
  repositories: z.array(z.string()),
  ordered: z.catch(z.optional(z.boolean()), undefined),
  position: z.catch(z.optional(z.number()), undefined),
  profiles: z.optional(z.array(z.string())),
  applyProfilesOnMove: z.optional(z.boolean()),
});

export function byFolderName(left: Folder, right: Folder): number {
  return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
}

export function namesIn(value: unknown): readonly string[] {
  return readableItems(z.string(), value);
}

/** A file edited by hand may name a folder twice or a repository in two folders: the first of each counts. */
export function foldersIn(value: unknown): readonly Folder[] {
  const folders: Folder[] = [];
  const filed = new Set<string>();
  for (const folder of readableItems(savedRepositoryFolder, value)) {
    if (folders.some((earlier) => sameName(earlier.name, folder.name))) {
      continue;
    }
    const repositories = folder.repositories.filter((name) => {
      const isFirst = !filed.has(name.toLowerCase());
      filed.add(name.toLowerCase());
      return isFirst;
    });
    folders.push({
      name: folder.name,
      repositories,
      ...(folder.ordered === true ? { ordered: true } : {}),
      ...(folder.position === undefined ? {} : { position: folder.position }),
      ...(folder.profiles === undefined ? {} : { profiles: [...new Set(folder.profiles)] }),
      ...(folder.applyProfilesOnMove === undefined ? {} : { applyProfilesOnMove: folder.applyProfilesOnMove }),
    });
  }
  return folders.toSorted(byFolderName);
}

function hiddenChanges(before: unknown, after: unknown, noun: string, nouns: string): ConfigChange[] {
  const hiddenBefore = namesIn(before);
  const hiddenAfter = namesIn(after);
  const isIn = (list: readonly string[], name: string): boolean => list.some((other) => sameName(other, name));
  return [
    ...hiddenAfter.filter((name) => !isIn(hiddenBefore, name)).map((name) => ({ action: 'Hide', noun, nouns, name })),
    ...hiddenBefore.filter((name) => !isIn(hiddenAfter, name)).map((name) => ({ action: 'Show', noun, nouns, name })),
  ];
}

type Values = Readonly<Record<string, unknown>>;

function sharedRepositoriesInLowerCase(folder: Folder, other: Folder): readonly string[] {
  const inOther = new Set(other.repositories.map((name) => name.toLowerCase()));
  return folder.repositories.map((name) => name.toLowerCase()).filter((name) => inOther.has(name));
}

function folderChange(action: string, name: string): ConfigChange {
  return { action, noun: 'folder', nouns: 'folders', name };
}

function repositoryChange(action: string, nounQualifier: string, name: string): ConfigChange {
  return { action, noun: 'repository', nouns: 'repositories', nounQualifier, name };
}

/**
 * Pairs each folder gone with the folder made that shares the most
 * repositories with it, as a rename; a lone empty folder gone and a lone
 * folder made are a rename too. Changes saved together, such as a rename and a move
 * into the folder, are one commit, so the repositories need not match.
 */
function folderRenames(gone: readonly Folder[], made: readonly Folder[]): Map<Folder, Folder> {
  const renamedTo = new Map<Folder, Folder>();
  const taken = new Set<Folder>();
  for (const folderGone of gone) {
    let best: { folder: Folder; shared: number } | undefined;
    for (const folderMade of made) {
      const shared = sharedRepositoriesInLowerCase(folderGone, folderMade).length;
      if (!taken.has(folderMade) && shared > 0 && (best === undefined || shared > best.shared)) {
        best = { folder: folderMade, shared };
      }
    }
    if (best !== undefined) {
      renamedTo.set(folderGone, best.folder);
      taken.add(best.folder);
    }
  }
  const [loneGone] = gone;
  const [loneMade] = made;
  if (
    gone.length === 1 &&
    made.length === 1 &&
    loneGone !== undefined &&
    loneMade !== undefined &&
    loneGone.repositories.length === 0
  ) {
    renamedTo.set(loneGone, loneMade);
  }
  return renamedTo;
}

export function folderByLowerCaseRepository(
  folders: readonly Folder[],
): ReadonlyMap<string, { readonly repository: string; readonly folder: Folder }> {
  const filed = new Map<string, { repository: string; folder: Folder }>();
  for (const folder of folders) {
    for (const repository of folder.repositories) {
      filed.set(repository.toLowerCase(), { repository, folder });
    }
  }
  return filed;
}

/** One whose folder or profiles kept it listed was never hidden, so it is kept listed rather than shown. */
function shownArchivedChanges(before: Values, after: Values): ConfigChange[] {
  const filed = folderByLowerCaseRepository(foldersIn(before[repositoryFoldersKey]));
  const assigned = assignmentsIn(before[repositoryProfilesKey]);
  const hidden = new Set(namesIn(before[hiddenRepositoriesKey]).map((name) => name.toLowerCase()));
  return hiddenChanges(
    after[shownArchivedRepositoriesKey],
    before[shownArchivedRepositoriesKey],
    'repository',
    'repositories',
  ).map((change) =>
    change.action === 'Show' &&
    (filed.has(change.name.toLowerCase()) || change.name.toLowerCase() in assigned) &&
    !hidden.has(change.name.toLowerCase())
      ? { ...change, action: 'Keep', nounQualifier: 'listed' }
      : change,
  );
}

function describeFolderProfiles(changes: ProfileChanges, folderBefore: Folder | undefined, folderAfter: Folder): void {
  const target: ProfileTarget = { kind: 'folder', name: folderAfter.name };
  addProfileListChanges(changes, target, folderBefore?.profiles ?? [], folderAfter.profiles ?? []);
  const appliedOnMoveBefore = folderBefore?.applyProfilesOnMove ?? false;
  const appliedOnMoveAfter = folderAfter.applyProfilesOnMove ?? false;
  if (appliedOnMoveBefore !== appliedOnMoveAfter) {
    addProfileSettingChange(
      changes,
      target,
      appliedOnMoveAfter ? 'apply-on-move-turned-on' : 'apply-on-move-turned-off',
      folderAfter.profiles,
    );
  }
}

/** Of what is in the folder before and after, so a repository that comes or goes is no new order. */
function isReordered(before: Folder, after: Folder): boolean {
  return (
    before.ordered !== after.ordered ||
    (after.ordered === true &&
      !isSameList(sharedRepositoriesInLowerCase(before, after), sharedRepositoriesInLowerCase(after, before)))
  );
}

/** A folder made, renamed or deleted leaves the others at their places, so only a new order counts. */
function folderOrderChanges(
  before: readonly Folder[],
  after: readonly Folder[],
  renamedTo: ReadonlyMap<Folder, Folder>,
): ConfigChange[] {
  const isNewOrder = before.some((folderBefore) => {
    const folderAfter = renamedTo.get(folderBefore) ?? after.find((other) => sameName(other.name, folderBefore.name));
    return folderAfter !== undefined && folderAfter.position !== folderBefore.position;
  });
  const order = after.filter(({ position }) => position !== undefined).toSorted(byPosition);
  return isNewOrder
    ? [
        folderOrderChange(
          'folders',
          order.map(({ name }) => name),
        ),
      ]
    : [];
}

/** A folder deleted takes its profiles with it, so its profiles get no line. */
function folderProfileChanges(
  before: readonly Folder[],
  after: readonly Folder[],
  renamedTo: ReadonlyMap<Folder, Folder>,
  isVariable: IsVariable,
): ConfigChange[] {
  const changes: ProfileChanges = new Map();
  const kept = new Set<Folder>();
  for (const folderBefore of before) {
    const folderAfter = renamedTo.get(folderBefore) ?? after.find((other) => sameName(other.name, folderBefore.name));
    if (folderAfter !== undefined) {
      kept.add(folderAfter);
      describeFolderProfiles(changes, folderBefore, folderAfter);
    }
  }
  for (const folderMade of after.filter((folder) => !kept.has(folder))) {
    describeFolderProfiles(changes, undefined, folderMade);
  }
  return profileConfigChanges(changes, isVariable);
}

/**
 * A folder whose name changed only in case is renamed too. A deleted
 * folder's repositories leave it with the folder, so they get no line of
 * their own.
 */
function folderChanges(beforeValue: unknown, afterValue: unknown, isVariable: IsVariable): ConfigChange[] {
  const before = foldersIn(beforeValue);
  const after = foldersIn(afterValue);
  const findIn = (folders: readonly Folder[], name: string): Folder | undefined =>
    folders.find((other) => sameName(other.name, name));
  const gone = before.filter((folderBefore) => findIn(after, folderBefore.name) === undefined);
  const made = after.filter((folderAfter) => findIn(before, folderAfter.name) === undefined);
  const renamedTo = folderRenames(gone, made);
  const newNameByOldName = new Map<string, string>();
  for (const folderBefore of before) {
    const folderAfter = renamedTo.get(folderBefore) ?? findIn(after, folderBefore.name);
    if (folderAfter !== undefined && folderAfter.name !== folderBefore.name) {
      newNameByOldName.set(folderBefore.name.toLowerCase(), folderAfter.name);
    }
  }
  const madeByRename = new Set(renamedTo.values());
  const deleted = gone.filter((folderGone) => !renamedTo.has(folderGone));
  const changes: ConfigChange[] = [
    ...made
      .filter((folderMade) => !madeByRename.has(folderMade))
      .map((folderMade) => folderChange('Create', folderMade.name)),
    ...before.flatMap((folderBefore) => {
      const newName = newNameByOldName.get(folderBefore.name.toLowerCase());
      return newName === undefined ? [] : [folderChange('Rename', `${folderBefore.name} to ${newName}`)];
    }),
    ...deleted.map((folderGone) => folderChange('Delete', folderGone.name)),
    ...before.flatMap((folderBefore) => {
      const folderAfter = renamedTo.get(folderBefore) ?? findIn(after, folderBefore.name);
      return folderAfter !== undefined && isReordered(folderBefore, folderAfter)
        ? [folderChange('Reorder', folderAfter.name)]
        : [];
    }),
    ...folderOrderChanges(before, after, renamedTo),
    ...folderProfileChanges(before, after, renamedTo, isVariable),
  ];
  const currentName = (name: string): string => newNameByOldName.get(name.toLowerCase()) ?? name;
  const filedBefore = folderByLowerCaseRepository(before);
  const filedAfter = folderByLowerCaseRepository(after);
  for (const [key, { repository, folder }] of filedBefore) {
    if (!filedAfter.has(key) && !deleted.includes(folder)) {
      changes.push(repositoryChange('Take', `out of folder ${currentName(folder.name)}`, repository));
    }
  }
  for (const [key, { repository, folder }] of filedAfter) {
    const folderBefore = filedBefore.get(key)?.folder.name;
    if (folderBefore === undefined || !sameName(currentName(folderBefore), folder.name)) {
      changes.push(repositoryChange('Move', `to folder ${folder.name}`, repository));
    }
  }
  return changes;
}

export const preferenceLabels: ReadonlyMap<string, string> = new Map([
  [hiddenRepositoriesKey, 'hidden repositories'],
  [shownArchivedRepositoriesKey, 'shown archived repositories'],
  [hiddenOwnersKey, 'hidden owners'],
  [repositoryFoldersKey, 'folders'],
  [profileFoldersKey, 'profile folders'],
  [repositoryProfilesKey, 'profile assignments'],
  [fillerSecretsKey, 'secrets that hold the filler value'],
]);

function changesOf(key: string, before: unknown, after: unknown, isVariable: IsVariable): ConfigChange[] {
  if (key === hiddenRepositoriesKey) {
    return hiddenChanges(before, after, 'repository', 'repositories');
  }
  if (key === hiddenOwnersKey) {
    return hiddenChanges(before, after, 'owner', 'owners');
  }
  if (key === repositoryFoldersKey) {
    return folderChanges(before, after, isVariable);
  }
  if (key === repositoryProfilesKey) {
    return assignmentChanges(before, after, isVariable);
  }
  if (key === fillerSecretsKey) {
    return fillerSecretChanges(before, after);
  }
  if (key === profileFoldersKey) {
    return savedFolderChanges(before, after);
  }
  return [];
}

/** What saving `after` over `before` changes, for the commit's message. */
export function preferenceChanges(
  before: Values,
  after: Values,
  isVariable: IsVariable = isVariablePath,
): ConfigChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted();
  const changes = keys.flatMap((key): ConfigChange[] => {
    if (isDeepEqual(before[key], after[key])) {
      return [];
    }
    const described =
      key === shownArchivedRepositoriesKey
        ? shownArchivedChanges(before, after)
        : changesOf(key, before[key], after[key], isVariable);
    // Such as a list put in another order, or a key this version doesn't know.
    return described.length > 0
      ? described
      : [{ action: 'Update', noun: 'preference', nouns: 'preferences', name: preferenceLabels.get(key) ?? key }];
  });
  // Showing or hiding an archived repository can change both lists that say so.
  return [...new Map(changes.map((change) => [JSON.stringify(change), change])).values()];
}
