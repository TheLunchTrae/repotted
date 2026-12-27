import {
  editProfile,
  environmentsAsWritten,
  isRecord,
  resolveProfile,
  variableOrSecretKey,
  variableReferencesOf,
} from '@repotted/core';

import { dirname, join, relative } from '../../engine/path.js';
import { withVariableReferences } from '../profile-editor/variables.js';
import { type AddingOutcome, outcomesOfAdding, thoseAdded } from '../repositories/assigned-variables.js';
import type { ProfileListing } from './profiles.js';

/** Links shared variables to a reusable environment, called in the profiles' write turn. Answers which it linked, and why not the others. */
export async function linkVariables(
  environmentFile: string,
  variables: readonly ProfileListing[],
): Promise<ReadonlyMap<ProfileListing, AddingOutcome>> {
  const resolved = await resolveProfile(environmentFile);
  const [environment] = resolved.profile.environments ?? [];
  const [written] = environmentsAsWritten(resolved);
  if (environment === undefined || environment.absent === true || !isRecord(written)) {
    throw new Error('It has no settings that apply yet, so it can’t hold variables. Open it to finish it first.');
  }
  const folder = dirname(environmentFile);
  const filesLinked = new Set(variableReferencesOf(written).map((reference) => join(folder, reference)));
  const variablesThere = new Map(
    (environment.variables ?? []).map((entry) => [variableOrSecretKey(entry.name), entry]),
  );
  const outcomes = outcomesOfAdding(
    variables,
    (listing) => variableOrSecretKey(listing.variable?.name ?? listing.name),
    ({ file }, name) => {
      const there = variablesThere.get(name);
      if (there === undefined) {
        return undefined;
      }
      return there.absent === true ? 'removed-there' : filesLinked.has(file) ? 'already-there' : 'name-taken-there';
    },
  );
  const linked = thoseAdded(outcomes);
  if (linked.length > 0) {
    const references = linked.map(({ file }) => relative(folder, file));
    const entry = withVariableReferences(written, [...variableReferencesOf(written), ...references]);
    await editProfile(environmentFile, [{ list: 'environments', name: environment.name, entry }]);
  }
  return outcomes;
}
