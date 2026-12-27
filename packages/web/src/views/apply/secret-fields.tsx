import type { JSX } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Reviewed } from '../../app/apply/apply.js';
import type { ReviewedSecret, SecretGroup } from '../../app/apply/secret-groups.js';
import { environmentInWords, secretInWords, type SecretValues } from '../../app/apply/secret-values.js';
import { NoteWhereNotMasked, SecretField } from './secret-field.js';
import { Count } from './section-counts.js';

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
  const row = useRef<HTMLLIElement>(null);
  const [changes, setChanges] = useState(() => values.typedFor(secret) !== '');
  const movesFocusToField = useRef(false);
  const isOpen = secret.state === 'missing' || changes;
  useLayoutEffect(() => {
    if (movesFocusToField.current) {
      movesFocusToField.current = false;
      row.current?.querySelector('textarea')?.focus();
    }
  }, [isOpen]);
  const name = (
    <>
      <strong>{secret.name}</strong>
      <span class="visually-hidden">{environmentInWords(secret)}</span>
    </>
  );
  return (
    <li class="secret-row" ref={row}>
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
      {isOpen && (
        <SecretField
          id={id}
          place={secret}
          values={values}
          disabled={secret.lockReason !== undefined}
          describedBy={`${id}-state`}
        />
      )}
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
      <NoteWhereNotMasked />
      <ul class="rows" role="list">
        {group.secrets.map((secret) => (
          <SecretRow key={secret.name} secret={secret} values={values} />
        ))}
      </ul>
    </>
  );
}
