import * as z from 'zod/mini';

import { mkdir, readFile, rm, writeFile } from '../../engine/files.js';
import { join } from '../../engine/path.js';
import { messageOf } from '../failure.js';
import { profilePaths, writeFileMakingFolder } from './profile-files.js';

export interface LocalFolder {
  readonly name: string;
  /**
   * The profiles' text by path from the folder, with `/` separators. A sync writes and deletes by what is listed
   * here, so a hidden file or folder, installed packages, and a file of another kind stay out.
   */
  files(): Promise<ReadonlyMap<string, string>>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface LocalFolders {
  readonly supported: boolean;
  /** Undefined when the user picks none. Needs user activation, such as a press of a button. */
  pick(): Promise<LocalFolder | undefined>;
  saved(): Promise<{ readonly folder: LocalFolder; readonly allowed: boolean } | undefined>;
  /** Needs user activation, such as a press of a button. */
  allow(): Promise<boolean>;
  remember(folder: LocalFolder): Promise<void>;
  forget(): Promise<void>;
}

export interface FolderSyncResult {
  readonly pulled: readonly string[];
  readonly pushed: readonly string[];
  readonly conflicts: readonly string[];
  readonly failures: readonly string[];
}

const lastSyncRecordFileName = '.repotted-folder.json';

async function workingFiles(folder: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  // The same files stay out on both sides, or one left out of the folder's would read as deleted there.
  for (const path of await profilePaths(folder, 'node_modules')) {
    files.set(path, await readFile(join(folder, path), 'utf8'));
  }
  return files;
}

const agreedFiles = z.record(z.string(), z.string());

async function agreed(working: string): Promise<Map<string, string>> {
  try {
    return new Map(
      Object.entries(agreedFiles.parse(JSON.parse(await readFile(join(working, lastSyncRecordFileName), 'utf8')))),
    );
  } catch {
    // A working copy with no record, or one that can't be read, starts over as a first sync.
    return new Map();
  }
}

/** The profiles made or changed here since the last sync, or never synced. One deleted here is not among them. */
export async function unsyncedFiles(working: string): Promise<ReadonlyMap<string, string>> {
  const [here, base] = await Promise.all([
    workingFiles(working).catch(() => new Map<string, string>()),
    agreed(working),
  ]);
  return new Map([...here].filter(([path, text]) => base.get(path) !== text));
}

/**
 * A profile that changed on both sides since the last sync is a conflict and
 * stays as it is in both, until `prefer` names the side to keep for the paths
 * in `only`. On a first sync nothing is deleted on either side.
 *
 * A profile made here whose name differs only in case from a file in the
 * folder is a conflict too, and is never written whichever side is
 * preferred: on a computer that takes the two names for one file, writing
 * it would replace the other.
 *
 * A profile that can't be read or written doesn't hold up the rest.
 */
export async function syncLocalFolder(
  working: string,
  folder: LocalFolder,
  options: { readonly prefer?: 'local' | 'remote'; readonly only?: readonly string[] } = {},
): Promise<FolderSyncResult> {
  await mkdir(working, { recursive: true });
  const [here, listed, base] = await Promise.all([workingFiles(working), folder.files(), agreed(working)]);
  const there = new Map(listed);
  const pulled: string[] = [];
  const pushed: string[] = [];
  const conflicts: string[] = [];
  const failures: string[] = [];
  const next = new Map(base);
  const settle = (path: string, text: string | undefined): void => {
    if (text === undefined) {
      next.delete(path);
    } else {
      next.set(path, text);
    }
  };
  const clashes = (path: string): boolean =>
    [...there.keys()].some((other) => other !== path && other.toLowerCase() === path.toLowerCase());
  try {
    const paths = [...new Set([...here.keys(), ...there.keys(), ...base.keys()])].sort();
    // Deletes go first, so a name freed by one is free for another that differs from it only in case.
    for (const path of paths.toSorted((a, b) => Number(here.has(a)) - Number(here.has(b)))) {
      const mine = here.get(path);
      const theirs = there.get(path);
      const was = base.get(path);
      if (mine === theirs) {
        settle(path, mine);
        continue;
      }
      const preferred = options.only?.includes(path) === true ? options.prefer : undefined;
      try {
        if (preferred === 'remote' || (preferred === undefined && mine === was)) {
          if (theirs === undefined) {
            await rm(join(working, path), { force: true });
          } else {
            await writeFileMakingFolder(join(working, path), theirs);
          }
          settle(path, theirs);
          pulled.push(path);
        } else if (mine !== undefined && theirs === undefined && clashes(path)) {
          conflicts.push(path);
        } else if (preferred === 'local' || theirs === was) {
          if (mine === undefined) {
            await folder.remove(path);
            there.delete(path);
          } else {
            await folder.write(path, mine);
          }
          settle(path, mine);
          pushed.push(path);
        } else {
          conflicts.push(path);
        }
      } catch (error) {
        failures.push(`${path}: ${messageOf(error)}`);
      }
    }
  } finally {
    // What was settled before a failure stays settled, so the next sync doesn't take it for a change.
    await writeFile(join(working, lastSyncRecordFileName), JSON.stringify(Object.fromEntries(next)));
  }
  return { pulled: pulled.sort(), pushed: pushed.sort(), conflicts, failures };
}

export async function replaceWorkingCopy(from: string, to: string): Promise<void> {
  const files = await workingFiles(from);
  const agreedOn = await readFile(join(from, lastSyncRecordFileName));
  // The record goes first and comes back last. What the browser keeps of a
  // copy cut short then reads as profiles never synced, which a sync brings
  // back, never as profiles deleted here, which it would delete in the folder.
  await rm(join(to, lastSyncRecordFileName), { force: true });
  await rm(to, { recursive: true, force: true });
  for (const [path, text] of files) {
    await writeFileMakingFolder(join(to, path), text);
  }
  await mkdir(to, { recursive: true });
  await writeFile(join(to, lastSyncRecordFileName), agreedOn);
  await rm(from, { recursive: true, force: true });
}
