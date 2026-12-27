import type { DefinitionKind } from '@repotted/core';

import { basename } from '../../engine/path.js';
import { definitionTypes } from './definition-types.js';
import {
  folderAfterMove,
  type FolderMove,
  type FolderPositions,
  foldersWithFiles,
  type SavedFolder,
  savedFoldersIn,
  withFoldersOver,
  withSavedFolders,
} from './profile-folders.js';
import type { ProfileListing } from './profiles.js';

/**
 * Which folder every file is in, and the folders kept without one: as the
 * profiles folder has them, or as they are once changes on their way are made.
 * There, a listing's `folder` is ahead of its `file`, which stays where it can be read.
 */
export interface Places {
  readonly listings: readonly ProfileListing[];
  readonly savedFolders: readonly SavedFolder[];
}

export interface ChangeToPlaces {
  /** By file, the folder each goes to. */
  readonly folderOfFile: ReadonlyMap<string, string>;
  readonly folder?: FolderMove;
  readonly newFolder?: string;
  readonly ordered?: SavedFolder;
  readonly positions?: FolderPositions;
  /** Kept from now on though no file may be in them, for what is saved of them. */
  readonly foldersToSave?: readonly string[];
}

/** From the profiles folder. */
export function pathInPlaces({ folder, file }: Pick<ProfileListing, 'folder' | 'file'>): string {
  return folder === '' ? basename(file) : `${folder}/${basename(file)}`;
}

export function everyFolderIn({ listings, savedFolders }: Places): ReadonlySet<string> {
  return withFoldersOver([...listings.map(({ folder }) => folder), ...savedFolders.map(({ path }) => path)], '');
}

type Placed = Pick<ProfileListing, 'kind' | 'folder'>;

const libraryKinds: readonly (DefinitionKind | undefined)[] = [undefined, ...definitionTypes.map(({ kind }) => kind)];

/** The folders that lose their last file, by their path once `move` is made. */
export function foldersEmptied(
  before: readonly Placed[],
  after: readonly Placed[],
  move?: FolderMove,
): readonly string[] {
  return libraryKinds.flatMap((kind) => {
    const stillWithFiles = foldersWithFiles(after, kind);
    return [...foldersWithFiles(before, kind)]
      .map((folder) => (move === undefined ? folder : folderAfterMove(folder, move)))
      .filter((folder) => folder !== '' && !stillWithFiles.has(folder));
  });
}

/** The order that files are listed in: those directly in a folder, by name, before those in its subfolders. */
function byListedPlace(left: ProfileListing, right: ProfileListing): number {
  const [leftParts, rightParts] = [pathInPlaces(left).split('/'), pathInPlaces(right).split('/')];
  const depth = leftParts.findIndex((part, index) => part !== rightParts[index]);
  const [leftPart = '', rightPart = ''] = [leftParts[depth], rightParts[depth]];
  const isFile = (parts: readonly string[]): boolean => depth === parts.length - 1;
  if (depth !== -1 && isFile(leftParts) !== isFile(rightParts)) {
    return isFile(leftParts) ? -1 : 1;
  }
  return leftPart < rightPart ? -1 : leftPart > rightPart ? 1 : 0;
}

export function placesAfter(
  { listings, savedFolders }: Places,
  { folderOfFile, folder, newFolder, ordered, positions, foldersToSave = [] }: ChangeToPlaces,
): Places {
  const placed = listings.map((listing) => {
    const goesTo = folderOfFile.get(listing.file);
    return goesTo === undefined ? listing : { ...listing, folder: goesTo };
  });
  const added = [
    ...(newFolder === undefined ? [] : [newFolder]),
    ...foldersEmptied(listings, placed, folder),
    ...foldersToSave,
  ];
  return {
    listings: folderOfFile.size === 0 ? placed : placed.toSorted(byListedPlace),
    savedFolders: savedFoldersIn(withSavedFolders(savedFolders, { added, move: folder, ordered, positions })),
  };
}

export function placesWithout({ listings, savedFolders }: Places, files: ReadonlySet<string>): Places {
  const staying = listings.filter(({ file }) => !files.has(file));
  const added = foldersEmptied(listings, staying);
  return { listings: staying, savedFolders: savedFoldersIn(withSavedFolders(savedFolders, { added })) };
}
