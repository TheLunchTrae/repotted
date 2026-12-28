import type { ComponentChildren, JSX } from 'preact';
import { useId, useState } from 'preact/hooks';

import type { EntryField } from '../../app/profile-editor/entry-edits.js';
import { Tooltip } from '../layout/tooltip.js';

export function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** As tall as its lines, until they would push the rest of the form away. */
export function rowsToGrowTo(shownText: string): number {
  return Math.min(shownText.split('\n').length, 12);
}

export interface TextProps {
  readonly label: string;
  readonly value: string;
  /** Takes what is typed, and answers why it can't be a value when it can't. */
  readonly onText: (text: string) => string | undefined;
  readonly multiline?: boolean;
  /** Without spare lines, it is as tall as an ordinary field until it holds more than one line. */
  readonly spareLines?: boolean;
  readonly mono?: boolean;
  readonly uppercase?: boolean;
  readonly placeholder?: string;
  readonly note?: ComponentChildren;
  readonly tooltip?: string;
  readonly problem?: string | undefined;
  readonly disabled?: boolean;
  /** The field of the entry it edits, so going to a problem in it can find it. */
  readonly field?: EntryField;
  readonly nested?: boolean;
}

/**
 * A text box that keeps what is typed in it, as typed, while the entry it
 * edits is redrawn. Text that can't be a value stays with why until the box
 * is left, when it shows the entry's value again.
 */
export function TextBox({
  label,
  value,
  onText,
  multiline,
  spareLines = true,
  mono,
  uppercase,
  placeholder,
  note,
  tooltip,
  problem,
  disabled,
  field,
  nested,
}: TextProps): JSX.Element {
  const id = useId();
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [refused, setRefused] = useState<string | undefined>(undefined);
  const wrong = refused ?? problem;
  const shownText = typed ?? value;
  const lineCount = shownText.split('\n').length;
  const shared = {
    id,
    class: [
      'field',
      ...(mono === true ? ['mono'] : []),
      ...(uppercase === true ? ['field-uppercase'] : []),
      ...(multiline === true && spareLines ? ['field-lines'] : []),
      ...(multiline === true && !spareLines ? ['field-growing'] : []),
    ].join(' '),
    'aria-invalid': wrong !== undefined,
    'aria-describedby': `${id}-help`,
    'data-entry-field': field,
    placeholder,
    disabled,
    value: shownText,
    onBlur: (): void => {
      setTyped(undefined);
      setRefused(undefined);
    },
  };
  const take = (next: string): void => {
    setTyped(next);
    setRefused(onText(next));
  };
  return (
    <div class={nested === true ? 'setting setting-nested' : 'setting'}>
      <div class="setting-head">
        <div class="setting-text">
          <span>
            <label class="field-label" for={id}>
              <strong>{label}</strong>
            </label>
            {tooltip !== undefined && <Tooltip about={label} text={tooltip} />}
          </span>
          {note !== undefined && <span class="muted small">{note}</span>}
        </div>
        {multiline === true ? (
          <textarea
            {...shared}
            rows={spareLines ? Math.max(3, lineCount + 1) : rowsToGrowTo(shownText)}
            onInput={(event) => {
              take(event.currentTarget.value);
            }}
          />
        ) : (
          <input
            {...shared}
            onInput={(event) => {
              take(event.currentTarget.value);
            }}
          />
        )}
      </div>
      <p id={`${id}-help`} class="problem small" role={wrong === undefined ? undefined : 'alert'}>
        {wrong}
      </p>
    </div>
  );
}

interface GroupProps {
  readonly title: string;
  readonly description?: string;
  readonly children: ComponentChildren;
}

export function Group({ title, description, children }: GroupProps): JSX.Element {
  return (
    <section class="settings-group" aria-label={title}>
      <div>
        <h2>{title}</h2>
        {description !== undefined && <p class="muted small">{description}</p>}
      </div>
      <div class="settings">{children}</div>
    </section>
  );
}
