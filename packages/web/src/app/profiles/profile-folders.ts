import { type ConfigChange, type DefinitionKind, definitionKind } from '@repotted/core';
import * as z from 'zod/mini';

import { byPosition } from '../chosen-order.js';
import { readableItems } from '../preferences/readable-entries.js';
import { libraryFolder } from './definition-types.js';
import type { ProfileListing } from './profiles.js';

/** The folders people made, emptied or put in order, kept beside the profiles since neither Git nor the file listing has an empty folder or an order. */
export const profileFoldersKey = 'profile-folders';

export const savedFolder = z.object({
  path: z.string(),
  order: z.catch(z.optional(z.array(z.string())), undefined),
  position: z.catch(z.optional(z.number()), undefined),
});

export interface SavedFolder {
  readonly path: string;
  /** The names of the files directly in it, in the order chosen for them; without one they are listed by name. */
  readonly order?: readonly string[] | undefined;
  /** Its place among the folders in the same one, once they were put in order. */
  readonly position?: number | undefined;
}

/** By path, the place each folder gets, or undefined for none. */
export type FolderPositions = ReadonlyMap<string, number | undefined>;

export function parentFolder(folder: string): string {
  return folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
}

export function isInFolder(folder: string, container: string): boolean {
  return container === '' || folder === container || folder.startsWith(`${container}/`);
}

/** Whether it is, or is in, the folder of the libraries. */
export function isAmongLibraries(folder: string): boolean {
  return isInFolder(folder.toLowerCase(), 'definitions');
}

/** Whether it is, or is in, a place where Repotted keeps repositories' own settings. */
export function isOwnSettingsFolder(folder: string): boolean {
  return /^repositories\/[^/]/iu.test(folder);
}

/** Whether Repotted keeps something other than profiles there, so it is no folder of profiles. */
function isReservedFolder(folder: string): boolean {
  return isAmongLibraries(folder) || isOwnSettingsFolder(folder);
}

export function libraryOf(folder: string): DefinitionKind | undefined {
  return definitionKind.options.find((kind) => isInFolder(folder, libraryFolder(kind)));
}

/** Where the page of its kind shows a file: a file outside its library, or a profile where profiles aren't kept, is in no folder there. */
export function folderOnPage(folder: string, kind: DefinitionKind | undefined): string {
  const library = libraryFolder(kind);
  const isElsewhere = kind === undefined ? isReservedFolder(folder) : !isInFolder(folder, library);
  return isElsewhere ? library : folder;
}

/** The folder as its page names it: from its library, whose own folder is ''. */
export function shownFolder(folder: string): string {
  return folder.slice(libraryFolder(libraryOf(folder)).length).replace(/^\//u, '');
}

export function byFolderPath(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true });
}

/** Each folder before those in it, and those in the same one in the order chosen for them, then by name. */
function byListedFolder(saved: readonly SavedFolder[]): (left: string, right: string) => number {
  const savedByPath = new Map(saved.map((folder) => [folder.path, folder]));
  return (left, right) => {
    const [leftParts, rightParts] = [left.split('/'), right.split('/')];
    const shared = leftParts.findIndex((part, index) => part !== rightParts[index]);
    if (shared === -1 || shared >= rightParts.length) {
      return leftParts.length - rightParts.length;
    }
    const [leftFolder, rightFolder] = [leftParts, rightParts].map((parts) => parts.slice(0, shared + 1).join('/'));
    const inChosenOrder = byPosition(savedByPath.get(leftFolder ?? ''), savedByPath.get(rightFolder ?? ''));
    return inChosenOrder === 0 ? byFolderPath(leftFolder ?? '', rightFolder ?? '') : inChosenOrder;
  };
}

export function withFoldersOver(folders: Iterable<string>, container: string): Set<string> {
  const found = new Set<string>();
  for (const folder of folders) {
    for (let path = folder; path !== container && isInFolder(path, container); path = parentFolder(path)) {
      found.add(path);
    }
  }
  return found;
}

