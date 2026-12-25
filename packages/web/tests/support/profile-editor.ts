import { stagedStore } from '../../src/app/apply/apply.js';
import type { EntryList, EntryRow, SaveMode } from '../../src/app/profile-editor/entry-edits.js';
import { type EditorStore, ProfileEditor, type SettingRow } from '../../src/app/profile-editor/profile-editor.js';
import { type SettingField, settingSections } from '../../src/app/profile-editor/setting-fields.js';
import { writeFiles } from './profile-files.js';

/** A file that names `apply_to` opens as an apply's one-off edits over the profiles it names. */
export async function opened(
  files: Readonly<Record<string, string>>,
  name = 'web.yaml',
  store: EditorStore | undefined = files[name]?.startsWith('apply_to:') === true ? stagedStore : undefined,
): Promise<ProfileEditor> {
  await writeFiles(files, '/profiles');
  const editor = new ProfileEditor(`/profiles/${name}`, undefined, store);
  await editor.load();
  return editor;
}

export function field(path: string): SettingField {
  const found = settingSections
    .flatMap((section) => section.groups.flatMap((group) => group.fields))
    .find((item) => item.path.join('.') === path);
  if (found === undefined) {
    throw new Error(`The editor has no setting ${path}.`);
  }
  return found;
}

export function row(editor: ProfileEditor | undefined, path: string): SettingRow | undefined {
  return editor?.sections.value
    .flatMap((section) => section.groups.flatMap((group) => group.rows))
    .find((item) => item.field.path.join('.') === path);
}

export function entry(editor: ProfileEditor, list: EntryList, name: string): EntryRow {
  const found = editor.entries.value[list].find((item) => item.entry?.['name'] === name || item.savedName === name);
  if (found === undefined) {
    throw new Error(`The editor has no ${list} entry ${name}.`);
  }
  return found;
}

/** Runs a save straight away, as the profiles' queue does when nothing is ahead of it. */
export const write = (work: () => Promise<void>): Promise<void> => work();

/** Starts a save that waits its turn. The answer gives it its turn and ends with the save. */
export function heldSave(editor: ProfileEditor, mode?: SaveMode): () => Promise<void> {
  const turn = Promise.withResolvers<undefined>();
  const saving = editor.save(async (work) => {
    await turn.promise;
    await work();
  }, mode);
  return () => {
    turn.resolve(undefined);
    return saving;
  };
}
