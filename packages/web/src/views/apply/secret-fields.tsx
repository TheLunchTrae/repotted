import type { JSX } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Reviewed } from '../../app/apply/apply.js';
import { needsValue, type ReviewedSecret, type SecretGroup } from '../../app/apply/secret-groups.js';
import { environmentInWords, secretInWords, type SecretValues } from '../../app/apply/secret-values.js';
import { dateOfSecret } from '../../app/profile-editor/secret-names.js';
import { focusFirstButtonIn } from '../layout/focus-first-button.js';
import { FillerRisk, NoteWhereNotMasked, SecretField } from './secret-field.js';
import { Count } from './section-counts.js';

export function canGetFiller({ state, lockReason }: ReviewedSecret): boolean {
  return state === 'missing' && lockReason === undefined;
}

export function SecretRow({
  secret,
  values,
  onLeaveAsItIs,
}: {
  readonly secret: ReviewedSecret;
  readonly values: SecretValues;
  /** Takes it out of an apply that lists it only to give it a value. */
  readonly onLeaveAsItIs?: (() => void) | undefined;
}): JSX.Element {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const [changes, setChanges] = useState(() => values.typedFor(secret) !== '');
  const movesFocusToField = useRef(false);
  const isOpen = needsValue(secret) || changes || onLeaveAsItIs !== undefined;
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
        <span id={`${id}-state`} class="secret-state">
          {needsValue(secret) && (
            <span class="pill pill-drift">{secret.state === 'missing' ? 'Missing' : 'Filler value'}</span>
          )}{' '}
          {secret.state === 'set' && (
            <span class="muted small">
              {secret.holdsFiller ? 'Since' : 'Set'} {dateOfSecret(secret.updated_at)}
            </span>
          )}
        </span>
        {secret.lockReason !== undefined && <span class="pill pill-remove">{secret.lockReason}</span>}
        {onLeaveAsItIs !== undefined && (
          <button
            class="button button-small"
            type="button"
            aria-label={`${secret.state === 'set' ? 'Keep as it is' : 'Leave out'}: ${secretInWords(secret)}`}
            onClick={() => {
              focusFirstButtonIn(row.current?.nextElementSibling ?? row.current?.previousElementSibling);
              onLeaveAsItIs();
            }}
          >
            {secret.state === 'set' ? 'Keep as it is' : 'Leave out'}
          </button>
        )}
        {!needsValue(secret) && onLeaveAsItIs === undefined && (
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
          offersFiller={canGetFiller(secret)}
          describedBy={`${id}-state`}
        />
      )}
    </li>
  );
}

export function SecretGroupCounts({
  group,
  values,
  areChanges = false,
}: {
  readonly group: SecretGroup;
  readonly values: SecretValues;
  /** Each is there to get a value, so each is a change. */
  readonly areChanges?: boolean;
}): JSX.Element {
  const { secrets } = group;
  if (areChanges) {
    return (
      <>
        <Count amount={secrets.length} one="change" />
        <Count
          amount={secrets.filter((secret) => !values.hasValueFor(secret)).length}
          one="needs a value"
          many="need a value"
        />
      </>
    );
  }
  const withFiller = secrets.filter((secret) => secret.holdsFiller).length;
  const missing = secrets.filter((secret) => secret.state === 'missing').length;
  const toGetFiller = secrets.filter((secret) => canGetFiller(secret) && values.usesFillerFor(secret)).length;
  return (
    <>
      <Count amount={missing} one="missing" many="missing" />
      <Count amount={withFiller} one="filler value" />
      <Count amount={secrets.length - missing - withFiller} one="set" many="set" />
      <Count
        amount={secrets.filter((secret) => values.hasValueFor(secret) && !values.usesFillerFor(secret)).length}
        one="value entered"
        many="values entered"
      />
      <Count amount={toGetFiller} one="to get filler" many="to get filler" />
    </>
  );
}

interface SecretFieldsProps {
  readonly group: SecretGroup;
  readonly values: SecretValues;
  readonly appAccess: Reviewed['appAccess'];
  /** Said once on the page. */
  readonly saysFillerRisk: boolean;
  readonly onLeaveAsItIs?: ((secret: ReviewedSecret) => void) | undefined;
}

/** What a collapsible section of the review shows of one place's secrets. */
export function SecretFields({
  group,
  values,
  appAccess,
  saysFillerRisk,
  onLeaveAsItIs,
}: SecretFieldsProps): JSX.Element {
  const isLocked = group.secrets.some((secret) => secret.lockReason !== undefined);
  return (
    <>
      <p class="muted small">
        {onLeaveAsItIs !== undefined
          ? 'Enter the value each one gets. GitHub never shows a value, only when it was last set.'
          : group.isMadeByApply
            ? 'This apply creates the environment, so none of its secrets has a value yet.'
            : group.secrets.some(needsValue)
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
      {saysFillerRisk && <FillerRisk />}
      <NoteWhereNotMasked />
      <ul class="rows" role="list">
        {group.secrets.map((secret) => (
          <SecretRow
            key={secret.name}
            secret={secret}
            values={values}
            onLeaveAsItIs={
              onLeaveAsItIs === undefined
                ? undefined
                : () => {
                    onLeaveAsItIs(secret);
                  }
            }
          />
        ))}
      </ul>
    </>
  );
}
