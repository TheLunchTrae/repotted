import type { WrittenListSection } from '../profiles/schema.js';
import { type Change, entryChange } from './change.js';
import { bodyChanges, matches } from './match.js';
import type { PreviousNames } from './one-time.js';

/**
 * Entries pair with the repository's by name. Creates and updates come before
 * deletes, so a profile that replaces one ruleset with another never leaves the
 * branch unprotected in between.
 */
export function planEntriesById<
  Entry extends { readonly name: string; readonly absent?: undefined },
  Stored extends object,
>({
  section,
  base,
  desired,
  live,
  previousNames = new Map(),
  write,
}: {
  readonly section: WrittenListSection;
  readonly base: string;
  readonly desired: readonly (Entry | { readonly name: string; readonly absent: true })[];
  readonly live: ReadonlyMap<string, { readonly id: number; readonly stored: Stored }>;
  readonly previousNames?: PreviousNames;
  readonly write: (entry: Entry, current: Stored | undefined) => Stored;
}): Change[] {
  const creates: Change[] = [];
  const updates: Change[] = [];
  const deletes: Change[] = [];
  for (const entry of desired) {
    const current = live.get(previousNames.get(entry.name) ?? entry.name);
    if (entry.absent === true) {
      if (current !== undefined) {
        const request = { method: 'DELETE', path: `${base}/${current.id}` } as const;
        deletes.push(entryChange(section, 'delete', entry.name, [], request));
      }
    } else if (current === undefined) {
      const body = write(entry, undefined);
      const request = { method: 'POST', path: base, body } as const;
      creates.push(entryChange(section, 'create', entry.name, bodyChanges(body, undefined), request));
    } else if (!matches(entry, current.stored)) {
      const body = write(entry, current.stored);
      const request = { method: 'PUT', path: `${base}/${current.id}`, body } as const;
      updates.push(entryChange(section, 'update', entry.name, bodyChanges(body, current.stored), request));
    }
  }
  return [...creates, ...updates, ...deletes];
}
