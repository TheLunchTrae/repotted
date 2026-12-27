import type { JSX } from 'preact';

/** A value can be 48 KB, of which a row shows a few lines at most. */
export const mostCharactersInRow = 200;

export function valueForRow(value: string): string {
  return value.length > mostCharactersInRow ? `${value.slice(0, mostCharactersInRow)}…` : value;
}

export function differOnlyPastRow(value: string, other: string): boolean {
  return value !== other && value.slice(0, mostCharactersInRow) === other.slice(0, mostCharactersInRow);
}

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
      <span class="variable-value mono muted small">{valueForRow(value)}</span>
    </span>
  );
}
