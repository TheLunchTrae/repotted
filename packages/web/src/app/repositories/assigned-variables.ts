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
 * that one stays after those it is saved after and before those it is saved
 * before, since which of them wins depends on that. When the profiles changed
 * places, so it can't be both, it goes the last way that keeps the most.
 */
export function joinedParts(saved: readonly string[], { profiles, variables }: AssignedParts): readonly string[] {
  const savedProfiles = profiles.filter((path) => saved.includes(path));
  const placeOf = (variable: string): number => {
    if (!saved.includes(variable)) {
      return profiles.length;
    }
    const changedWinnersByPlace = [...profiles, undefined].map((_, place) => {
      const isBeforeNow = (profile: string): boolean => profiles.indexOf(profile) < place;
      const wasBefore = (profile: string): boolean => saved.indexOf(profile) < saved.indexOf(variable);
      return savedProfiles.filter((profile) => isBeforeNow(profile) !== wasBefore(profile)).length;
    });
    return changedWinnersByPlace.lastIndexOf(Math.min(...changedWinnersByPlace));
  };
  return [...profiles, undefined].flatMap((profile, place) => [
    ...variables.filter((variable) => placeOf(variable) === place),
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

type OutcomeThere =
  | 'already-there'
  /** Another variable has its name. */
  | 'name-taken-there'
  /** What is there deletes the variable of its name. */
  | 'removed-there';

/** Whether a variable picked for a place is added, and why not: of two with one name on GitHub, the later would win. */
export type AddingOutcome = 'added' | OutcomeThere | 'name-also-picked';

export function outcomesOfAdding<Variable>(
  picked: readonly Variable[],
  nameOf: (variable: Variable) => string,
  outcomeThere: (variable: Variable, name: string) => OutcomeThere | undefined,
): ReadonlyMap<Variable, AddingOutcome> {
  const namesAdded = new Set<string>();
  return new Map(
    [...new Set(picked)].map((variable) => {
      const name = nameOf(variable);
      const outcome = outcomeThere(variable, name) ?? (namesAdded.has(name) ? 'name-also-picked' : 'added');
      if (outcome === 'added') {
        namesAdded.add(name);
      }
      return [variable, outcome];
    }),
  );
}

export function outcomesOfAssigning(
  assigned: readonly string[],
  picked: readonly string[],
  variableNameOf: (path: string) => string,
  isVariable: IsVariable,
): ReadonlyMap<string, AddingOutcome> {
  const { variables } = partsOf(assigned, isVariable);
  const names = new Set(variables.map(variableNameOf));
  return outcomesOfAdding(picked, variableNameOf, (path, name) =>
    variables.includes(path) ? 'already-there' : names.has(name) ? 'name-taken-there' : undefined,
  );
}

export function thoseAdded<Variable>(outcomes: ReadonlyMap<Variable, AddingOutcome>): readonly Variable[] {
  return [...outcomes].flatMap(([variable, outcome]) => (outcome === 'added' ? [variable] : []));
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
