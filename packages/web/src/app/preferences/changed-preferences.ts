import { isDeepEqual } from '@repotted/core';

import { assignmentsIn, repositoryProfilesKey } from '../repositories/saved-assignments.js';
import { foldersIn, preferenceLabels, repositoryFoldersKey } from './preference-changes.js';

type Values = Readonly<Record<string, unknown>>;

const assignedProfiles = 'assigned profiles';

/** One key can hold several things that the user sets apart, such as a folder's repositories and its profiles. */
function partsByName(key: string, value: unknown): Values {
  if (key === repositoryFoldersKey) {
    const folders = foldersIn(value);
    return {
      folders: folders.map(({ name, repositories, ordered, position }) => ({ name, repositories, ordered, position })),
      [assignedProfiles]: folders.flatMap(({ name, profiles = [], applyProfilesOnMove = false }) =>
        profiles.length > 0 || applyProfilesOnMove ? [{ name, profiles, applyProfilesOnMove }] : [],
      ),
    };
  }
  if (key === repositoryProfilesKey) {
    const assignments = Object.entries(assignmentsIn(value));
    return {
      [assignedProfiles]: assignments.flatMap(([repository, { profiles }]) =>
        profiles.length > 0 ? [{ repository, profiles }] : [],
      ),
      'full section ownership': assignments.flatMap(([repository, { authoritative = [] }]) =>
        authoritative.length > 0 ? [{ repository, authoritative }] : [],
      ),
      'the record of applied profiles': assignments.flatMap(([repository, { applied, appliedAuthoritative }]) =>
        applied === undefined && appliedAuthoritative === undefined
          ? []
          : [{ repository, applied, appliedAuthoritative }],
      ),
    };
  }
  return {};
}

/** Names what differs between two versions of the shared preferences, in the words the app uses. */
export function changedPreferenceNames(before: Values, after: Values): readonly string[] {
  const changedKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .toSorted()
    .filter((key) => !isDeepEqual(before[key], after[key]));
  const names = changedKeys.flatMap((key) => {
    const partsBefore = partsByName(key, before[key]);
    const partsAfter = partsByName(key, after[key]);
    const changedParts = Object.keys(partsAfter).filter((name) => !isDeepEqual(partsBefore[name], partsAfter[name]));
    return changedParts.length > 0 ? changedParts : [preferenceLabels.get(key) ?? 'other preferences'];
  });
  return [...new Set(names)];
}
