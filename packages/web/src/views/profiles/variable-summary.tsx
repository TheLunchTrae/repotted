import type { JSX } from 'preact';

/** A value can be 48 KB, of which a row shows a few lines at most. */
const mostCharactersInRow = 200;

/** A variable in a list, by its name and as much of its value as fits. */
export function VariableSummary({
  name,
  value,
  struck = false,
}: {
  readonly name: string;
  readonly value: string;
  readonly struck?: boolean;
}): JSX.Element {
  return (
    <span class="variable-summary">
      <span class={`row-name mono${struck ? ' struck' : ''}`}>{name}</span>
      <span class="variable-value mono muted small">
        {value.slice(0, mostCharactersInRow)}
        {value.length > mostCharactersInRow && '…'}
      </span>
    </span>
  );
}
