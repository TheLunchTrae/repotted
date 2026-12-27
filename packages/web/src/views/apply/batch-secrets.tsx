import type { JSX } from 'preact';
import { useId, useLayoutEffect, useRef } from 'preact/hooks';

import {
  type BatchSecret,
  type BatchSecrets,
  lacksSecret,
  type SecretOfRepository,
} from '../../app/apply/batch-secrets.js';
import { environmentInWords, secretInWords, valuePlaceInWords } from '../../app/apply/secret-values.js';
import { NoteWhereNotMasked, SecretField } from './secret-field.js';
import { Count } from './section-counts.js';

/** From here on, selecting them one by one is a chore. */
const manyRepositories = 6;

function stateInWords({ secret }: SecretOfRepository): string {
  if (secret.state === 'missing') {
    return 'missing';
  }
  const setAt = new Date(secret.updated_at);
  const year = setAt.getFullYear() === new Date().getFullYear() ? undefined : ('numeric' as const);
  return `set ${setAt.toLocaleDateString([], { month: 'short', day: 'numeric', year })}`;
}

interface RowProps {
  readonly secret: BatchSecret;
  readonly secrets: BatchSecrets;
}

function RepositoryChoice({ item, secret, secrets }: RowProps & { readonly item: SecretOfRepository }): JSX.Element {
  const id = useId();
  const { repository } = item;
  const { lockReason } = item.secret;
  const isSelected = secrets.isSelected(secret, item);
  const state = [stateInWords(item), ...(lockReason === undefined ? [] : [lockReason])].join('. ');
  const place = { name: secret.name, environment: secret.environment, repository };
  return (
    <li>
      <label class="check">
        <input
          type="checkbox"
          checked={isSelected}
          disabled={lockReason !== undefined}
          aria-label={`${valuePlaceInWords(place)}, ${state}`}
          onChange={(event) => {
            secrets.select(secret, [repository], event.currentTarget.checked);
          }}
        />
        <span>
          <span class="mono">{repository}</span>{' '}
          <span id={`${id}-state`} class="muted small">
            {state}
          </span>
        </span>
      </label>
      {isSelected && secrets.hasSeparateValues(secret) && (
        <SecretField
          id={id}
          name={valuePlaceInWords(place)}
          place={place}
          values={secrets.values}
          disabled={false}
          describedBy={`${id}-state`}
        />
      )}
    </li>
  );
}

function SelectAll({ secret, secrets }: RowProps): JSX.Element | null {
  const selectable = secret.repositories.filter((item) => item.secret.lockReason === undefined);
  if (selectable.length < manyRepositories) {
    return null;
  }
  const selected = selectable.filter((item) => secrets.isSelected(secret, item)).length;
  const isAll = selected === selectable.length;
  return (
    <div class="selection-bar">
      <span class="muted small">
        {selected} of {secret.repositories.length} selected
      </span>
      <button
        class="button button-quiet button-small"
        type="button"
        aria-label={`${isAll ? 'Deselect' : 'Select'} all repositories for ${secretInWords(secret)}`}
        onClick={() => {
          secrets.select(
            secret,
            selectable.map(({ repository }) => repository),
            !isAll,
          );
        }}
      >
        {isAll ? 'Deselect all' : 'Select all'}
      </button>
    </div>
  );
}

