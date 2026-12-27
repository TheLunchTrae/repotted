import { type AuthoritativeSection, type Plan, repositoryOfOwnSettingsPath, type StagedApply } from '@repotted/core';

import { basename } from '../../engine/path.js';
import type { LinkedReviewNote } from '../apply/comparison.js';
import type { SaveOptions } from '../preferences/shared-preferences.js';
import { isBuiltIn } from '../profiles/built-in-profile.js';
import { isVariablePath, nounsOfAssigned, partsOf } from './assigned-variables.js';
import { type FillerRecords, noFillerRecords } from './filler-secrets.js';
import { type ComparedVersions, profileName, profileVersion, shownProfileName } from './repository-profiles.js';
import { type AppliedVersion, isSameList } from './saved-assignments.js';

type AssignableProfiles = { readonly kind: 'own' } | { readonly kind: 'add'; readonly profileName: string };

type AssignmentSource = { readonly kind: 'none' } | AssignableProfiles;

/** A full apply may record the assigned versions or offer to add a single profile. */
export type AssignmentOffer = { readonly kind: 'none' } | (AssignableProfiles & { readonly recordsVersions: boolean });

export interface RecordOptions extends SaveOptions {
  /** A repository whose `savedStateOf` is no longer that when it is saved is left as it is. */
  readonly onlyOverSavedState?: string | undefined;
}

export interface ProfileAssignments {
  profilesOf(repository: string): readonly string[];
  /** The files of the repository's own settings, which are the last of its profiles. */
  ownSettingsOf(repository: string): readonly string[];
  /** Undefined when they can be applied, or there are none. */
  ownSettingsProblemOf(repository: string): string | undefined;
  authoritativeOf(repository: string): readonly AuthoritativeSection[];
  /** Whether a profile a repository uses isn't in the profiles folder, as when it was deleted. */
  isMissing(profilePath: string): boolean;
  /** Whether it is a shared variable, which can be in the same list as profiles. */
  isVariable(profilePath: string): boolean;
  fileOf(profilePath: string): string;
  /** Undefined for a profile kept outside the profiles folder. */
  pathOf(file: string): string | undefined;
  /** What is saved of the repository's profiles and of what was applied to it, as text that changes when any of it does. */
  savedStateOf(repository: string): string;
  recordApplied(
    repository: string,
    applied: readonly AppliedVersion[],
    authoritative: readonly AuthoritativeSection[],
    options?: RecordOptions,
  ): Promise<boolean>;
  recordAdded(
    repository: string,
    profilePath: string,
    version: string | undefined,
    ownSettings?: readonly AppliedVersion[],
    options?: RecordOptions,
  ): Promise<boolean>;
  /** Leaves a repository as it is when what was last applied to it isn't what its versions were compared with. */
  recordNothingToApply(
    comparedByRepository: ReadonlyMap<string, ComparedVersions>,
    options?: Pick<SaveOptions, 'commitAfter'>,
  ): Promise<boolean>;
  /** Which of the repositories' secrets Repotted set to the filler value. */
  readonly fillers: FillerRecords;
}

export const noAssignments: ProfileAssignments = {
  profilesOf: () => [],
  ownSettingsOf: () => [],
  ownSettingsProblemOf: () => undefined,
  authoritativeOf: () => [],
  isMissing: () => false,
  isVariable: isVariablePath,
  fileOf: (path) => path,
  pathOf: () => undefined,
  savedStateOf: () => '',
  recordApplied: () => Promise.resolve(true),
  recordAdded: () => Promise.resolve(true),
  recordNothingToApply: () => Promise.resolve(true),
  fillers: noFillerRecords,
};

export function ownSettingsFilesOf(assignments: ProfileAssignments, repository: string): readonly string[] {
  return assignments.ownSettingsOf(repository).map((path) => assignments.fileOf(path));
}

export function shownNamesOf(assignments: ProfileAssignments, files: readonly string[]): readonly string[] {
  return files.map((file) => shownProfileName(assignments.pathOf(file) ?? basename(file)));
}

/** A repository's own settings apply over whatever profiles are applied to it. */
export function withOwnSettings(
  assignments: ProfileAssignments,
  repository: string,
  files: readonly string[],
): readonly string[] {
  return [...files, ...ownSettingsFilesOf(assignments, repository).filter((own) => !files.includes(own))];
}

/** Own settings that a sync brought in or took away since the apply started, which `files` were made without. */
export function ownSettingsDifferFrom(
  assignments: ProfileAssignments,
  repository: string,
  files: readonly string[],
): boolean {
  const started = files.filter((file) => repositoryOfOwnSettingsPath(assignments.pathOf(file) ?? '') !== undefined);
  return !isSameList(started, ownSettingsFilesOf(assignments, repository));
}

/** A profile applied without them could undo what they set. */
export function refuseUnreadableOwnSettings(assignments: ProfileAssignments, repository: string): void {
  const problem = assignments.ownSettingsProblemOf(repository);
  if (problem !== undefined) {
    throw new Error(`The own settings of ${repository} can't be read: ${problem}`);
  }
}

