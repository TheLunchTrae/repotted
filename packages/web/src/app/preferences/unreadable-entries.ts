import { isDeepEqual, isRecord } from '@repotted/core';
import * as z from 'zod/mini';

import { profileFoldersKey, savedFolder } from '../profiles/profile-folders.js';
import { fillerSecretsKey, savedFillerSecrets } from '../repositories/filler-secrets.js';
import { repositoryProfilesKey, savedAssignment } from '../repositories/saved-assignments.js';
import {
  hiddenOwnersKey,
  hiddenRepositoriesKey,
  repositoryFoldersKey,
  savedRepositoryFolder,
  shownArchivedRepositoriesKey,
} from './preference-changes.js';

type Values = Readonly<Record<string, unknown>>;

const listItems: ReadonlyMap<string, z.ZodMiniType> = new Map<string, z.ZodMiniType>([
  [hiddenOwnersKey, z.string()],
  [hiddenRepositoriesKey, z.string()],
  [shownArchivedRepositoriesKey, z.string()],
  [repositoryFoldersKey, savedRepositoryFolder],
  [profileFoldersKey, savedFolder],
]);

const recordEntries: ReadonlyMap<string, z.ZodMiniType> = new Map<string, z.ZodMiniType>([
  [repositoryProfilesKey, savedAssignment],
  [fillerSecretsKey, savedFillerSecrets],
]);

function unreadableItems(key: string, value: unknown): readonly unknown[] {
  const schema = listItems.get(key);
  return schema !== undefined && Array.isArray(value)
    ? value.filter((item: unknown) => !schema.safeParse(item).success)
    : [];
}

function unreadableEntries(key: string, value: unknown): readonly (readonly [string, unknown])[] {
  const schema = recordEntries.get(key);
  return schema !== undefined && isRecord(value)
    ? Object.entries(value).filter(([, entry]) => !schema.safeParse(entry).success)
    : [];
}

/** A change is made to what the app can read, so what it can't is put back as it was, unless the change takes its name. */
export function withUnreadableEntriesKept(key: string, before: unknown, after: unknown): unknown {
  const items = Array.isArray(after) ? (after as readonly unknown[]) : [];
  const missingItems = unreadableItems(key, before).filter((item) => !items.some((kept) => isDeepEqual(kept, item)));
  if (missingItems.length > 0) {
    return [...items, ...missingItems];
  }
  const entries = unreadableEntries(key, before);
  return entries.length > 0 ? { ...Object.fromEntries(entries), ...(isRecord(after) ? after : {}) } : after;
}

export function withEveryUnreadableEntryKept(before: Values, after: Values): Values {
  return Object.fromEntries(
    Object.keys({ ...before, ...after }).map((key) => [key, withUnreadableEntriesKept(key, before[key], after[key])]),
  );
}

function whatIsReplaced(key: string, before: unknown, after: unknown): string | undefined {
  const isOfAnotherKind =
    (listItems.has(key) && !Array.isArray(before)) || (recordEntries.has(key) && !isRecord(before));
  if (isOfAnotherKind) {
    return isDeepEqual(before, after) ? undefined : `"${key}"`;
  }
  const replaced = unreadableEntries(key, before).find(
    ([name, entry]) => !(isRecord(after) && isDeepEqual(after[name], entry)),
  );
  return replaced === undefined ? undefined : `"${replaced[0]}" in "${key}"`;
}

/** For what `withUnreadableEntriesKept` has no place to keep: an entry whose name a change takes, or a whole preference. */
export function assertNothingUnreadableIsReplaced(file: string, before: Values, after: Values): void {
  for (const [key, value] of Object.entries(before)) {
    const replaced = value === null ? undefined : whatIsReplaced(key, value, after[key]);
    if (replaced !== undefined) {
      throw new Error(
        `Repotted can't read ${replaced} in ${file}, and saving would replace it. Correct or remove it there, then try again.`,
      );
    }
  }
}
