import { type ConfigChange, profileDisplayName } from '@repotted/core';

import {
  type AssignedNouns,
  type IsVariable,
  isVariablePath,
  nounsOfAssigned,
  partsOf,
  shownVariablePath,
} from '../repositories/assigned-variables.js';
import { type AppliedVersion, type Assignment, assignmentsIn, isSameList } from '../repositories/saved-assignments.js';

export interface ProfileTarget {
  readonly kind: 'repository' | 'folder';
  readonly name: string;
}

type ProfileVerb = 'Assign' | 'Apply' | 'Remove';

/** A change to a repository's or folder's profiles as a whole. */
export type ProfileSettingChange =
  | 'reorder'
  | 'ownership'
  | 'apply-again'
  | 'apply-on-move-turned-on'
  | 'apply-on-move-turned-off';

interface SettingChange {
  readonly setting: ProfileSettingChange;
  /** What it is about, which says whether it is named as of profiles or variables. */
  readonly assigned: readonly string[];
}

interface TargetChanges {
  readonly target: ProfileTarget;
  readonly profilesByVerb: Map<ProfileVerb, string[]>;
  readonly settings: SettingChange[];
}

/** By target, in the order first changed. */
export type ProfileChanges = Map<string, TargetChanges>;

const verbOrder: readonly ProfileVerb[] = ['Assign', 'Apply', 'Remove'];
const prepositionOf: Readonly<Record<ProfileVerb, string>> = {
  Assign: 'to',
  Apply: 'to',
  Remove: 'from',
};
const targetNouns = {
  repository: { noun: 'repository', nouns: 'repositories' },
  folder: { noun: 'folder', nouns: 'folders' },
} as const;

/** `clause` stands alone before the target, as in `Reorder profiles for repository: a`; `part` joins others for one target. */
const settingWording: Readonly<
  Record<ProfileSettingChange, (nouns: string) => { readonly clause: string; readonly part: string }>
> = {
  reorder: (nouns) => ({ clause: `Reorder ${nouns} for`, part: 'reorder' }),
  ownership: () => ({ clause: 'Change full section ownership for', part: 'change full section ownership' }),
  'apply-again': (nouns) => ({ clause: `Apply ${nouns} to`, part: `apply ${nouns}` }),
  'apply-on-move-turned-on': (nouns) => ({
    clause: `Apply ${nouns} on move into`,
    part: `apply ${nouns} on move`,
  }),
  'apply-on-move-turned-off': (nouns) => ({
    clause: `Stop applying ${nouns} on move into`,
    part: `stop applying ${nouns} on move`,
  }),
};

function changesFor(changes: ProfileChanges, target: ProfileTarget): TargetChanges {
  const key = `${target.kind}\n${target.name}`;
  const existing = changes.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const made: TargetChanges = { target, profilesByVerb: new Map(), settings: [] };
  changes.set(key, made);
  return made;
}

function addProfile(changes: ProfileChanges, target: ProfileTarget, verb: ProfileVerb, profile: string): void {
  const { profilesByVerb } = changesFor(changes, target);
  profilesByVerb.set(verb, [...(profilesByVerb.get(verb) ?? []), profile]);
}

export function addProfileSettingChange(
  changes: ProfileChanges,
  target: ProfileTarget,
  setting: ProfileSettingChange,
  assigned: readonly string[] = [],
): void {
  changesFor(changes, target).settings.push({ setting, assigned });
}

function commonOrder(list: readonly string[], other: readonly string[]): string[] {
  return list.filter((item) => other.includes(item));
}

function isSameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item) => right.includes(item));
}

/**
 * The profiles assigned to and taken off a target, and its reorder. Profiles
 * in `appliedNow` are named as applied rather than assigned.
 */
export function addProfileListChanges(
  changes: ProfileChanges,
  target: ProfileTarget,
  before: readonly string[],
  after: readonly string[],
  appliedNow: readonly string[] = [],
): void {
  for (const profile of after) {
    if (!before.includes(profile) && !appliedNow.includes(profile)) {
      addProfile(changes, target, 'Assign', profile);
    }
  }
  for (const profile of appliedNow) {
    addProfile(changes, target, 'Apply', profile);
  }
  for (const profile of before) {
    if (!after.includes(profile)) {
      addProfile(changes, target, 'Remove', profile);
    }
  }
  const orderBefore = commonOrder(before, after);
  const moved = commonOrder(after, before).filter((profile, place) => profile !== orderBefore[place]);
  if (moved.length > 0) {
    addProfileSettingChange(changes, target, 'reorder', moved);
  }
}

