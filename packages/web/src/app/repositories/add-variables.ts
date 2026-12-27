import { variableOrSecretKey } from '@repotted/core';

import { withoutProfileFolders } from '../apply/apply.js';
import { counted } from '../counted.js';
import { messageOf } from '../failure.js';
import type { Confirmation } from '../notifications.js';
import { repositoryFoldersKey } from '../preferences/preference-changes.js';
import { linkVariables } from '../profiles/link-variables.js';
import type { ProfileListing, Profiles } from '../profiles/profiles.js';
import { type AddingOutcome, outcomesOfAssigning, thoseAdded } from './assigned-variables.js';
import type { Repositories } from './repositories.js';
import type { RepositoryProfiles } from './repository-profiles.js';
import { repositoryProfilesKey } from './saved-assignments.js';

export type VariablesPlace =
  | { readonly kind: 'folder'; readonly name: string }
  | { readonly kind: 'repository'; readonly name: string }
  | { readonly kind: 'environment'; readonly environment: ProfileListing };

interface Kept {
  readonly repositories: Repositories;
  readonly assignments: RepositoryProfiles;
  readonly profiles: Profiles;
}

/** What to say once they are added, or why they weren't. */
export type AddedVariables = { readonly done: Confirmation } | { readonly problem: string };

/** A variable that is gone or can't be read would stop every apply of what it is added to. */
export function addableVariables(profiles: Profiles): readonly ProfileListing[] {
  return profiles.definitions.value.filter(
    (listing) =>
      listing.kind === 'variable' &&
      listing.problem === null &&
      profiles.backgroundChanges.changeTo(listing.file)?.filesAre !== 'Deleting',
  );
}

const untilReviewed = 'Nothing changes on GitHub until you review an apply.';

function nameOf(variable: ProfileListing): string {
  return variable.variable?.name ?? variable.name;
}

function inProse(names: readonly string[]): string {
  return new Intl.ListFormat('en').format(names);
}

/** By their names on GitHub, but by its file one that shares its name with another picked or there. */
function namesOf(
  variables: readonly ProfileListing[],
  outcomes: ReadonlyMap<ProfileListing, AddingOutcome>,
  profiles: Profiles,
): string {
  const picked = [...outcomes.keys()].map((variable) => variableOrSecretKey(nameOf(variable)));
  return inProse(
    variables.map((variable) =>
      outcomes.get(variable) === 'name-taken-there' ||
      picked.filter((name) => name === variableOrSecretKey(nameOf(variable))).length > 1
        ? profiles.shownPathOf(variable)
        : nameOf(variable),
    ),
  );
}

function addedTo(
  place: string,
  outcomes: ReadonlyMap<ProfileListing, AddingOutcome>,
  profiles: Profiles,
): Confirmation {
  const having = (wanted: AddingOutcome): readonly ProfileListing[] =>
    [...outcomes].flatMap(([variable, outcome]) => (outcome === wanted ? [variable] : []));
  const names = (variables: readonly ProfileListing[]): string => namesOf(variables, outcomes, profiles);
  const alreadyThere = having('already-there');
  if (alreadyThere.length === outcomes.size) {
    return { message: `${place} already has ${names(alreadyThere)}.` };
  }
  const whyNotAdded = (outcome: AddingOutcome, whyOne: (name: string) => string, whySeveral: string): string[] => {
    const [variable, ...others] = having(outcome);
    return variable === undefined
      ? []
      : others.length === 0
        ? [`${names([variable])} wasn't added, since ${whyOne(nameOf(variable))}.`]
        : [`${names([variable, ...others])} weren't added, since ${whySeveral}.`];
  };
  const added = thoseAdded(outcomes);
  return {
    message:
      added.length === 0
        ? `Nothing was added to ${place}.`
        : `Added ${added.length === 1 ? names(added) : `${added.length} variables`} to ${place}.`,
    detail: [
      ...(alreadyThere.length === 0 ? [] : [`It already had ${names(alreadyThere)}.`]),
      ...whyNotAdded(
        'name-taken-there',
        (name) => `a different ${name} is already there`,
        'different variables with those names are already there',
      ),
      ...whyNotAdded(
        'name-also-picked',
        () => 'another one you picked has the same name',
        'others you picked have the same names',
      ),
      ...whyNotAdded('removed-there', () => `${place} removes it`, `${place} removes them`),
      ...(added.length === 0 ? [] : [untilReviewed]),
    ].join(' '),
  };
}

