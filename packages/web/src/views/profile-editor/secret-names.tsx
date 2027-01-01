import { createContext, type JSX, type RefObject } from 'preact';
import { useContext, useEffect, useId, useRef } from 'preact/hooks';

import { canBePutBack, canBeTakenOut, type EntryRow } from '../../app/profile-editor/entry-edits.js';
import type { Entry } from '../../app/profile-editor/entry-forms.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import {
  isSameSecretName,
  placeOfSecretLikeValue,
  problemOfTypedSecretNames,
  readPastedSecretNames,
  readTypedSecretNames,
  secretNamesIn,
  withSecretNames,
} from '../../app/profile-editor/secret-names.js';
import { land } from '../layout/land.js';
import { run } from '../layout/run.js';
import type { EntryGoTo } from './entries.js';
import { EntryRowState, EntrySelectionBar, ReferenceChangeNote } from './entry-list.js';
import { ExistingSecretRow, WhatExistingSecretsAre } from './existing-secrets.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';
import { useWordsForOneApply } from './one-time-editing.js';
import { asSentence } from './what-was-not-read.js';

/** Who can see the names, where the editor knows which repository they are for. */
export const SecretNamesNotice = createContext<JSX.Element | null>(null);

function WhatSecretNamesAre(): JSX.Element {
  return <p class="muted small">Names only. Repotted asks for the values when you apply, and never keeps them.</p>;
}

function WhatStaysOnGitHub({
  place,
}: {
  readonly place: 'this repository' | 'this environment' | undefined;
}): JSX.Element {
  return (
    <p class="muted small">
      Other secrets {place !== undefined && `in ${place} `}on GitHub stay as they are. Removing a name from this list
      doesn't delete its secret.
    </p>
  );
}

/** For a button that goes as it is pressed: the last row's hands the keyboard to Add. */
function focusFirstButtonIn(row: Element | null | undefined): void {
  row?.querySelector('button')?.focus();
}

function AddSecretNames({
  editor,
  environment,
  listed,
  disabled = false,
  field,
}: {
  readonly editor: ProfileEditor;
  /** Undefined for the profile's own list. */
  readonly environment?: EntryRow;
  readonly listed: readonly string[];
  readonly disabled?: boolean;
  readonly field: RefObject<HTMLInputElement | null>;
}): JSX.Element {
  const id = useId();
  const words = useWordsForOneApply();
  const { leftInField: typed, problem: problemOnceRead, names: added } = editor.secretNamesTypedIn(environment);
  const read = readTypedSecretNames(typed, listed);
  const add = (): void => {
    if (typed.trim() !== '') {
      run(editor.takeSecretNames(environment, read));
    }
  };
  const isWaiting = !disabled && read.names.length > 0;
  const problem = problemOfTypedSecretNames(typed) ?? (isWaiting ? undefined : problemOnceRead);
  return (
    <li class="add-secret-names">
      <input
        class="field field-uppercase mono"
        ref={field}
        aria-label="Secret name"
        data-entry-field="secret-names"
        aria-invalid={problem !== undefined}
        aria-describedby={`${id}-help`}
        placeholder="SECRET_NAME"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck={false}
        disabled={disabled}
        value={typed}
        onInput={(event) => {
          if (!editor.typeSecretNames(environment, event.currentTarget.value)) {
            event.currentTarget.value = '';
          }
        }}
        onPaste={(event) => {
          const { value, selectionStart, selectionEnd } = event.currentTarget;
          const pasted = readPastedSecretNames(
            event.clipboardData?.getData('text') ?? '',
            {
              before: value.slice(0, selectionStart ?? value.length),
              after: value.slice(selectionEnd ?? value.length),
            },
            listed,
          );
          if (pasted !== undefined) {
            event.preventDefault();
            run(editor.takeSecretNames(environment, pasted));
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            add();
          }
        }}
      />
      <button
        class="button"
        type="button"
        aria-label="Add secret name"
        disabled={disabled}
        onClick={() => {
          add();
          field.current?.focus();
        }}
      >
        Add
      </button>
      <p
        id={`${id}-help`}
        class={problem === undefined ? 'muted small' : 'problem small'}
        role={problem === undefined ? undefined : 'alert'}
      >
        {problem ?? (isWaiting ? `Not on the list yet. ${words('Saving', 'Review changes')} adds what you typed.` : '')}
      </p>
      <p class="visually-hidden" role="status">
        {added.length > 0 && `Added ${new Intl.ListFormat('en').format(added)}.`}
      </p>
    </li>
  );
}

