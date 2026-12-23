import type { ConfigChange, DefinitionKind } from '@repotted/core';
import * as z from 'zod/mini';

import { definitionTypes, libraryFolder } from './definition-types.js';
import type { ProfileListing } from './profiles.js';

/** The folders people made or emptied, kept beside the profiles since neither Git nor the file listing has an empty folder. */
export const profileFoldersKey = 'profile-folders';

const savedFolders = z.array(z.object({ path: z.string() }));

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
  return definitionTypes.find(({ kind }) => isInFolder(folder, libraryFolder(kind)))?.kind;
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

function withFoldersOver(folders: Iterable<string>, container: string): Set<string> {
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
  saved: readonly string[],
  kind: DefinitionKind | undefined,
): readonly string[] {
  const withFiles = foldersWithFiles(listings, kind);
  const inAnyCase = new Set([...withFiles].map((folder) => folder.toLowerCase()));
  const savedHere = withFoldersOver(
    saved.filter((folder) => (kind === undefined ? !isReservedFolder(folder) : libraryOf(folder) === kind)),
    libraryFolder(kind),
  );
  // A folder whose files a tool moved to another case of its name is the one with files.
  return [...withFiles, ...[...savedHere].filter((folder) => !inAnyCase.has(folder.toLowerCase()))].toSorted(
    byFolderPath,
  );
}

export function savedFoldersIn(value: unknown): readonly string[] {
  const parsed = savedFolders.safeParse(value);
  return parsed.success ? [...new Set(parsed.data.map((folder) => folder.path))].toSorted(byFolderPath) : [];
}

function savedValue(folders: readonly string[]): unknown {
  const kept = [...new Set(folders)]
    .filter((folder) => shownFolder(folder) !== '' && (libraryOf(folder) !== undefined || !isReservedFolder(folder)))
    .toSorted(byFolderPath);
  return kept.length > 0 ? kept.map((path) => ({ path })) : undefined;
}

/** What was in one folder is in another: the folder was renamed, or deleted, which leaves what it held to the folder over it. */
export interface FolderMove {
  readonly from: string;
  readonly to: string;
}

export function folderAfterMove(folder: string, { from, to }: FolderMove): string {
  return isInFolder(folder, from) ? `${to}${folder.slice(from.length)}`.replace(/^\//u, '') : folder;
}

export function withSavedFolders(value: unknown, added: readonly string[], move?: FolderMove): unknown {
  const saved = savedFoldersIn(value);
  const moved = move === undefined ? saved : saved.map((folder) => folderAfterMove(folder, move));
  return added.length === 0 && move === undefined ? value : savedValue([...moved, ...added]);
}

const kindNouns: Readonly<Record<DefinitionKind | 'profile', { readonly noun: string; readonly nouns: string }>> = {
  profile: { noun: 'profile', nouns: 'profiles' },
  'actions-policy': { noun: 'Actions policy', nouns: 'Actions policies' },
  ruleset: { noun: 'ruleset', nouns: 'rulesets' },
  environment: { noun: 'environment', nouns: 'environments' },
};

export function nounsOf(kind: DefinitionKind | undefined): { readonly noun: string; readonly nouns: string } {
  return kindNouns[kind ?? 'profile'];
}

export function folderChange(action: 'Create' | 'Rename' | 'Delete', folder: string, renamedTo?: string): ConfigChange {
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
  return [
    ...foldersAfter.filter((folder) => !foldersBefore.includes(folder)).map((folder) => folderChange('Create', folder)),
    ...foldersBefore.filter((folder) => !foldersAfter.includes(folder)).map((folder) => folderChange('Delete', folder)),
  ];
}
