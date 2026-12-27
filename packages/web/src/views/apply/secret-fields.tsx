import type { JSX } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Reviewed } from '../../app/apply/apply.js';
import type { ReviewedSecret, SecretGroup } from '../../app/apply/secret-groups.js';
import { environmentInWords, secretInWords, type SecretValues } from '../../app/apply/secret-values.js';
import { rowsToGrowTo } from '../profile-editor/entry-fields.js';
import { Count } from './section-counts.js';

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
  readonly secret: ReviewedSecret;
  readonly values: SecretValues;
  readonly field: { current: HTMLTextAreaElement | null };
}

function SecretField({ id, secret, values, field }: SecretFieldProps): JSX.Element {
  const [shown, setShown] = useState(false);
  const typed = values.typedFor(secret);
  const problem = values.problemWith(secret);
  const masks = canMask();
  return (
    <>
      <div class="secret-field">
        <textarea
          id={id}
          ref={field}
          class={`field field-growing mono${masks && !shown ? ' field-masked' : ''}`}
          rows={rowsToGrowTo(typed)}
          disabled={secret.lockReason !== undefined}
          aria-invalid={problem !== undefined}
          aria-describedby={`${id}-state ${id}-problem`}
          {...keptToThisField}
          value={typed}
          onInput={(event) => {
            values.type(secret, event.currentTarget.value);
          }}
        />
        {masks && (
          <button
            class="button button-small"
            type="button"
            aria-label={`${shown ? 'Hide' : 'Show'} the value for ${secretInWords(secret)}`}
            disabled={secret.lockReason !== undefined}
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

function setOn(updatedAt: string): string {
  return `Set ${new Date(updatedAt).toLocaleDateString([], { dateStyle: 'medium' })}`;
}

export function SecretRow({
  secret,
  values,
}: {
  readonly secret: ReviewedSecret;
  readonly values: SecretValues;
}): JSX.Element {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [changes, setChanges] = useState(() => values.typedFor(secret) !== '');
  const movesFocusToField = useRef(false);
  const isOpen = secret.state === 'missing' || changes;
  useLayoutEffect(() => {
    if (movesFocusToField.current) {
      movesFocusToField.current = false;
      field.current?.focus();
    }
  }, [isOpen]);
  const name = (
    <>
      <strong>{secret.name}</strong>
      <span class="visually-hidden">{environmentInWords(secret)}</span>
    </>
  );
  return (
    <li class="secret-row">
      <div class="secret-row-head">
        {isOpen ? <label for={id}>{name}</label> : name}
        <span id={`${id}-state`} class={secret.state === 'missing' ? 'pill pill-drift' : 'muted small'}>
          {secret.state === 'missing' ? 'Missing' : setOn(secret.updated_at)}
        </span>
        {secret.lockReason !== undefined && <span class="pill pill-remove">{secret.lockReason}</span>}
        {secret.state === 'set' && (
          <button
            class="button button-small"
            type="button"
            aria-label={isOpen ? `Keep it as it is: ${secretInWords(secret)}` : `Change ${secretInWords(secret)}`}
            disabled={secret.lockReason !== undefined}
            onClick={() => {
              if (isOpen) {
                values.forget(secret);
              }
              movesFocusToField.current = !isOpen;
              setChanges(!isOpen);
            }}
          >
            {isOpen ? 'Keep it as it is' : 'Change'}
          </button>
        )}
      </div>
      {isOpen && <SecretField id={id} secret={secret} values={values} field={field} />}
    </li>
  );
}

export function SecretGroupCounts({
  group,
  values,
}: {
  readonly group: SecretGroup;
  readonly values: SecretValues;
}): JSX.Element {
  const amountOf = (state: ReviewedSecret['state']): number =>
    group.secrets.filter((secret) => secret.state === state).length;
  return (
    <>
      <Count amount={amountOf('missing')} one="missing" many="missing" />
      <Count amount={amountOf('set')} one="set" many="set" />
      <Count
        amount={group.secrets.filter((secret) => values.valueFor(secret) !== undefined).length}
        one="value entered"
        many="values entered"
      />
    </>
  );
}

interface SecretFieldsProps {
  readonly group: SecretGroup;
  readonly values: SecretValues;
  readonly appAccess: Reviewed['appAccess'];
}

/** What a collapsible section of the review shows of one place's secrets. */
export function SecretFields({ group, values, appAccess }: SecretFieldsProps): JSX.Element {
  const isLocked = group.secrets.some((secret) => secret.lockReason !== undefined);
  return (
    <>
      <p class="muted small">
        {group.isMadeByApply
          ? 'This apply creates the environment, so none of its secrets has a value yet.'
          : group.secrets.some((secret) => secret.state === 'missing')
            ? 'An empty field changes nothing on GitHub. GitHub never shows a value, only when it was last set.'
            : 'GitHub never shows a value, only when it was last set. Leave these alone to keep them.'}
      </p>
      {isLocked && (
        <p class="muted small">
          GitHub would refuse some of these values for now, for the reason beside each name. The rest applies.{' '}
          {appAccess !== undefined && (
            <a
              class="link link-in-text"
              href={appAccess === 'install' ? repottedAppInstallUrl : appAccess.settings}
              target="_blank"
              rel="noreferrer"
            >
              {appAccess === 'install' ? 'Install the App' : 'Review App access'}
            </a>
          )}
        </p>
      )}
      {!canMask() && <p class="muted small">This browser can't hide what you enter here.</p>}
      <ul class="rows" role="list">
        {group.secrets.map((secret) => (
          <SecretRow key={secret.name} secret={secret} values={values} />
        ))}
      </ul>
    </>
  );
}