interface SecretNameRowProps {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly disabled: boolean;
}

function SecretNameRow({ editor, row, disabled }: SecretNameRowProps): JSX.Element {
  const isOffTheList = row.entry === undefined;
  const name = row.placeInsteadOfName ?? row.nameNowOrBefore;
  const isGoneElsewhere = row.saved === undefined && row.applied === undefined;
  const actions = row.outOfDate
    ? [
        { label: 'Keep mine', takesRow: isGoneElsewhere, act: () => editor.keepEntry(row) },
        { label: 'Reset', takesRow: isGoneElsewhere, act: () => editor.resetEntry(row) },
      ]
    : canBePutBack(row)
      ? [{ label: 'Put back', takesRow: false, act: () => editor.putBack(row) }]
      : canBeTakenOut(row)
        ? [{ label: 'Remove', takesRow: row.savedName === undefined, act: () => editor.takeOut(row) }]
        : [];
  return (
    <li class="selectable-row entry-row secret-name-row" data-entry-row={row.key}>
      <input
        class="select-box"
        type="checkbox"
        aria-label={`Select ${name}`}
        checked={editor.isEntrySelected(row)}
        disabled={disabled}
        onChange={(event) => {
          editor.selectEntry(row, event.currentTarget.checked);
        }}
      />
      <div class="secret-name">
        <span class={`row-name mono${isOffTheList ? ' struck' : ''}`}>{name}</span>
        {isOffTheList && <span class="muted small">Off the list. The secret stays on GitHub.</span>}
        <EntryRowState editor={editor} row={row} />
        {row.applyProblem !== undefined && <p class="problem small">{row.applyProblem}</p>}
      </div>
      {actions.map(({ label, takesRow, act }, index) => (
        <button
          key={index}
          class="button button-quiet button-small"
          type="button"
          aria-label={`${label} ${name}`}
          disabled={disabled}
          onClick={(event) => {
            const own = event.currentTarget.closest('li');
            focusFirstButtonIn(takesRow ? own?.nextElementSibling : own);
            run(act());
          }}
        >
          {label}
        </button>
      ))}
    </li>
  );
}

function ExistingSecretOfRepository({ editor, row, disabled }: SecretNameRowProps): JSX.Element {
  const shownName = row.placeInsteadOfName ?? row.nameNowOrBefore;
  return (
    <ExistingSecretRow
      editor={editor}
      place={{ name: row.nameNowOrBefore }}
      shownName={shownName}
      isOnGitHub={row.savedName !== undefined}
      isDeleted={row.entry === undefined}
      onDelete={() => {
        run(editor.takeOut(row));
      }}
      onPutBack={() => {
        run(editor.putBack(row));
      }}
      selectBox={
        <input
          class="select-box"
          type="checkbox"
          aria-label={`Select ${shownName}`}
          checked={editor.isEntrySelected(row)}
          disabled={disabled}
          onChange={(event) => {
            editor.selectEntry(row, event.currentTarget.checked);
          }}
        />
      }
    >
      {row.applyProblem !== undefined && <p class="problem small">{row.applyProblem}</p>}
    </ExistingSecretRow>
  );
}