function displayNameOf(assigned: string): string {
  return isVariablePath(assigned) ? shownVariablePath(assigned) : profileDisplayName(assigned);
}

/** Short, since a commit's subject is. */
function nounsFor(assigned: readonly string[], isVariable: IsVariable): AssignedNouns {
  const parts = partsOf(assigned, isVariable);
  return parts.profiles.length > 0 && parts.variables.length > 0
    ? { noun: 'assignment', nouns: 'assignments' }
    : nounsOfAssigned(parts);
}

function wordingOf(
  { setting, assigned }: SettingChange,
  isVariable: IsVariable,
): ReturnType<(typeof settingWording)[ProfileSettingChange]> {
  return settingWording[setting](nounsOfAssigned(partsOf(assigned, isVariable)).nouns);
}

function verbsOf(targetChanges: TargetChanges): ProfileVerb[] {
  return verbOrder.filter((verb) => (targetChanges.profilesByVerb.get(verb)?.length ?? 0) > 0);
}

/** Every change to one target, as in `Assign profiles to repository a: base, web`. */
function namedByTarget(targetChanges: TargetChanges, isVariable: IsVariable): ConfigChange[] {
  const { target, profilesByVerb, settings } = targetChanges;
  const { noun } = targetNouns[target.kind];
  const verbs = verbsOf(targetChanges);
  const [onlyVerb] = verbs;
  if (verbs.length === 1 && onlyVerb !== undefined && settings.length === 0) {
    return (profilesByVerb.get(onlyVerb) ?? []).map((profile) => ({
      action: onlyVerb,
      ...nounsFor([profile], isVariable),
      nounQualifier: `${prepositionOf[onlyVerb]} ${noun} ${target.name}`,
      name: displayNameOf(profile),
    }));
  }
  const changed = nounsFor(
    [...[...profilesByVerb.values()].flat(), ...settings.flatMap(({ assigned }) => assigned)],
    isVariable,
  );
  return [
    ...verbs.flatMap((verb) =>
      (profilesByVerb.get(verb) ?? []).map((profile) => `${verb.toLowerCase()} ${displayNameOf(profile)}`),
    ),
    ...settings.map((change) => wordingOf(change, isVariable).part),
  ].map((part) => ({
    action: 'Update',
    noun: changed.nouns,
    nouns: changed.nouns,
    nounQualifier: `for ${noun} ${target.name}`,
    name: part,
    counted: { action: 'Make', noun: `${changed.noun} change`, nouns: `${changed.noun} changes` },
  }));
}

/**
 * The profiles that share a change and the targets they share it with in one
 * clause, as in `Apply profiles base, web to repositories: a, b`.
 */
