import type { JSX } from 'preact';

import { type EntryList, entryNouns, type EntryRow } from '../../app/profile-editor/entry-edits.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { type BatchAction, BatchActions } from './batch-actions.js';

interface EntryListProps {
  readonly editor: ProfileEditor;
  readonly list: EntryList;
}

/** With entries selected, the actions change only those, and their labels drop "all". */
function entryBatchActions(editor: ProfileEditor, list: EntryList): readonly BatchAction[] {
  const batch = editor.entryListBatches.value[list];
  const { one, many } = entryNouns[list];
  const selecting = batch.selected > 0;
  const takeOut = editor.startsFromGitHub ? 'Delete' : list === 'secrets' ? 'Remove' : 'Take out';
  const counted = (count: number): string => `${selecting ? 'selected ' : ''}${count === 1 ? one : many}`;
  return [
    {
      label: selecting ? 'Reset' : 'Reset all',
      count: batch.unsaved,
      counted: counted(batch.unsaved),
      act: () => editor.resetAllEntriesIn(list),
    },
    {
      label: selecting ? takeOut : `${takeOut} all`,
      count: batch.canBeTakenOut,
      counted: counted(batch.canBeTakenOut),
      act: () => editor.takeOutAllIn(list),
    },
    {
      label: selecting ? 'Put back' : 'Put all back',
      count: batch.canBePutBack,
      counted: counted(batch.canBePutBack),
      act: () => editor.putAllBackIn(list),
    },
  ];
}

export function EntrySelectionBar({ editor, list }: EntryListProps): JSX.Element | null {
  const { many } = entryNouns[list];
  const { selected } = editor.entryListBatches.value[list];
  const listed = editor.entries.value[list].length;
  if (listed === 0 || (editor.startsFromGitHub && editor.listCannotBeChanged(list))) {
    return null;
  }
  return (
    <div class="selection-bar">
      {selected > 0 && <span class="small">{selected} selected</span>}
      <button
        class="button button-quiet button-small"
        type="button"
        aria-label={`${selected === listed ? 'Deselect' : 'Select'} all ${many}`}
        onClick={() => {
          if (selected === listed) {
            editor.deselectAllEntriesIn(list);
          } else {
            editor.selectAllEntriesIn(list);
          }
        }}
      >
        {selected === listed ? 'Deselect all' : 'Select all'}
      </button>
      {selected > 0 && selected < listed && (
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Deselect all ${many}`}
          onClick={() => {
            editor.deselectAllEntriesIn(list);
          }}
        >
          Deselect all
        </button>
      )}
      <BatchActions editor={editor} scope={list} actions={entryBatchActions(editor, list)} />
    </div>
  );
}

export function ReferenceChangeNote({ editor }: Pick<EntryListProps, 'editor'>): JSX.Element | null {
  return editor.referencesChanged.value ? (
    <p class="muted small" role="status">
      {editor.previewingReferences.value
        ? 'This previews the changed references. Save reference changes before editing these entries.'
        : 'Fix the profile configuration to preview shared definition changes. These entries use the saved references.'}
    </p>
  ) : null;
}

/** Whether the entry has a problem, is saved or in the draft, and which profile it comes from. */
export function EntryRowState({
  editor,
  row,
}: {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
}): JSX.Element {
  return (
    <>
      {row.outOfDate ? (
        <span class="pill pill-remove">{editor.startsFromGitHub ? 'Changed on GitHub' : 'Changed elsewhere'}</span>
      ) : (
        row.applyProblem !== undefined && <span class="pill pill-remove">Not finished</span>
      )}
      {editor.isEntryChanged(row) &&
        (!editor.startsFromGitHub || row.entry !== undefined ? (
          row.savedName === undefined && editor.startsFromGitHub ? (
            <span class="pill pill-new">New</span>
          ) : (
            <span class="pill pill-drift">{editor.changesOneApply ? 'Changed' : 'Not saved'}</span>
          )
        ) : (
          <span class="pill pill-remove">Deleted</span>
        ))}
      {row.inDraft !== undefined && (
        <span class="pill pill-draft">{row.inDraft === 'taken-out' ? 'Taken out in the draft' : 'Draft'}</span>
      )}
      {row.source !== 'here' && row.source !== undefined && (
        <span class="muted small">
          From <span class="mono">{row.source}</span>
        </span>
      )}
    </>
  );
}
