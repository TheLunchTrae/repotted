import type { JSX } from 'preact';

import type { CompareRow } from '../../app/apply/comparison.js';

const kinds: Readonly<Record<CompareRow['kind'], string>> = { changes: 'Changes', adds: 'Adds', removes: 'Removes' };

interface ChangeRowProps {
  readonly row: CompareRow;
  /** Read aloud between what GitHub has now and what it gets. */
  readonly wantedIntro: string;
  /** Leaves the row's change out by its key; undefined where nothing can be left out. */
  readonly onLeaveOut?: (key: string) => void;
  readonly leaveOutDisabled?: boolean;
  /** Said after the row in its **Leave out** button's accessible name, as for a batch's repository. */
  readonly forWhom?: string;
}

/** One difference between GitHub and what is wanted, with **Leave out** where the row's change can be. */
export function ChangeRow({ row, wantedIntro, onLeaveOut, leaveOutDisabled, forWhom }: ChangeRowProps): JSX.Element {
  const { leaveOut } = row;
  return (
    <li class="compare-row">
      <span class="compare-what">
        <strong>{row.label}</strong>
        <span class="mono small muted">{row.key}</span>
      </span>
      <span class="compare-values">
        <span class="visually-hidden">{kinds[row.kind]}: on GitHub now, </span>
        <span class={row.kind === 'adds' ? 'muted' : 'compare-now'}>{row.now}</span>
        <span aria-hidden="true">→</span>
        <span class="visually-hidden">{wantedIntro}</span>
        <span class={row.kind === 'removes' ? 'compare-removed' : 'compare-wanted'}>{row.wanted}</span>
      </span>
      {row.lockReason !== undefined && <span class="pill pill-remove">{row.lockReason}</span>}
      {row.ownSetting === true && <span class="pill pill-owner">Own setting</span>}
      {row.oneOff === true && <span class="pill pill-drift">One-off edit</span>}
      {leaveOut !== undefined && onLeaveOut !== undefined && (
        <button
          class="button button-quiet button-small"
          type="button"
          disabled={leaveOutDisabled}
          aria-label={`Leave out ${row.label}, ${row.key}${forWhom === undefined ? '' : `, for ${forWhom}`}`}
          onClick={() => {
            onLeaveOut(leaveOut);
          }}
        >
          Leave out
        </button>
      )}
    </li>
  );
}
