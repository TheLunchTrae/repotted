import type { ComponentChildren, JSX } from 'preact';

interface RadioChoiceProps {
  /** The radio group the choice is one of. */
  readonly name: string;
  readonly title: string;
  readonly titleClass?: string;
  readonly help: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onPick: () => void;
  /** What the choice asks for once picked, under its help. */
  readonly children?: ComponentChildren;
}

export function RadioChoice(props: RadioChoiceProps): JSX.Element {
  const { name, title, titleClass, help, checked, disabled, onPick, children } = props;
  return (
    <label class="choice">
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onPick} />
      <span>
        <strong class={titleClass}>{title}</strong>
        <span class="muted small">{help}</span>
        {children}
      </span>
    </label>
  );
}
