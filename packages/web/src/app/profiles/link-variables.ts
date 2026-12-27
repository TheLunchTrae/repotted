import {
  editProfile,
  environmentsAsWritten,
  isRecord,
  resolveProfile,
  variableKey,
  variableReferencesOf,
} from '@repotted/core';

import { dirname, relative } from '../../engine/path.js';
import { withVariableReferences } from '../profile-editor/variables.js';
import type { ProfileListing } from './profiles.js';

/** Links shared variables to a reusable environment, called in the profiles' write turn. Answers those it linked. */
export async function linkVariables(
  environmentFile: string,
  variables: readonly ProfileListing[],
): Promise<readonly ProfileListing[]> {
  const resolved = await resolveProfile(environmentFile);
  const [environment] = resolved.profile.environments ?? [];
  const [written] = environmentsAsWritten(resolved);
  if (environment === undefined || environment.absent === true || !isRecord(written)) {
    throw new Error('It has no settings that apply yet, so it can’t hold variables. Open it to finish it first.');
  }
  const names = new Set((environment.variables ?? []).map(({ name }) => variableKey(name)));
  const linked = variables.filter((listing) => {
    const name = variableKey(listing.variable?.name ?? listing.name);
    const isNew = !names.has(name);
    names.add(name);
    return isNew;
  });
  if (linked.length > 0) {
    const references = linked.map(({ file }) => relative(dirname(environmentFile), file));
    const entry = withVariableReferences(written, [...variableReferencesOf(written), ...references]);
    await editProfile(environmentFile, [{ list: 'environments', name: environment.name, entry }]);
  }
  return linked;
}
