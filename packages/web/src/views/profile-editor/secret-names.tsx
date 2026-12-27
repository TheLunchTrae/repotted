import { createContext, type JSX, type RefObject } from 'preact';
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';

import { canBePutBack, canBeTakenOut, type EntryRow } from '../../app/profile-editor/entry-edits.js';
import type { Entry } from '../../app/profile-editor/entry-forms.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import {
  isReadAsPasted,
  readTypedSecretNames,
  secretNamesIn,
  withSecretNames,
} from '../../app/profile-editor/secret-names.js';
import { land } from '../layout/land.js';
import { run } from '../layout/run.js';
import type { EntryGoTo } from './entries.js';
import { text } from './entry-fields.js';
import { EntryRowState, EntrySelectionBar, ReferenceChangeNote } from './entry-list.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';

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

function AddSecretNames({
  listed,
  disabled = false,
  field,
  onAdd,
}: {
  readonly listed: readonly string[];
  readonly disabled?: boolean;
  readonly field: RefObject<HTMLInputElement | null>;
  readonly onAdd: (names: readonly string[]) => void;
}): JSX.Element {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [added, setAdded] = useState<readonly string[]>([]);
  const add = (names: string): void => {
    const read = readTypedSecretNames(names, listed);
    setTyped(read.leftInField);
    setProblem(read.problem);
    setAdded(read.names);
    if (read.names.length > 0) {
      onAdd(read.names);
    }
  };
  const isWaiting = typed.trim() !== '' && problem === undefined;
  return (
    <li class="add-secret-names">
      <input
        class="field field-uppercase mono"
        ref={field}
        aria-label="Secret name"
        aria-invalid={problem !== undefined}
        aria-describedby={`${id}-help`}
        placeholder="SECRET_NAME"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck={false}
        disabled={disabled}
        value={typed}
        onInput={(event) => {
          setTyped(event.currentTarget.value);
          setProblem(undefined);
          setAdded([]);
        }}
        onPaste={(event) => {
          const { value, selectionStart, selectionEnd } = event.currentTarget;
          const pasted = `${value.slice(0, selectionStart ?? value.length)}${event.clipboardData?.getData('text') ?? ''}${value.slice(selectionEnd ?? value.length)}`;
          if (isReadAsPasted(pasted)) {
            event.preventDefault();
            add(pasted);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            add(typed);
          }
        }}
      />
      <button
        class="button"
        type="button"
        aria-label="Add secret name"
        disabled={disabled}
        onClick={() => {
          add(typed);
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
        {problem ?? (isWaiting ? 'Not on the list yet. Add it before you save.' : '')}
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
  readonly onGone: () => void;
}

function SecretNameRow({ editor, row, disabled, onGone }: SecretNameRowProps): JSX.Element {
  const isOffTheList = row.entry === undefined;
  const name = isOffTheList ? (row.savedName ?? '') : text(row.entry['name']);
  const action = row.outOfDate
    ? { label: 'Reset', act: () => editor.resetEntry(row) }
    : canBePutBack(row)
      ? { label: 'Put back', act: () => editor.putBack(row) }
      : canBeTakenOut(row)
        ? { label: 'Remove', act: () => editor.takeOut(row) }
        : undefined;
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
        <EntryRowState row={row} />
        {row.applyProblem !== undefined && <p class="problem small">{row.applyProblem}</p>}
      </div>
      {action !== undefined && (
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`${action.label} ${name}`}
          disabled={disabled}
          onClick={() => {
            if (action.label === 'Remove' && row.savedName === undefined) {
              onGone();
            }
            run(action.act());
          }}
        >
          {action.label}
        </button>
      )}
    </li>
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
      <WhatSecretNamesAre />
      {notice}
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      {!previewingReferences && <EntrySelectionBar editor={editor} list="secrets" />}
      <ul class="rows" ref={list}>
        {rows.map((row) => (
          <SecretNameRow
            key={row.key}
            editor={editor}
            row={row}
            disabled={previewingReferences}
            onGone={() => {
              field.current?.focus();
            }}
          />
        ))}
        <AddSecretNames
          listed={secretNamesIn({ secrets: rows.map((row) => row.entry) })}
          field={field}
          disabled={previewingReferences || missingPermissions.length > 0}
          onAdd={(names) => {
            run(editor.addSecretNames(names));
          }}
        />
      </ul>
      <WhatStaysOnGitHub place={editor.ownSettingsOf === undefined ? undefined : 'this repository'} />
    </div>
  );
}

export function EnvironmentSecrets({
  editor,
  entry,
  change,
}: {
  readonly editor: ProfileEditor;
  readonly entry: Entry;
  readonly change: (entry: Entry) => void;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const notice = useContext(SecretNamesNotice);
  const names = secretNamesIn(entry);
  const missingPermissions = editor.environmentPartMissingPermissions.value.secrets;
  return (
    <section class="settings-group" aria-label="Secrets">
      <div>
        <h2>Secrets</h2>
        <WhatSecretNamesAre />
      </div>
      {notice}
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      <fieldset class="environment-part" disabled={missingPermissions.length > 0}>
        <legend class="visually-hidden">Secrets of the environment</legend>
        <ul class="rows">
          {names.map((name) => (
            <li key={name} class="entry-row secret-name-row">
              <div class="secret-name">
                <span class="row-name mono">{name}</span>
              </div>
              <button
                class="button button-quiet button-small"
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  change(
                    withSecretNames(
                      entry,
                      names.filter((other) => other !== name),
                    ),
                  );
                  field.current?.focus();
                }}
              >
                Remove
              </button>
            </li>
          ))}
          <AddSecretNames
            listed={names}
            field={field}
            onAdd={(added) => {
              change(withSecretNames(entry, [...names, ...added]));
            }}
          />
        </ul>
      </fieldset>
      <WhatStaysOnGitHub place="this environment" />
    </section>
  );
}
