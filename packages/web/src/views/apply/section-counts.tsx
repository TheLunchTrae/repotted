import type { JSX } from 'preact';

import {
  type CompareRow,
  type MatchRow,
  needsSecretValue,
  type SkippedSettingRow,
} from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';

interface CountProps {
  readonly amount: number;
  readonly one: string;
  readonly many?: string;
  readonly pill?: boolean;
}

/** Nothing for none, and a space after it, so a heading's counts are read out apart. */
export function Count({ amount, one, many, pill = false }: CountProps): JSX.Element | null {
  if (amount === 0) {
    return null;
  }
  return (
    <>
      <span class={pill ? 'pill pill-remove' : 'muted small'}>{counted(amount, one, many)}</span>{' '}
    </>
  );
}

/** What in a section shouldn't go unseen while the section is collapsed. */
export function RowsToNotice({ rows }: { readonly rows: readonly (CompareRow | SkippedSettingRow)[] }): JSX.Element {
  const amountOf = (kind: (typeof rows)[number]['kind']): number => rows.filter((row) => row.kind === kind).length;
  return (
    <>
      <Count amount={amountOf('removes')} one="removal" pill />
      <Count amount={amountOf('skipped')} one="not applied" many="not applied" />
    </>
  );
}

/** Rows count as differences, as on a comparison: one change on GitHub can take several of them. They are changes where the edits count them so too. */
export function SectionCounts({
  rows,
  one = 'difference',
}: {
  readonly rows: readonly (CompareRow | SkippedSettingRow)[];
  readonly one?: 'difference' | 'change';
}): JSX.Element {
  return (
    <>
      <Count amount={rows.filter((row) => row.kind !== 'skipped').length} one={one} />
      <Count
        amount={rows.filter((row) => row.kind !== 'skipped' && row.lockReason !== undefined).length}
        one="needs access"
        many="need access"
        pill
      />
      <RowsToNotice rows={rows} />
    </>
  );
}

/** A listed secret that GitHub lacks, or has only filler for, needs no change either, but it isn't as the profile lists it. */
export function UnchangedCounts({ rows }: { readonly rows: readonly MatchRow[] }): JSX.Element {
  const missing = rows.filter((row) => row.secret === 'missing').length;
  const needed = rows.filter(needsSecretValue).length;
  return (
    <>
      <Count amount={rows.length - needed} one="with no change" many="with no change" />
      <Count amount={missing} one="missing" many="missing" />
      <Count amount={needed - missing} one="filler value" />
    </>
  );
}
