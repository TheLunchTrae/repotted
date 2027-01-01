import { visibleText } from '@repotted/core';
import type { JSX } from 'preact';

import type { CompareRow } from '../../app/apply/comparison.js';
import { NewEntryFields } from './new-entry-fields.js';

const kinds: Readonly<Record<CompareRow['kind'], string>> = { changes: 'Changes', adds: 'Adds', removes: 'Removes' };

interface ChangeRowProps {
  readonly row: CompareRow;
  /** Read aloud between what GitHub has now and what it gets. */
  readonly wantedIntro: string;
  /** Leaves the row's change out by its key; undefined where nothing can be left out. */
  readonly onLeaveOut?: (key: string) => void;
  readonly leaveOutDisabled?: boolean;
  /** Goes back to the edits at what the row changes, where every row is one of them. */
  readonly onEdit?: ((about: CompareRow['about']) => void) | undefined;
  /** Said after the row in its **Leave out** button's accessible name, as for a batch's repository. */
  readonly forWhom?: string;
}

export function ChangeRow({
  row,
  wantedIntro,
  onLeaveOut,
  leaveOutDisabled,
  onEdit,
  forWhom,
}: ChangeRowProps): JSX.Element {
  const { leaveOut } = row;
  const label = visibleText(row.label);
  const key = visibleText(row.key);
  return (
    <li class="compare-row">
      <span class="compare-what">
        <strong>{label}</strong>
        <span class="mono small muted">{key}</span>
        {row.alsoDeletes !== undefined && <span class="small">Also deletes {row.alsoDeletes}.</span>}
      </span>
      <span class="compare-values">
        <span class="visually-hidden">{kinds[row.kind]}: on GitHub now, </span>
        <span class={row.kind === 'adds' ? 'muted' : 'compare-now'}>{visibleText(row.now)}</span>
        <span aria-hidden="true">→</span>
        <span class="visually-hidden">{wantedIntro}</span>
        <span class={row.kind === 'removes' ? 'compare-removed' : 'compare-wanted'}>{visibleText(row.wanted)}</span>
      </span>
      {row.lockReason !== undefined && <span class="pill pill-remove">{row.lockReason}</span>}
      {row.ownSetting === true && <span class="pill pill-owner">Own setting</span>}
      {row.oneOff === true && onEdit === undefined && <span class="pill pill-drift">One-off edit</span>}
      {onEdit !== undefined && (
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Edit ${label}, ${key}`}
          onClick={() => {
            onEdit(row.about);
          }}
        >
          Edit
        </button>
      )}
      {leaveOut !== undefined && onLeaveOut !== undefined && (
        <button
          class="button button-quiet button-small"
          type="button"
          disabled={leaveOutDisabled}
          aria-label={`Leave out ${label}, ${key}${forWhom === undefined ? '' : `, for ${forWhom}`}`}
          onClick={() => {
            onLeaveOut(leaveOut);
          }}
        >
          Leave out
        </button>
      )}
      <NewEntryFields fields={row.fields} />
    </li>
  );
}