function BatchSecretRow({ secret, secrets }: RowProps): JSX.Element {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const movesFocusToField = useRef(false);
  const isAskedFor = secrets.isAskedFor(secret);
  const hasSeparateValues = secrets.hasSeparateValues(secret);
  useLayoutEffect(() => {
    if (movesFocusToField.current) {
      movesFocusToField.current = false;
      row.current?.querySelector('textarea')?.focus();
    }
  }, [isAskedFor, hasSeparateValues]);
  const { repositories } = secret;
  const [first] = repositories;
  const missing = repositories.filter(lacksSecret).length;
  const inWords = secretInWords(secret);
  const name = (
    <>
      <strong>{secret.name}</strong>
      <span class="visually-hidden">{environmentInWords(secret)}</span>
    </>
  );
  const isAnySelected = repositories.some((item) => secrets.isSelected(secret, item));
  const canSelect = repositories.some((item) => item.secret.lockReason === undefined);
  return (
    <li class="secret-row" ref={row}>
      <div class="secret-row-head">
        {isAskedFor && !hasSeparateValues ? <label for={id}>{name}</label> : name}
        <span id={`${id}-state`} class={missing > 0 ? 'pill pill-drift' : 'muted small'}>
          {missing > 0
            ? `Missing in ${missing}`
            : `Set in ${repositories.length === 1 ? (first?.repository ?? '') : `all ${repositories.length}`}`}
        </span>
        <span class="muted small">{secret.environment ?? 'Repository'}</span>
        {!canSelect && !isAskedFor && <span class="pill pill-remove">{first?.secret.lockReason}</span>}
        <span class="secret-row-actions">
          {isAskedFor && secrets.canSwitchHowEntered(secret) && (
            <button
              class="button button-small"
              type="button"
              aria-label={`${hasSeparateValues ? 'One value for all' : 'Separate values'}: ${inWords}`}
              onClick={() => {
                movesFocusToField.current = true;
                secrets.separateValues(secret, !hasSeparateValues);
              }}
            >
              {hasSeparateValues ? 'One value for all' : 'Separate values'}
            </button>
          )}
          {missing === 0 && (
            <button
              class="button button-small"
              type="button"
              aria-label={isAskedFor ? `Keep it as it is: ${inWords}` : `Change ${inWords}`}
              disabled={!canSelect && !isAskedFor}
              onClick={() => {
                if (isAskedFor) {
                  secrets.keepAsSet(secret);
                } else {
                  movesFocusToField.current = true;
                  secrets.startChanging(secret);
                }
              }}
            >
              {isAskedFor ? 'Keep it as it is' : 'Change'}
            </button>
          )}
        </span>
      </div>
      {isAskedFor && (
        <>
          {!hasSeparateValues && (
            <SecretField
              id={id}
              place={{ name: secret.name, environment: secret.environment }}
              values={secrets.values}
              disabled={!canSelect}
              describedBy={`${id}-state`}
            />
          )}
          {secrets.holdsUnusedValues(secret) && (
            <p class="muted small" role="status">
              {hasSeparateValues
                ? "The one value you entered isn't used while each repository has its own. One value for all brings it back."
                : "The separate values you entered aren't used while there is one for all. Separate values brings them back."}
            </p>
          )}
          {canSelect && !isAnySelected && <p class="muted small">Select where to set it. Nothing is selected yet.</p>}
          <SelectAll secret={secret} secrets={secrets} />
          <ul
            class={`secret-repositories${hasSeparateValues ? ' secret-repositories-with-fields' : ''}`}
            role="list"
            aria-label={`Repositories that get ${inWords}`}
          >
            {repositories.map((item) => (
              <RepositoryChoice key={item.repository} item={item} secret={secret} secrets={secrets} />
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

export function BatchSecretCounts({ secrets }: { readonly secrets: BatchSecrets }): JSX.Element {
  const listed = secrets.list.value;
  const missing = listed.filter((secret) => secret.repositories.some(lacksSecret)).length;
  return (
    <>
      <Count amount={missing} one="missing" many="missing" />
      <Count amount={listed.length - missing} one="set everywhere" many="set everywhere" />
      <Count amount={secrets.toSet.value.length} one="value to set" many="values to set" />
    </>
  );
}

/** What the section of a batch's review shows, of all its secrets or of those a search finds. */
export function BatchSecretFields({
  secrets,
  shown,
}: {
  readonly secrets: BatchSecrets;
  readonly shown: readonly BatchSecret[];
}): JSX.Element {
  const isLocked = shown.some(({ repositories }) => repositories.some(({ secret }) => secret.lockReason !== undefined));
  return (
    <>
      <p class="muted small">
        One value goes to every repository you select under it. Repositories that lack the secret start selected. An
        empty field changes nothing on GitHub.
      </p>
      {isLocked && (
        <p class="muted small">
          GitHub would refuse some of these values for now, for the reason beside each repository. The rest applies.
        </p>
      )}
      <NoteWhereNotMasked />
      <ul class="rows" role="list">
        {shown.map((secret) => (
          <BatchSecretRow key={secret.key} secret={secret} secrets={secrets} />
        ))}
      </ul>
    </>
  );
}
