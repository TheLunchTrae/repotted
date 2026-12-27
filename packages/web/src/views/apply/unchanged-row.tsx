import type { JSX } from 'preact';

import type { MatchRow } from '../../app/apply/comparison.js';

const stateOfSecret = { missing: 'Missing', filler: 'Filler value', set: 'No change' } as const;

export function UnchangedRow({ row }: { readonly row: MatchRow }): JSX.Element {
  return (
    <li class="compare-row">
      <span class="compare-what">
        <strong>{row.label}</strong>
        <span class="mono small muted">{row.key}</span>
      </span>
      <span class="compare-values muted">
        {row.value !== undefined && row.secret === undefined && <span class="visually-hidden">The profile sets </span>}
        {row.value}
      </span>
      <span class="pill">{stateOfSecret[row.secret ?? 'set']}</span>
    </li>
  );
}
