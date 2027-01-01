import type { JSX } from 'preact';
import { useRef } from 'preact/hooks';

import { sectionTitles } from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';
import { canBePutBack, entryLists, type EntryRow } from '../../app/profile-editor/entry-edits.js';
import type { EditorPlace, ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { isSameEnvironment, isSameSecretName, secretNamesIn } from '../../app/profile-editor/secret-names.js';
import { deletedVariables, existingVariableOf, variablesOf } from '../../app/profile-editor/variables.js';
import { run } from '../layout/run.js';
import { entrySummary } from './entries.js';
import { EntryRowState } from './entry-list.js';

/** As "1 variable changed, 2 deleted", with the noun said once. */
function amountsInWords(one: string, amounts: readonly (readonly [number, string])[]): readonly string[] {
  return amounts
    .filter(([amount]) => amount > 0)
    .map(([amount, done], index) => `${index === 0 ? counted(amount, one) : String(amount)} ${done}`);
}

function contentChanges(row: EntryRow, editor: ProfileEditor): readonly string[] {
  const before = variablesOf(row.saved);
  const now = variablesOf(row.entry);
  const existing = now.map((variable) => [variable, existingVariableOf(variable, before)] as const);
  const secretsBefore = secretNamesIn(row.saved);
  const secretsNow = secretNamesIn(row.entry);
  const isIn = (names: readonly string[], name: string): boolean =>
    names.some((other) => isSameSecretName(other, name));
  return [
    ...amountsInWords('variable', [
      [
        existing.filter(
          ([variable, was]) =>
            was !== undefined && (was['value'] !== variable['value'] || was['name'] !== variable['name']),
        ).length,
        'changed',
      ],
      [existing.filter(([, was]) => was === undefined).length, 'added'],
      [deletedVariables(before, now).length, 'deleted'],
    ]),
    ...amountsInWords('secret', [
      [
        editor.secretsToReplace.value.filter(
          ({ environment }) => environment !== undefined && isSameEnvironment(environment, row.savedName ?? ''),
        ).length,
        'replaced',
      ],
      [secretsNow.filter((name) => !isIn(secretsBefore, name)).length, 'added'],
      [secretsBefore.filter((name) => !isIn(secretsNow, name)).length, 'deleted'],
    ]),
  ];
}

function changeInWords(row: EntryRow, editor: ProfileEditor): string {
  if (row.list === 'secrets') {
    return row.entry === undefined ? entrySummary(row, editor) : 'You enter its value on the review.';
  }
  if (!editor.startsFromGitHub || row.entry === undefined || row.savedName === undefined) {
    return entrySummary(row, editor);
  }
  const changes = [
    ...(row.savedName === row.nameNowOrBefore ? [] : [`Renamed from ${row.savedName}`]),
    ...(row.list === 'environments' ? contentChanges(row, editor) : []),
  ];
  return changes.length === 0 ? entrySummary(row, editor) : changes.join(', ');
}

/** The entries that one apply changes, whatever their list, where only what is changed shows. */
export function ChangedEntries({
  editor,
  onOpen,
}: {
  readonly editor: ProfileEditor;
  readonly onOpen: (place: EditorPlace) => void;
}): JSX.Element {
  const undoButtons = useRef(new Map<string, HTMLButtonElement>());
  const undo = (row: EntryRow, work: () => Promise<void>): void => {
    // The row goes with its change, so the keyboard moves on to another one.
    const inOrder = entryLists.flatMap((list) =>
      editor.changedEntriesFound.value.filter((changed) => changed.list === list),
    );
    const at = inOrder.findIndex(({ key }) => key === row.key);
    const next = inOrder[at + 1] ?? inOrder[at - 1];
    (next === undefined ? undefined : undoButtons.current.get(next.key))?.focus();
    run(work());
  };
  return (
    <div class="groups">
      {entryLists.map((list) => {
        const rows = editor.changedEntriesFound.value.filter((row) => row.list === list);
        return rows.length === 0 ? null : (
          <section key={list} class="settings-group" aria-label={sectionTitles[list]}>
            <h2>{sectionTitles[list]}</h2>
            <ul class="rows">
              {rows.map((row) => {
                const name = row.placeInsteadOfName ?? row.nameNowOrBefore;
                const isDeleted = row.entry === undefined;
                return (
                  <li key={row.key} class="selectable-row entry-row">
                    <button
                      class="row"
                      type="button"
                      disabled={isDeleted}
                      onClick={() => {
                        onOpen({ kind: 'entry', tab: list, row, field: 'entry' });
                      }}
                    >
                      <span class={`row-name${isDeleted ? ' struck' : ''}${list === 'secrets' ? ' mono' : ''}`}>
                        {name === '' ? 'No name yet' : name}
                      </span>
                      <span class="muted small entry-summary">{changeInWords(row, editor)}</span>
                      <EntryRowState editor={editor} row={row} />
                    </button>
                    {(row.unsaved || editor.startsFromGitHub) && (
                      <button
                        class="button button-quiet button-small"
                        type="button"
                        ref={(button) => {
                          if (button === null) {
                            undoButtons.current.delete(row.key);
                          } else {
                            undoButtons.current.set(row.key, button);
                          }
                        }}
                        aria-label={`${canBePutBack(row) ? 'Put it back' : 'Reset'}: ${name === '' ? 'no name yet' : name}`}
                        onClick={() => {
                          undo(row, () => (canBePutBack(row) ? editor.putBack(row) : editor.resetEntry(row)));
                        }}
                      >
                        {canBePutBack(row) ? 'Put it back' : 'Reset'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
