import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { fillerValue, type SecretValues, type ValuePlace, valuePlaceInWords } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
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
  /** Only for one that is missing, since filler never takes the place of a value. */
  readonly offersFiller: boolean;
  /** For a field without a label of its own on the page. */
  readonly name?: string;
  /** The id of what says whether the secret is set. */
  readonly describedBy: string;
}

export function SecretField({
  id,
  place,
  values,
  disabled,
  offersFiller,
  name,
  describedBy,
}: SecretFieldProps): JSX.Element {
  const [shown, setShown] = useState(false);
  const typed = values.typedFor(place);
  const isFiller = values.usesFillerFor(place);
  const usesFiller = offersFiller && isFiller;
  const isKeptFromFiller = values.hasValueFor(place) && !isFiller;
  const problem =
    isFiller && !offersFiller
      ? 'This is the filler value, which Repotted only sets where a secret is missing. Enter the real one.'
      : values.problemWith(place);
  const masks = canMask();
  return (
    <>
      <div class="secret-field">
        <textarea
          id={id}
          class={`field field-growing mono${masks && !shown && !usesFiller ? ' field-masked' : ''}`}
          rows={rowsToGrowTo(typed)}
          disabled={disabled || usesFiller}
          placeholder={usesFiller ? 'Filler value' : undefined}
          aria-label={name}
          aria-invalid={problem !== undefined}
          aria-describedby={`${describedBy} ${id}-filler ${id}-problem`}
          {...keptToThisField}
          value={usesFiller ? '' : typed}
          onInput={(event) => {
            values.type(place, event.currentTarget.value);
          }}
        />
        {masks && !usesFiller && (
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
        {offersFiller && !disabled && (
          <label class="check">
            <input
              type="checkbox"
              checked={usesFiller}
              disabled={isKeptFromFiller}
              aria-label={`Use a filler value for now: ${valuePlaceInWords(place)}`}
              aria-describedby={`${id}-filler`}
              onChange={(event) => {
                values.useFillerFor(place, event.currentTarget.checked);
              }}
            />
            <span>Use a filler value for now</span>
          </label>
        )}
      </div>
      {usesFiller && (
        <p id={`${id}-filler`} class="muted small">
          Sets <span class="mono">{fillerValue}</span> until you enter the real value.
        </p>
      )}
      {offersFiller && !disabled && isKeptFromFiller && (
        <p id={`${id}-filler`} class="muted small">
          To use a filler value instead, clear the field first.
        </p>
      )}
      <p id={`${id}-problem`} class="problem small" role="alert">
        {problem}
      </p>
    </>
  );
}

export function NoteWhereNotMasked(): JSX.Element | null {
  return canMask() ? null : <p class="muted small">This browser can't hide what you enter here.</p>;
}

export function FillerRisk(): JSX.Element {
  return (
    <p class="muted small">
      A workflow that checks for an empty secret stops early when it is missing, but carries on when it holds a filler
      value.
    </p>
  );
}

/** One press for the missing secrets that have no value typed for them, once there are several. */
export function FillerForAllMissing({
  places,
  values,
}: {
  /** Each place where a secret is missing and can be set. */
  readonly places: readonly ValuePlace[];
  readonly values: SecretValues;
}): JSX.Element | null {
  const withoutValue = places.filter((place) => !values.hasValueFor(place));
  const withFiller = places.filter((place) => values.usesFillerFor(place));
  if (places.length < 2 || withoutValue.length + withFiller.length === 0) {
    return null;
  }
  const fills = withoutValue.length > 0;
  return (
    <button
      class="button button-quiet button-small"
      type="button"
      onClick={() => {
        for (const place of fills ? withoutValue : withFiller) {
          values.useFillerFor(place, fills);
        }
      }}
    >
      {fills ? `Use filler values for ${counted(withoutValue.length, 'missing secret')}` : 'Stop using filler values'}
    </button>
  );
}