/** Every folder that the page of a kind shows files in, with the folders over each. */
export function foldersWithFiles(
  listings: readonly Pick<ProfileListing, 'kind' | 'folder'>[],
  kind: DefinitionKind | undefined,
): ReadonlySet<string> {
  return withFoldersOver(
    listings.filter((listing) => listing.kind === kind).map((listing) => folderOnPage(listing.folder, kind)),
    libraryFolder(kind),
  );
}

/** Those with files, and the saved ones, which may have none. */
export function foldersOfLibrary(
  listings: readonly Pick<ProfileListing, 'kind' | 'folder'>[],
  saved: readonly SavedFolder[],
  kind: DefinitionKind | undefined,
): readonly string[] {
  const withFiles = foldersWithFiles(listings, kind);
  const inAnyCase = new Set([...withFiles].map((folder) => folder.toLowerCase()));
  const savedHere = withFoldersOver(
    saved
      .map(({ path }) => path)
      .filter((path) => (kind === undefined ? !isReservedFolder(path) : libraryOf(path) === kind)),
    libraryFolder(kind),
  );
  // A folder whose files a tool moved to another case of its name is the one with files.
  return [...withFiles, ...[...savedHere].filter((folder) => !inAnyCase.has(folder.toLowerCase()))].toSorted(
    byListedFolder(saved),
  );
}

function firstOfEachPath(folders: readonly SavedFolder[]): readonly SavedFolder[] {
  return folders
    .filter((folder, index) => folders.findIndex((other) => other.path === folder.path) === index)
    .toSorted((left, right) => byFolderPath(left.path, right.path));
}

export function savedFoldersIn(value: unknown): readonly SavedFolder[] {
  return firstOfEachPath(readableItems(savedFolder, value));
}

function savedValue(folders: readonly SavedFolder[]): unknown {
  const kept = folders
    .filter(({ path }) => shownFolder(path) !== '' && (libraryOf(path) !== undefined || !isReservedFolder(path)))
    .map(({ path, order = [], position }) => ({
      path,
      ...(order.length > 0 ? { order } : {}),
      ...(position === undefined ? {} : { position }),
    }));
  return kept.length > 0 ? kept : undefined;
}

/** What was in one folder is in another: the folder was renamed, or deleted, which leaves what it held to the folder over it. */
export interface FolderMove {
  readonly from: string;
  readonly to: string;
}

