import type { JSX } from 'preact';

import { asVariableName, problemOfValueLikeSecret, variableNameProblem } from '../../app/profile-editor/variables.js';
import { rowsToGrowTo } from '../profile-editor/entry-fields.js';
import { NotASecretCheck, VariableNameNote } from '../profile-editor/variables.js';

export interface TypedVariable {
  readonly name: string;
  readonly value: string;
  readonly saidNotToBeSecret: boolean;
}

function problemsOf({ name, value, saidNotToBeSecret }: TypedVariable): {
  readonly name: string | undefined;
  readonly value: string | undefined;
} {
  return {
    name: name.trim() === '' ? undefined : variableNameProblem(asVariableName(name)),
    value: saidNotToBeSecret ? undefined : problemOfValueLikeSecret(value),
  };
}

export function holdsBackNewVariable(typed: TypedVariable): boolean {
  const problems = problemsOf(typed);
  return problems.name !== undefined || problems.value !== undefined;
}

/** What a new variable asks for: its name, and its value unless it is captured from a repository. */
export function NewVariableFields({
  typed,
  captured,
  disabled,
  onChange,
}: {
  readonly typed: TypedVariable;
  readonly captured: boolean;
  readonly disabled: boolean;
  readonly onChange: (typed: TypedVariable) => void;
}): JSX.Element {
  const problems = problemsOf(typed);
  const looksLikeSecret = problemOfValueLikeSecret(typed.value);
  return (
    <>
      <div class="form-field">
        <label class="field-label" for="new-variable-name">
          Name
        </label>
        <input
          id="new-variable-name"
          class="field mono field-uppercase"
          required
          disabled={disabled}
          value={typed.name}
          aria-invalid={problems.name !== undefined}
          aria-describedby="new-variable-name-help"
          onInput={(event) => {
            onChange({ ...typed, name: event.currentTarget.value });
          }}
        />
        <span
          id="new-variable-name-help"
          class={problems.name === undefined ? 'muted small' : 'problem small'}
          aria-live="polite"
        >
          {problems.name ??
            (typed.name.trim() !== '' ? (
              <VariableNameNote name={typed.name} />
            ) : captured ? (
              'The name it has on GitHub.'
            ) : (
              'Letters, digits, and underscores.'
            ))}
        </span>
      </div>
      {!captured && (
        <div class="form-field">
          <label class="field-label" for="new-variable-value">
            Value
          </label>
          <textarea
            id="new-variable-value"
            class="field mono field-growing"
            rows={rowsToGrowTo(typed.value)}
            required
            disabled={disabled}
            value={typed.value}
            aria-invalid={problems.value !== undefined}
            aria-describedby="new-variable-value-help"
            onInput={(event) => {
              onChange({ ...typed, value: event.currentTarget.value, saidNotToBeSecret: false });
            }}
          />
          <span id="new-variable-value-help" class="problem small" role="alert">
            {problems.value}
          </span>
          {looksLikeSecret !== undefined && (
            <NotASecretCheck
              check={{ problem: looksLikeSecret, saidNotToBeSecret: typed.saidNotToBeSecret }}
              onSay={(saidNotToBeSecret) => {
                onChange({ ...typed, saidNotToBeSecret });
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
