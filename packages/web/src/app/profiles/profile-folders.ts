import { type ConfigChange, type DefinitionKind, definitionKind } from '@repotted/core';
import * as z from 'zod/mini';

import { readableItems } from '../preferences/readable-entries.js';
import { libraryFolder } from './definition-types.js';
import type { ProfileListing } from './profiles.js';

/** The folders people made, emptied or put in order, kept beside the profiles since neither Git nor the file listing has an empty folder or an order. */
export const profileFoldersKey = 'profile-folders';

export const savedFolder = z.object({
  path: z.string(),
  order: z.catch(z.optional(z.array(z.string())), undefined),
});

export interface SavedFolder {
  readonly path: string;
  /** The names of the files directly in it, in the order chosen for them; without one they are listed by name. */
  readonly order?: readonly string[] | undefined;
}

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
    byFolderPath,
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
  const kept = firstOfEachPath(folders)
    .filter(({ path }) => shownFolder(path) !== '' && (libraryOf(path) !== undefined || !isReservedFolder(path)))
    .map(({ path, order = [] }) => (order.length > 0 ? { path, order } : { path }));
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

/** What the folders become once `added` are made or emptied, `move` is made, and `ordered` has its order, or none again. */
export function withSavedFolders(
  value: unknown,
  {
    added = [],
    move,
    ordered,
  }: { added?: readonly string[]; move?: FolderMove | undefined; ordered?: SavedFolder | undefined },
): unknown {
  if (added.length === 0 && move === undefined && ordered === undefined) {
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
  // A deleted folder leaves the one over it, which may have nothing else in it, and takes its own order along.
  const moved =
    move === undefined
      ? []
      : moving.map(({ path, order }) => ({
          path: folderAfterMove(path, move),
          order: path === move.from && isDeletion(move) ? undefined : order,
        }));
  // The first of a path counts, so a folder already there keeps its order when another is merged into it.
  return savedValue([
    ...(ordered === undefined ? [] : [ordered]),
    ...staying,
    ...moved,
    ...added.map((path) => ({ path })),
  ]);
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
