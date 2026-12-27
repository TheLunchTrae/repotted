import {
  editProfile,
  environmentMovedBetweenFolders,
  environmentsAsWritten,
  isRecord,
  parseProfile,
  previewProfileChanges,
  stringifyProfile,
  type ProfileEdit,
  type ProfileReferences,
} from '@repotted/core';

import { rm } from '../../engine/files.js';
import { dirname, join, relative } from '../../engine/path.js';
import { definitionTypes, libraryFolder } from './definition-types.js';
import { writeFileMakingFolder } from './profile-files.js';
import { definitionsNamed } from './profile-import.js';

export type ReusableSection = keyof ProfileReferences;

export interface ReusableDefinition {
  readonly section: ReusableSection;
  readonly name: string;
  readonly targetName: string;
}

/** Called in the profiles' write turn; failed profile writes remove every definition made in that turn. */
export async function saveReusableDefinitions(
  folder: string,
  file: string,
  edits: readonly ProfileEdit[],
  definitions: readonly ReusableDefinition[],
): ReturnType<typeof editProfile> {
  const after = await previewProfileChanges(file, edits);
  const references = { ...after.references };
  const files: { file: string; text: string }[] = [];
  const writes: ProfileEdit[] = edits.filter((edit) =>
    'list' in edit
      ? !definitions.some((definition) => definition.section === edit.list && definition.targetName === edit.name)
      : edit.path[0] !== 'references',
  );
  for (const definition of definitions) {
    const library = definitionTypes.find((item) => item.section === definition.section);
    if (library === undefined) {
      throw new Error(`Cannot save a reusable definition for ${definition.section}.`);
    }
    const destination = join(folder, libraryFolder(library.kind));
    const name = definition.name.trim();
    const path = join(destination, `${name}.yaml`);
    if ((await definitionsNamed(destination, name)).some((existing) => dirname(existing) === destination)) {
      throw new Error(`${name} is already in ${relative(folder, destination)}.`);
    }
    const entries: readonly unknown[] =
      definition.section === 'environments' ? environmentsAsWritten(after) : (after.profile[definition.section] ?? []);
    const value = entries.filter(isRecord).find((entry) => entry['name'] === definition.targetName);
    if (value === undefined || Object.keys(value).length === 0) {
      throw new Error(`Choose settings for the reusable ${library.label.toLowerCase()} before saving.`);
    }
    const text = stringifyProfile({
      kind: library.kind,
      // A variable is the same on every account, so any profile can use it.
      ...(after.profile.owner_type === undefined || definition.section === 'variables'
        ? {}
        : { owner_type: after.profile.owner_type }),
      [definition.section]: [environmentMovedBetweenFolders(value, dirname(file), destination)],
    });
    await parseProfile(text, destination);
    files.push({ file: path, text });
    const reference = relative(dirname(file), path);
    references[definition.section] = [...(references[definition.section] ?? []), reference];
  }
  writes.push({ path: ['references'], value: references });
  const created: string[] = [];
  try {
    for (const item of files) {
      await writeFileMakingFolder(item.file, item.text, { flag: 'wx' });
      created.push(item.file);
    }
    return await editProfile(file, writes);
  } catch (error) {
    for (const path of created.reverse()) {
      await rm(path);
    }
    throw error;
  }
}
