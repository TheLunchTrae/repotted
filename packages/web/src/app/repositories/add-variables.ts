import { withoutProfileFolders } from '../apply/apply.js';
import { counted } from '../counted.js';
import { messageOf } from '../failure.js';
import type { Confirmation } from '../notifications.js';
import { repositoryFoldersKey } from '../preferences/preference-changes.js';
import { linkVariables } from '../profiles/link-variables.js';
import type { ProfileListing, Profiles } from '../profiles/profiles.js';
import { variablesNotIn } from './assigned-variables.js';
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

function namesOf(variables: readonly ProfileListing[]): string {
  return new Intl.ListFormat('en').format(variables.map((listing) => listing.variable?.name ?? listing.name));
}

function addedTo(place: string, variables: readonly ProfileListing[], added: readonly ProfileListing[]): Confirmation {
  const alreadyThere = variables.filter((listing) => !added.includes(listing));
  if (added.length === 0) {
    return { message: `${place} already has ${namesOf(variables)}.` };
  }
  const had = alreadyThere.length === 0 ? '' : `It already had ${namesOf(alreadyThere)}. `;
  return {
    message: `Added ${added.length === 1 ? namesOf(added) : `${added.length} variables`} to ${place}.`,
    detail: `${had}${untilReviewed}`,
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
      let linked: readonly ProfileListing[] = [];
      await profiles.write(async () => {
        linked = await linkVariables(file, variables);
      }, file);
      return { done: addedTo(name, variables, linked) };
    } catch (error) {
      return { problem: `${name} wasn't changed. ${withoutProfileFolders(messageOf(error))}` };
    }
  }
  const paths = variables.map((listing) => profiles.pathOf(listing));
  const newIn = (assigned: readonly string[]): readonly string[] =>
    variablesNotIn(assigned, paths, assignments.variableNameOf, assignments.isVariable);
  const adding =
    place.kind === 'folder'
      ? newIn(repositories.folder(place.name)?.profiles ?? [])
      : assignments.variablesToAdd(place.name, paths);
  const done = addedTo(
    place.kind === 'folder' ? place.name : repositories.shortNameOf(place.name),
    variables,
    variables.filter((_, index) => adding.includes(paths[index] ?? '')),
  );
  if (adding.length === 0) {
    return { done };
  }
  const saved = await (place.kind === 'folder'
    ? repositories.preferences.wasKept(repositoryFoldersKey, repositories.addToFolder(place.name, newIn))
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
  const lacking = names.filter((name) => kept.assignments.variablesToAdd(name, [path]).length > 0);
  if (lacking.length === 0) {
    return { done: { message: `Every selected repository already has ${namesOf([variable])}.` } };
  }
  const saving = kept.assignments.addVariables(lacking, [path]);
  if (!(await kept.repositories.preferences.wasKept(repositoryProfilesKey, saving))) {
    return notSaved(kept);
  }
  const had = names.length - lacking.length;
  return {
    done: {
      message: `Added ${namesOf([variable])} to ${counted(lacking.length, 'repository', 'repositories')}.`,
      detail: `${had === 0 ? '' : `${had} already had it. `}${untilReviewed}`,
    },
  };
}