function namedByProfile(changes: ProfileChanges, isVariable: IsVariable): ConfigChange[] {
  const targetsByProfile = new Map<string, { verb: ProfileVerb; profile: string; targets: ProfileTarget[] }>();
  for (const { target, profilesByVerb } of changes.values()) {
    for (const verb of verbOrder) {
      for (const profile of profilesByVerb.get(verb) ?? []) {
        const key = `${verb}\n${target.kind}\n${profile}`;
        const entry = targetsByProfile.get(key) ?? { verb, profile, targets: [] };
        entry.targets.push(target);
        targetsByProfile.set(key, entry);
      }
    }
  }
  const profilesBySharedTargets = new Map<
    string,
    { verb: ProfileVerb; kind: ProfileTarget['kind']; profiles: string[]; targets: ProfileTarget[] }
  >();
  for (const { verb, profile, targets } of targetsByProfile.values()) {
    const [first] = targets;
    if (first === undefined) {
      continue;
    }
    const key = `${verb}\n${nounsFor([profile], isVariable).noun}\n${first.kind}\n${targets.map((target) => target.name).join('\n')}`;
    const entry = profilesBySharedTargets.get(key) ?? { verb, kind: first.kind, profiles: [], targets };
    entry.profiles.push(profile);
    profilesBySharedTargets.set(key, entry);
  }
  const layerChanges = [...profilesBySharedTargets.values()]
    .toSorted((left, right) => verbOrder.indexOf(left.verb) - verbOrder.indexOf(right.verb))
    .flatMap(({ verb, kind, profiles, targets }) => {
      const { noun, nouns } = nounsFor(profiles, isVariable);
      const names = profiles.map(displayNameOf).join(', ');
      const action = `${verb} ${profiles.length === 1 ? noun : nouns} ${names} ${prepositionOf[verb]}`;
      return targets.map((target): ConfigChange => ({ action, ...targetNouns[kind], name: target.name }));
    });
  const settingChanges = [...changes.values()].flatMap(({ target, settings }) =>
    settings.map((change): ConfigChange => ({
      action: wordingOf(change, isVariable).clause,
      ...targetNouns[target.kind],
      name: target.name,
    })),
  );
  return [...layerChanges, ...settingChanges];
}

/** Named by profile, except for several changes to one repository or folder, whose subject then names it. */
export function profileConfigChanges(changes: ProfileChanges, isVariable: IsVariable): ConfigChange[] {
  const byTarget =
    changes.size === 1 ? [...changes.values()].flatMap((target) => namedByTarget(target, isVariable)) : [];
  return byTarget.length > 1 ? byTarget : namedByProfile(changes, isVariable);
}

/** Each profile whose version this save records for the first time, or anew. */
function profilesAppliedNow(
  before: readonly AppliedVersion[] | undefined,
  after: readonly AppliedVersion[] | undefined,
): string[] {
  return (after ?? [])
    .filter(
      (item) => !(before ?? []).some((earlier) => earlier.profile === item.profile && earlier.version === item.version),
    )
    .map((item) => item.profile);
}

/** An apply records which profiles it applied and the sections it fully owned, even when no version is new. */
function isNewApplyRecord(before: Assignment | undefined, after: Assignment | undefined): boolean {
  if (after?.applied === undefined) {
    return false;
  }
  if (before?.applied === undefined) {
    return true;
  }
  return (
    !isSameList(
      before.applied.map((item) => item.profile),
      after.applied.map((item) => item.profile),
    ) || !isSameSet(before.appliedAuthoritative ?? [], after.appliedAuthoritative ?? [])
  );
}

/**
 * What saving `repository-profiles` changes. An apply records the version of
 * each profile it applied, so only a profile whose version is new is named as
 * applied. An apply that records no new version is named by repository, unless
 * the same save assigns or takes off a profile, as an apply that left part of
 * a profile out does.
 */
export function assignmentChanges(beforeValue: unknown, afterValue: unknown, isVariable: IsVariable): ConfigChange[] {
  const before = assignmentsIn(beforeValue);
  const after = assignmentsIn(afterValue);
  const changes: ProfileChanges = new Map();
  const repositories = [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted();
  for (const repository of repositories) {
    const target: ProfileTarget = { kind: 'repository', name: repository };
    const assignmentBefore = before[repository];
    const assignmentAfter = after[repository];
    const appliedNow = profilesAppliedNow(assignmentBefore?.applied, assignmentAfter?.applied);
    const profilesBefore = assignmentBefore?.profiles ?? [];
    const profilesAfter = assignmentAfter?.profiles ?? [];
    addProfileListChanges(changes, target, profilesBefore, profilesAfter, appliedNow);
    if (!isSameSet(assignmentBefore?.authoritative ?? [], assignmentAfter?.authoritative ?? [])) {
      addProfileSettingChange(changes, target, 'ownership');
    }
    const listChanged = !isSameSet(profilesBefore, profilesAfter);
    if (appliedNow.length === 0 && !listChanged && isNewApplyRecord(assignmentBefore, assignmentAfter)) {
      const applied = (assignmentAfter?.applied ?? []).map(({ profile }) => profile);
      addProfileSettingChange(changes, target, 'apply-again', applied);
    }
  }
  return profileConfigChanges(changes, isVariable);
}
