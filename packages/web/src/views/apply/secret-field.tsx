import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { type SecretValues, type ValuePlace, valuePlaceInWords } from '../../app/apply/secret-values.js';
import { rowsToGrowTo } from '../profile-editor/entry-fields.js';

function canMask(): boolean {
  return CSS.supports('-webkit-text-security', 'disc');
}

/** Keeps the browser, its extensions and password managers from saving what is typed or sending it to a service. */
const keptToThisField = {
  autocomplete: 'off',
  autocapitalize: 'off',
  autocorrect: 'off',
  spellcheck: false,
  writingsuggestions: 'false',
  'data-gramm': 'false',
  'data-1p-ignore': true,
  'data-bwignore': true,
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const;

interface SecretFieldProps {
  readonly id: string;
  readonly place: ValuePlace;
  readonly values: SecretValues;
  readonly disabled: boolean;
  /** For a field without a label of its own on the page. */
  readonly name?: string;
  /** The id of what says whether the secret is set. */
  readonly describedBy: string;
}

export function SecretField({ id, place, values, disabled, name, describedBy }: SecretFieldProps): JSX.Element {
  const [shown, setShown] = useState(false);
  const typed = values.typedFor(place);
  const problem = values.problemWith(place);
  const masks = canMask();
  return (
    <>
      <div class="secret-field">
        <textarea
          id={id}
          class={`field field-growing mono${masks && !shown ? ' field-masked' : ''}`}
          rows={rowsToGrowTo(typed)}
          disabled={disabled}
          aria-label={name}
          aria-invalid={problem !== undefined}
          aria-describedby={`${describedBy} ${id}-problem`}
          {...keptToThisField}
          value={typed}
          onInput={(event) => {
            values.type(place, event.currentTarget.value);
          }}
        />
        {masks && (
          <button
            class="button button-small"
            type="button"
            aria-label={`${shown ? 'Hide' : 'Show'} the value for ${valuePlaceInWords(place)}`}
            disabled={disabled}
            onClick={() => {
              setShown(!shown);
            }}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      <p id={`${id}-problem`} class="problem small" role="alert">
        {problem}
      </p>
    </>
  );
}

export function NoteWhereNotMasked(): JSX.Element | null {
  return canMask() ? null : <p class="muted small">This browser can't hide what you enter here.</p>;
}
