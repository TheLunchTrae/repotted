import { z } from 'zod';

import { ProfileError } from '../profiles/profile-error.js';
import { environmentKey, listSectionEntries, type Profile, secretName } from '../profiles/schema.js';
import type { SecretPlace } from './sections/secrets.js';

const renamedSection = z.enum(['actions_policies', 'rulesets', 'variables']);

const rename = z.strictObject({
  section: renamedSection,
  /** For a variable of an environment. */
  environment: z.string().min(1).exactOptional(),
  from: z.string().min(1),
  to: z.string().min(1),
});

/**
 * What one apply can do to what a repository has and a profile can't say. A
 * profile goes by names, so it can't rename what has one, and it never holds
 * that a secret is to be deleted.
 *
 * A label has its old names in its own entry, as `renamed_from`.
 */
export const oneTimeChanges = z.strictObject({
  /** Each `to` is an entry that the apply sets. */
  renames: z.array(rename).exactOptional(),
  deleted_secrets: z
    .array(z.strictObject({ name: secretName, environment: z.string().min(1).exactOptional() }))
    .exactOptional(),
});

export type OneTimeChanges = z.infer<typeof oneTimeChanges>;
type Rename = z.infer<typeof rename>;

/** By the key of the new name. */
export type PreviousNames = ReadonlyMap<string, string>;

function keyOf({ section }: Rename, name: string): string {
  return listSectionEntries[section].key(name);
}

function described(item: Rename, name: string): string {
  return `${listSectionEntries[item.section].noun} "${name}"${item.environment === undefined ? '' : ` of environment "${item.environment}"`}`;
}

function entriesBeside(desired: Profile, { section, environment }: Rename) {
  if (environment === undefined) {
    return desired[section] ?? [];
  }
  const holder = desired.environments?.find(({ name }) => environmentKey(name) === environmentKey(environment));
  return holder === undefined || holder.absent === true ? [] : (holder.variables ?? []);
}

/** A name that is both taken and given up would leave it to the order of the writes what ends up with it. */
export function checkRenames(desired: Profile, { renames = [] }: OneTimeChanges): void {
  const ends = new Set<string>();
  for (const item of renames) {
    if (item.environment !== undefined && item.section !== 'variables') {
      throw new ProfileError(`An environment has no ${listSectionEntries[item.section].noun} to rename`);
    }
    const entries = entriesBeside(desired, item);
    const [from, to] = [keyOf(item, item.from), keyOf(item, item.to)];
    if (!entries.some((entry) => entry.absent !== true && keyOf(item, entry.name) === to)) {
      throw new ProfileError(`Cannot rename to ${described(item, item.to)}, which the apply does not set`);
    }
    for (const name of [from, to]) {
      const end = JSON.stringify([item.section, environmentKey(item.environment ?? ''), name]);
      if (ends.has(end) || (name === from && entries.some((entry) => keyOf(item, entry.name) === from))) {
        throw new ProfileError(
          `Cannot rename ${described(item, item.from)} to "${item.to}" in an apply that also changes what has either name`,
        );
      }
      ends.add(end);
    }
  }
}

/**
 * Of what is still to be renamed: a rename that an apply wrote before it
 * stopped is done, and what has the new name by now is what was renamed.
 */
export function previousNamesIn(
  { renames = [] }: OneTimeChanges,
  section: Rename['section'],
  liveNames: readonly string[],
  environment?: string,
): PreviousNames {
  const previous = new Map<string, string>();
  for (const item of renames) {
    const isInPlace =
      environment === undefined
        ? item.environment === undefined
        : item.environment !== undefined && environmentKey(item.environment) === environmentKey(environment);
    if (item.section !== section || !isInPlace) {
      continue;
    }
    const has = (name: string): boolean => liveNames.some((live) => keyOf(item, live) === keyOf(item, name));
    if (liveNames.filter((live) => keyOf(item, live) === keyOf(item, item.from)).length > 1) {
      throw new Error(`Cannot rename ${described(item, item.from)}, since the repository has more than one`);
    }
    if (has(item.from) && has(item.to)) {
      throw new Error(`Cannot rename ${described(item, item.from)} to "${item.to}", since the repository has both`);
    }
    if (!has(item.from) && !has(item.to)) {
      throw new Error(`Cannot rename ${described(item, item.from)}, since the repository no longer has it`);
    }
    if (has(item.from)) {
      previous.set(keyOf(item, item.to), item.from);
    }
  }
  return previous;
}

export function oldNames({ renames = [] }: OneTimeChanges, section: Rename['section']): readonly string[] {
  return renames.filter((item) => item.section === section && item.environment === undefined).map((item) => item.from);
}

export function secretsDeletedFrom(
  { deleted_secrets: deleted = [] }: OneTimeChanges,
  environment: string | undefined,
): readonly SecretPlace[] {
  return deleted.filter((place) =>
    environment === undefined
      ? place.environment === undefined
      : place.environment !== undefined && environmentKey(place.environment) === environmentKey(environment),
  );
}
