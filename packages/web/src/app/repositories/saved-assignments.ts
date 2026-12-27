import type { AuthoritativeSection } from '@repotted/core';
import * as z from 'zod/mini';

import { readableEntries } from '../preferences/readable-entries.js';

/** The sections the web app offers to own. It edits no autolinks, so it leaves those to the CLI. */
export const ownableSections = [
  'actions_policies',
  'rulesets',
  'environments',
  'variables',
  'labels',
] as const satisfies readonly AuthoritativeSection[];
export type OwnableSection = (typeof ownableSections)[number];

/**
 * By repository, in lower case, the profiles it uses in the order they apply,
 * each by its path in the profiles folder, and the version of each last applied.
 */
export const repositoryProfilesKey = 'repository-profiles';

export interface AppliedVersion {
  readonly profile: string;
  readonly version: string;
}

export interface Assignment {
  readonly profiles: readonly string[];
  readonly authoritative?: readonly OwnableSection[] | undefined;
  readonly appliedAuthoritative?: readonly OwnableSection[] | undefined;
  /** In the order they were applied. Undefined until one of them is. */
  readonly applied?: readonly AppliedVersion[] | undefined;
}

/** A saved section the app doesn't offer is dropped, so it can't make the repository's assignment unreadable. */
const ownedSections = z.pipe(
  z.array(z.string()),
  z.transform((sections) => ownableSections.filter((section) => sections.includes(section))),
);

export const savedAssignment = z.object({
  profiles: z.array(z.string()),
  authoritative: z.optional(ownedSections),
  appliedAuthoritative: z.optional(ownedSections),
  applied: z.optional(z.array(z.object({ profile: z.string(), version: z.string() }))),
});

export function assignmentsIn(value: unknown): Readonly<Record<string, Assignment>> {
  return readableEntries(savedAssignment, value);
}

export function isSameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}
