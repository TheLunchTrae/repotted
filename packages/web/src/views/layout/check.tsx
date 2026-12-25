import type { ComponentChildren, JSX } from 'preact';

interface CheckProps {
  readonly label: ComponentChildren;
  readonly checked: boolean;
  readonly onCheck: (checked: boolean) => void;
  readonly note?: string | undefined;
  readonly disabled?: boolean;
}

export function Check({ label, checked, onCheck, note, disabled = false }: CheckProps): JSX.Element {
  return (
    <label class="check check-row">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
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
