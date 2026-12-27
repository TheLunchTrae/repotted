import type { JSX } from 'preact';

import type { CompareRow, SkippedSettingRow } from '../../app/apply/comparison.js';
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

/** Rows count as differences, as on a comparison: one change on GitHub can take several of them. */
export function SectionCounts({ rows }: { readonly rows: readonly (CompareRow | SkippedSettingRow)[] }): JSX.Element {
  return (
    <>
      <Count amount={rows.filter((row) => row.kind !== 'skipped').length} one="difference" />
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
