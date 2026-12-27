import { dirname } from '../../engine/path.js';
import { libraryFolder } from '../profiles/definition-types.js';
import { libraryOf, nounsOf } from '../profiles/profile-folders.js';

export type IsVariable = (path: string) => boolean;

/** What a repository or folder is given is saved as one list, in the order it applies, and shown as two. */
export interface AssignedParts {
  readonly profiles: readonly string[];
  readonly variables: readonly string[];
}

/** By its place alone, for a path whose file can't be asked, as one that is gone. */
export function isVariablePath(path: string): boolean {
  return libraryOf(dirname(path)) === 'variable';
}

/** From its library, as the Variables page names it, without its extension. */
export function shownVariablePath(path: string): string {
  return path.slice(libraryFolder('variable').length + 1).replace(/\.ya?ml$/iu, '');
}

export function partsOf(assigned: readonly string[], isVariable: IsVariable): AssignedParts {
  return {
    profiles: assigned.filter((path) => !isVariable(path)),
    variables: assigned.filter(isVariable),
  };
}

/**
 * The one list to save for the two. Variables go after the profiles, except
 * that one the saved list has before a profile stays before it, since which of
 * them wins depends on that.
 */
export function joinedParts(saved: readonly string[], { profiles, variables }: AssignedParts): readonly string[] {
  const profilesStillThere = saved.filter((path) => profiles.includes(path));
  const profilesBefore = (variable: string): number => {
    const before = profilesStillThere.filter((path) => saved.indexOf(path) < saved.indexOf(variable)).length;
    return saved.includes(variable) && before < profilesStillThere.length ? before : profiles.length;
  };
  return [...profiles, undefined].flatMap((profile, place) => [
    ...variables.filter((variable) => profilesBefore(variable) === place),
    ...(profile === undefined ? [] : [profile]),
  ]);
}

export function withAssigned(
  saved: readonly string[],
  added: readonly string[],
  isVariable: IsVariable,
): readonly string[] {
  return joinedParts(saved, partsOf([...new Set([...saved, ...added])], isVariable));
}

/** Of `adding`, those whose variable isn't in the list yet, by the name it has on GitHub, since the later of two would win. */
export function variablesNotIn(
  assigned: readonly string[],
  adding: readonly string[],
  variableNameOf: (path: string) => string,
  isVariable: IsVariable,
): readonly string[] {
  const names = new Set(partsOf(assigned, isVariable).variables.map(variableNameOf));
  return adding.filter((path) => {
    const name = variableNameOf(path);
    const isNew = !names.has(name);
    names.add(name);
    return isNew;
  });
}

export interface AssignedNouns {
  /** Of one of them, whichever it is. */
  readonly noun: string;
  readonly nouns: string;
}

/** How a sentence names what is assigned: as profiles unless variables are among them. */
export function nounsOfAssigned({ profiles, variables }: AssignedParts): AssignedNouns {
  const [profile, variable] = [nounsOf(undefined), nounsOf('variable')];
  if (variables.length === 0) {
    return profile;
  }
  return profiles.length === 0
    ? variable
    : { noun: `${profile.noun} or ${variable.noun}`, nouns: `${profile.nouns} and ${variable.nouns}` };
}
