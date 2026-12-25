import type { ComponentChildren, JSX } from 'preact';

interface CheckProps {
  readonly label: ComponentChildren;
  readonly checked: boolean;
  readonly onCheck: (checked: boolean) => void;
  readonly note?: string | undefined;
}

export function Check({ label, checked, onCheck, note }: CheckProps): JSX.Element {
  return (
    <label class="check check-row">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onCheck(event.currentTarget.checked);
        }}
      />
      <span>
        {label}
        {note !== undefined && <span class="muted small check-note">{note}</span>}
      </span>
    </label>
  );
}