/** The names a profile lists. One is only a name, so it is added and removed in the list, without a form. */
export function SecretNames({
  editor,
  goTo,
}: {
  readonly editor: ProfileEditor;
  readonly goTo: EntryGoTo | undefined;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const notice = useContext(SecretNamesNotice);
  const rows = editor.entries.value.secrets;
  const missingPermissions = editor.entryListMissingPermissions.value.secrets;
  const reasonNotRead = editor.reasonListNotRead('secrets');
  const turnedOff = missingPermissions.length > 0 || reasonNotRead !== undefined;
  const previewingReferences = editor.previewingReferences.value;
  useEffect(() => {
    if (goTo === undefined) {
      return;
    }
    const row = [...(list.current?.children ?? [])].find(
      (item) => item instanceof HTMLElement && item.dataset['entryRow'] === goTo.rowKey,
    );
    const target = row?.querySelector<HTMLElement>('button:enabled') ?? field.current;
    if (target !== null) {
      land(target, row instanceof HTMLElement ? row : target);
    }
  }, [goTo]);
  return (
    <div class="groups">
      <ReferenceChangeNote editor={editor} />
      {editor.startsFromGitHub ? <WhatExistingSecretsAre /> : <WhatSecretNamesAre />}
      {notice}
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      {reasonNotRead !== undefined && (
        <p class="muted small">The repository's secrets can't be changed here. {asSentence(reasonNotRead)}</p>
      )}
      {!previewingReferences && <EntrySelectionBar editor={editor} list="secrets" />}
      <ul class="rows" ref={list}>
        {rows.map((row) =>
          editor.startsFromGitHub && !row.outOfDate ? (
            <ExistingSecretOfRepository key={row.key} editor={editor} row={row} disabled={turnedOff} />
          ) : (
            <SecretNameRow key={row.key} editor={editor} row={row} disabled={previewingReferences} />
          ),
        )}
        <AddSecretNames
          editor={editor}
          listed={secretNamesIn({ secrets: rows.map((row) => row.entry) })}
          field={field}
          disabled={previewingReferences || turnedOff}
        />
      </ul>
      {!editor.startsFromGitHub && (
        <WhatStaysOnGitHub place={editor.ownSettingsOf === undefined ? undefined : 'this repository'} />
      )}
    </div>
  );
}

function ExistingSecretsOfEnvironment({
  editor,
  row,
  entry,
}: {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly entry: Entry;
}): JSX.Element {
  const names = secretNamesIn(entry);
  const existing = secretNamesIn(row.saved);
  const isIn = (list: readonly string[], name: string): boolean =>
    list.some((listed) => isSameSecretName(listed, name));
  const change = (next: readonly string[]): void => {
    run(editor.changeEntry(row, withSecretNames(entry, next)));
  };
  // Back in the order GitHub has them, so one that is put back leaves no change behind.
  const inOrder = (next: readonly string[]): readonly string[] => [
    ...existing.filter((name) => isIn(next, name)),
    ...next.filter((name) => !isIn(existing, name)),
  ];
  return (
    <>
      {[...existing, ...names.filter((name) => !isIn(existing, name))].map((name, index) => (
        <ExistingSecretRow
          key={name}
          editor={editor}
          place={{ name, environment: row.savedName ?? row.nameNowOrBefore }}
          shownName={placeOfSecretLikeValue(name, index) ?? name}
          isOnGitHub={isIn(existing, name)}
          isDeleted={!isIn(names, name)}
          onDelete={() => {
            change(names.filter((other) => !isSameSecretName(other, name)));
          }}
          onPutBack={() => {
            change(inOrder([...names, name]));
          }}
        />
      ))}
    </>
  );
}

export function EnvironmentSecrets({
  editor,
  row,
  entry,
}: {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly entry: Entry;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const notice = useContext(SecretNamesNotice);
  const names = secretNamesIn(entry);
  const missingPermissions = editor.environmentPartMissingPermissions.value.secrets;
  return (
    <section class="settings-group" aria-label="Secrets">
      <div>
        <h2>Secrets</h2>
        {editor.startsFromGitHub ? <WhatExistingSecretsAre /> : <WhatSecretNamesAre />}
      </div>
      {notice}
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      <fieldset class="environment-part" disabled={missingPermissions.length > 0}>
        <legend class="visually-hidden">Secrets of the environment</legend>
        <ul class="rows">
          {editor.startsFromGitHub && <ExistingSecretsOfEnvironment editor={editor} row={row} entry={entry} />}
          {(editor.startsFromGitHub ? [] : names).map((name, index) => {
            const shownName = placeOfSecretLikeValue(name, index) ?? name;
            return (
              <li key={name} class="entry-row secret-name-row">
                <div class="secret-name">
                  <span class="row-name mono">{shownName}</span>
                </div>
                <button
                  class="button button-quiet button-small"
                  type="button"
                  aria-label={`Remove ${shownName}`}
                  onClick={(event) => {
                    focusFirstButtonIn(event.currentTarget.closest('li')?.nextElementSibling);
                    const others = names.filter((other) => other !== name);
                    run(editor.changeEntry(row, withSecretNames(entry, others)));
                  }}
                >
                  Remove
                </button>
              </li>
            );
          })}
          <AddSecretNames
            editor={editor}
            environment={row}
            listed={names}
            field={field}
            disabled={missingPermissions.length > 0}
          />
        </ul>
      </fieldset>
      {!editor.startsFromGitHub && <WhatStaysOnGitHub place="this environment" />}
    </section>
  );
}