function notSaved({ repositories }: Kept): AddedVariables {
  return { problem: repositories.preferences.error.value ?? "Couldn't save the change. Try again." };
}

/** Adds in one save those that the place doesn't have yet, by their names on GitHub, and applies nothing. */
export async function addVariables(
  place: VariablesPlace,
  variables: readonly ProfileListing[],
  kept: Kept,
): Promise<AddedVariables> {
  const { repositories, assignments, profiles } = kept;
  if (place.kind === 'environment') {
    const { file, name } = place.environment;
    if (profiles.unsaved.value.has(file)) {
      return { problem: `${name} has changes that aren't saved. Save or reset them first.` };
    }
    try {
      let outcomes: ReadonlyMap<ProfileListing, AddingOutcome> = new Map();
      await profiles.write(async () => {
        outcomes = await linkVariables(file, variables);
      }, file);
      return { done: addedTo(name, outcomes, profiles) };
    } catch (error) {
      return { problem: `${name} wasn't changed. ${withoutProfileFolders(messageOf(error))}` };
    }
  }
  const variableByPath = new Map(variables.map((variable) => [profiles.pathOf(variable), variable]));
  const paths = [...variableByPath.keys()];
  const outcomesIn = (assigned: readonly string[]): ReadonlyMap<string, AddingOutcome> =>
    outcomesOfAssigning(assigned, paths, assignments.variableNameOf, assignments.isVariable);
  const outcomes =
    place.kind === 'folder'
      ? outcomesIn(repositories.folder(place.name)?.profiles ?? [])
      : assignments.outcomesOfAddingVariables(place.name, paths);
  const done = addedTo(
    place.kind === 'folder' ? place.name : repositories.shortNameOf(place.name),
    new Map([...variableByPath].map(([path, variable]) => [variable, outcomes.get(path) ?? 'added'])),
    profiles,
  );
  if (thoseAdded(outcomes).length === 0) {
    return { done };
  }
  const saved = await (place.kind === 'folder'
    ? repositories.preferences.wasKept(
        repositoryFoldersKey,
        repositories.addToFolder(place.name, (assigned) => thoseAdded(outcomesIn(assigned))),
      )
    : repositories.preferences.wasKept(repositoryProfilesKey, assignments.addVariables([place.name], paths)));
  return saved ? { done } : notSaved(kept);
}

/** Adds one variable to each repository that doesn't have it yet, in one save, and applies nothing. */
export async function addVariableToEach(
  names: readonly string[],
  variable: ProfileListing,
  kept: Kept,
): Promise<AddedVariables> {
  const path = kept.profiles.pathOf(variable);
  const repositoriesByOutcome = Map.groupBy(names, (name) =>
    kept.assignments.outcomesOfAddingVariables(name, [path]).get(path),
  );
  const lacking = repositoriesByOutcome.get('added') ?? [];
  const alreadyHadIt = repositoriesByOutcome.get('already-there')?.length ?? 0;
  const haveAnother = repositoriesByOutcome.get('name-taken-there')?.length ?? 0;
  const name = haveAnother === 0 ? nameOf(variable) : kept.profiles.shownPathOf(variable);
  if (alreadyHadIt === names.length) {
    return { done: { message: `Every selected repository already has ${name}.` } };
  }
  const detail = [
    ...(alreadyHadIt === 0 ? [] : [`${alreadyHadIt} already had it.`]),
    ...(haveAnother === 0
      ? []
      : [`${haveAnother} already ${haveAnother === 1 ? 'has' : 'have'} a different ${nameOf(variable)}.`]),
    ...(lacking.length === 0 ? [] : [untilReviewed]),
  ].join(' ');
  if (lacking.length === 0) {
    return { done: { message: `${name} wasn't added to any repository.`, detail } };
  }
  const saving = kept.assignments.addVariables(lacking, [path]);
  if (!(await kept.repositories.preferences.wasKept(repositoryProfilesKey, saving))) {
    return notSaved(kept);
  }
  return {
    done: { message: `Added ${name} to ${counted(lacking.length, 'repository', 'repositories')}.`, detail },
  };
}