/**
 * The files of every profile the repository uses, in the order they apply,
 * when `files` are only some of them, so an apply of those can leave out what
 * the others override. None when they are all of them, or when one isn't the
 * repository's: a profile applied to a repository that doesn't use it applies
 * as a whole, since it goes after the others if it is added to them. Repotted's
 * own defaults are the exception: they go under every profile the repository has.
 */
export function assignedProfilesAround(
  assignments: ProfileAssignments,
  repository: string,
  files: readonly string[],
): readonly string[] {
  const assigned = assignments
    .profilesOf(repository)
    .filter((path) => !assignments.isMissing(path))
    .map((path) => assignments.fileOf(path));
  const defaults = files.filter(isBuiltIn);
  const all = [...defaults, ...assigned];
  return files.length > 0 && files.length < all.length && files.every((file) => all.includes(file)) ? all : [];
}

/** Nobody can say what a profile that isn't here would override, so an apply of another one says that it didn't. */
export function missingProfileNotes(
  assignments: ProfileAssignments,
  repository: string,
  files: readonly string[],
): LinkedReviewNote[] {
  const assigned = assignments.profilesOf(repository);
  // Repotted's defaults go under every profile the repository has, so any of them could override those.
  const places = files.map((file) =>
    isBuiltIn(file) ? undefined : assigned.findIndex((path) => assignments.fileOf(path) === file),
  );
  return places.length > 0 && !places.includes(-1)
    ? assigned
        .slice(Math.min(...places.map((place) => (place === undefined ? 0 : place + 1))))
        .filter((path) => assignments.isMissing(path))
        .map((path) => ({
          text: `${profileName(path)} isn't in your ${nounsOfAssigned(partsOf([path], isVariablePath)).nouns}, so this apply can't leave out what it would override.`,
          about: undefined,
        }))
    : [];
}

/** `withoutLast` is left out when it is the last of the profiles, which only the repository's own settings follow. */
export function assignmentKey(assignments: ProfileAssignments, repository: string, withoutLast?: string): string {
  const ownSettings = assignments.ownSettingsOf(repository);
  const all = assignments.profilesOf(repository);
  const last = all.findLastIndex((profilePath) => !ownSettings.includes(profilePath));
  const profiles = withoutLast !== undefined && all[last] === withoutLast ? all.toSpliced(last, 1) : all;
  return JSON.stringify([profiles, [...assignments.authoritativeOf(repository)].toSorted()]);
}

/** Whether a profile's secrets are set changes nothing that its apply writes. */
function isAboutSecrets({ section, field }: Plan['warnings'][number]): boolean {
  return section === 'secrets' || (section === 'environments' && field === 'secrets');
}

function profilesApplyFully(staged: StagedApply, plan: Plan): boolean {
  const { drafts: _drafts, ...settled } = staged.sources;
  return (
    staged.exclude.length === 0 &&
    !Object.values(settled).some((setBy) => Object.values(setBy).includes(staged.file)) &&
    !plan.warnings.some((warning) => warning.cause === 'refused' && !isAboutSecrets(warning))
  );
}

export function assignmentSource(
  assignments: ProfileAssignments,
  repository: string,
  files: readonly string[],
  emptyIsAssigned: boolean,
): AssignmentSource {
  const paths = files.filter((file) => !isBuiltIn(file)).map((file) => assignments.pathOf(file));
  const inFolder = paths.filter((path) => path !== undefined);
  if ((inFolder.length === 0 && !emptyIsAssigned) || inFolder.length !== paths.length) {
    return { kind: 'none' };
  }
  const own = assignments.profilesOf(repository);
  const ownSettings = assignments.ownSettingsOf(repository);
  const [only, ...others] = inFolder.filter((path) => !ownSettings.includes(path));
  return isSameList(inFolder, own)
    ? { kind: 'own' }
    : others.length === 0 && only !== undefined && !own.includes(only)
      ? { kind: 'add', profileName: profileName(only) }
      : { kind: 'none' };
}

export function canRecordAssignment(
  assignments: ProfileAssignments,
  repository: string,
  staged: StagedApply,
  plan: Plan,
): boolean {
  // A refused read compared nothing there; granting access can change the plan.
  return (
    profilesApplyFully(staged, plan) &&
    isSameList([...staged.authoritative].toSorted(), [...assignments.authoritativeOf(repository)].toSorted())
  );
}

/** The baseline can record only versions that still match the inputs read before planning. */
export async function reviewedProfileVersions(
  assignments: ProfileAssignments,
  files: readonly string[],
  before: readonly (string | undefined)[],
  repository?: string,
): Promise<readonly AppliedVersion[]> {
  const versions = await Promise.all(
    files.map(async (file) => ({ profile: assignments.pathOf(file) ?? file, version: await profileVersion(file) })),
  );
  if (before.length !== versions.length || versions.some((source, index) => source.version !== before[index])) {
    throw new Error(
      `${repository === undefined ? 'The' : `${repository}'s`} profiles or variables changed during review. Review again before applying.`,
    );
  }
  return versions.filter((_version, index) => !isBuiltIn(files[index] ?? ''));
}