export function folderAfterMove(folder: string, { from, to }: FolderMove): string {
  return isInFolder(folder, from) ? `${to}${folder.slice(from.length)}`.replace(/^\//u, '') : folder;
}

/** Whether the folder is gone and what it held is in the one over it, rather than renamed. */
export function isDeletion({ from, to }: FolderMove): boolean {
  return to === parentFolder(from);
}

/**
 * What the folders become once `added` are made or emptied, `move` is made,
 * `ordered` has its order, or none again, and those in `positions` have
 * theirs. One in `positions` that isn't there, such as one deleted in another
 * browser, stays gone.
 */
export function withSavedFolders(
  value: unknown,
  {
    added = [],
    move,
    ordered,
    positions,
  }: {
    added?: readonly string[];
    move?: FolderMove | undefined;
    ordered?: SavedFolder | undefined;
    positions?: FolderPositions | undefined;
  },
): unknown {
  if (added.length === 0 && move === undefined && ordered === undefined && positions === undefined) {
    return value;
  }
  const saved = savedFoldersIn(value);
  const [moving, staying] =
    move === undefined
      ? [[], saved]
      : [
          saved.filter(({ path }) => isInFolder(path, move.from)),
          saved.filter(({ path }) => !isInFolder(path, move.from)),
        ];
  // A deleted folder leaves the one over it, which may have nothing else in it, and takes its own order along, with
  // the places of the folders in it, which are now among others.
  const moved =
    move === undefined
      ? []
      : moving.map(({ path, order, position }) => ({
          path: folderAfterMove(path, move),
          order: path === move.from && isDeletion(move) ? undefined : order,
          position: isDeletion(move) && [path, parentFolder(path)].includes(move.from) ? undefined : position,
        }));
  // The first of a path counts, so a folder already there keeps its order when another is merged into it.
  const folders = firstOfEachPath([
    ...(ordered === undefined ? [] : [{ ...saved.find(({ path }) => path === ordered.path), ...ordered }]),
    ...staying,
    ...moved,
    ...added.map((path) => ({ path })),
  ]);
  // A folder may be there only for the ones in it, with nothing saved of its own yet.
  const there = withFoldersOver(
    folders.map(({ path }) => path),
    '',
  );
  const givenAPlace = [...(positions ?? [])].flatMap(([path, position]) =>
    position !== undefined && there.has(path) ? [{ path }] : [],
  );
  return savedValue(
    firstOfEachPath([...folders, ...givenAPlace]).map((folder) =>
      positions?.has(folder.path) === true ? { ...folder, position: positions.get(folder.path) } : folder,
    ),
  );
}

const kindNouns: Readonly<Record<DefinitionKind | 'profile', { readonly noun: string; readonly nouns: string }>> = {
  profile: { noun: 'profile', nouns: 'profiles' },
  'actions-policy': { noun: 'Actions policy', nouns: 'Actions policies' },
  ruleset: { noun: 'ruleset', nouns: 'rulesets' },
  environment: { noun: 'environment', nouns: 'environments' },
  variable: { noun: 'variable', nouns: 'variables' },
};

export function nounsOf(kind: DefinitionKind | undefined): { readonly noun: string; readonly nouns: string } {
  return kindNouns[kind ?? 'profile'];
}

export function nounWithArticle(kind: DefinitionKind | undefined): string {
  const { noun } = nounsOf(kind);
  return `${/^[aeiou]/iu.test(noun) ? 'an' : 'a'} ${noun}`;
}

export function folderChange(
  action: 'Create' | 'Rename' | 'Delete' | 'Reorder',
  folder: string,
  renamedTo?: string,
): ConfigChange {
  const { noun } = nounsOf(libraryOf(folder));
  return {
    action,
    noun: `${noun} folder`,
    nouns: `${noun} folders`,
    name: renamedTo === undefined ? shownFolder(folder) : `${shownFolder(folder)} to ${shownFolder(renamedTo)}`,
  };
}

/** `order` is the folders by the names shown, or empty once they are back by name. */
export function folderOrderChange(nouns: string, order: readonly string[], parent = ''): ConfigChange {
  return {
    action: order.length === 0 ? 'Sort' : 'Reorder',
    noun: nouns,
    nouns,
    ...(parent === '' ? {} : { nounQualifier: `in ${parent}` }),
    name: order.length === 0 ? 'A to Z' : order.join(', '),
    counted: { action: 'Reorder', noun: `list of ${nouns}`, nouns: `lists of ${nouns}` },
  };
}

/** One listing going to another folder, as a move of a repository between folders is named. */
export function moveChange(listing: Pick<ProfileListing, 'kind' | 'name' | 'folder'>, to: string): ConfigChange {
  const [from, into] = [shownFolder(listing.folder), shownFolder(to)];
  const change = { ...nounsOf(listing.kind === 'repository' ? undefined : listing.kind), name: listing.name };
  const leaves = from === '' ? listing.folder : from;
  return into === '' && leaves !== ''
    ? { ...change, action: 'Take', nounQualifier: `out of folder ${leaves}` }
    : { ...change, action: 'Move', nounQualifier: `to folder ${into === '' ? to : into}` };
}

export function savedFolderChanges(before: unknown, after: unknown): ConfigChange[] {
  const [foldersBefore, foldersAfter] = [savedFoldersIn(before), savedFoldersIn(after)];
  const isIn = (folders: readonly SavedFolder[], path: string): boolean =>
    folders.some((folder) => folder.path === path);
  return [
    ...foldersAfter.filter(({ path }) => !isIn(foldersBefore, path)).map(({ path }) => folderChange('Create', path)),
    ...foldersBefore.filter(({ path }) => !isIn(foldersAfter, path)).map(({ path }) => folderChange('Delete', path)),
  ];
}
