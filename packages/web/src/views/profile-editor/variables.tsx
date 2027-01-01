import { variableReferencesOf } from '@repotted/core';
import type { JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import type { EntryField, EntryRow } from '../../app/profile-editor/entry-edits.js';
import type { Entry } from '../../app/profile-editor/entry-forms.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import {
  asVariableName,
  deletedVariables,
  existingVariableOf,
  isSameVariable,
  nameSoundsLikeSecret,
  type KeyedVariable,
  keyedVariables,
  renamedVariable,
  type SecretCheck,
  type VariableLikeSecret,
  variablesOf,
  withVariableReferences,
  withSharedVariable,
  withVariables,
  withVariableValue,
} from '../../app/profile-editor/variables.js';
import type { ProfileListing } from '../../app/profiles/profiles.js';
import { profileName } from '../../app/repositories/repository-profiles.js';
import { dirname, resolve } from '../../engine/path.js';
import { Check } from '../layout/check.js';
import { focusFirstButtonIn } from '../layout/focus-first-button.js';
import { Link } from '../layout/link.js';
import { run } from '../layout/run.js';
import { definitionAddress, SharedDefinitionPicker, type SharedDefinitions } from '../profiles/shared-definitions.js';
import { VariableSummary } from '../profiles/variable-summary.js';
import { text, TextBox } from './entry-fields.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';
import { useWordsForOneApply } from './one-time-editing.js';

export function VariableNameNote({ name }: { readonly name: string }): JSX.Element {
  return (
    <>
      Workflows read it as <span class="mono">vars.{asVariableName(name)}</span>.
      {nameSoundsLikeSecret(name) && ' The name sounds like a secret. GitHub doesn’t hide a variable in workflow logs.'}
    </>
  );
}

export function NotASecretCheck({
  check,
  onSay,
}: {
  readonly check: SecretCheck;
  readonly onSay: (isNotSecret: boolean) => void;
}): JSX.Element {
  return <Check label="It isn’t a secret" checked={check.saidNotToBeSecret} onCheck={onSay} />;
}

/** Asks about variables that have no field of their own to ask under. */
export function VariablesLikeSecrets({
  variables,
  onSay,
}: {
  readonly variables: readonly VariableLikeSecret[];
  readonly onSay: (value: string, isSecret: boolean) => void;
}): JSX.Element | null {
  return variables.length === 0 ? null : (
    <div class="notice notice-drift variables-like-secrets">
      {variables.map((variable, index) => (
        <div key={index} role="group" aria-label={variable.name}>
          <p>
            <strong class="mono">{variable.name}</strong> {variable.problem}
          </p>
          <NotASecretCheck
            check={variable}
            onSay={(isNotSecret) => {
              onSay(variable.value, !isNotSecret);
            }}
          />
        </div>
      ))}
    </div>
  );
}

export function EntryStateChoice({
  subject,
  removeLabel,
  absent,
  whenAbsent,
  onAbsent,
}: {
  readonly subject: string;
  readonly removeLabel: string;
  readonly absent: boolean;
  readonly whenAbsent: string;
  readonly onAbsent: (absent: boolean) => void;
}): JSX.Element {
  const name = useId();
  const words = useWordsForOneApply();
  return (
    <div class="setting">
      <div
        class="segments"
        role="radiogroup"
        aria-label={`What ${words('the profile', 'this apply')} does with the ${subject}`}
      >
        {[false, true].map((removes) => (
          <label key={String(removes)}>
            <input
              type="radio"
              name={name}
              checked={absent === removes}
              onChange={() => {
                onAbsent(removes);
              }}
            />
            <span>{removes ? removeLabel : words('Manage it', 'Set it')}</span>
          </label>
        ))}
      </div>
      {absent && <p class="muted small">{whenAbsent}</p>}
    </div>
  );
}

interface VariableValueProps {
  readonly editor: ProfileEditor;
  /** The entry the variable is, or is in. */
  readonly row: EntryRow;
  readonly variable: Entry;
  readonly change: (variable: Entry) => void;
  readonly field: EntryField;
  readonly problem: string | undefined;
}

export function VariableValue({ editor, row, variable, change, field, problem }: VariableValueProps): JSX.Element {
  const value = text(variable['value']);
  const check = editor.secretCheckOf(row, value);
  return (
    <>
      <TextBox
        label="Value"
        field={field}
        mono
        multiline
        spareLines={false}
        value={value}
        problem={check?.saidNotToBeSecret === false ? check.problem : problem}
        onText={(typed) => {
          change(withVariableValue(variable, typed));
          return undefined;
        }}
      />
      {check !== undefined && (
        <div class="setting setting-secret-check">
          <NotASecretCheck
            check={check}
            onSay={(isNotSecret) => {
              run(editor.sayWhetherSecret(value, !isNotSecret));
            }}
          />
        </div>
      )}
    </>
  );
}

function TypedVariable({
  editor,
  row,
  index,
  variable,
  startsOpen,
  problemIn,
  onChange,
  onRemove,
}: {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly index: number;
  readonly variable: Entry;
  readonly startsOpen: boolean;
  readonly problemIn: (field: EntryField) => string | undefined;
  readonly onChange: (variable: Entry) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const [opened, setOpened] = useState(startsOpen);
  const form = useRef<HTMLDivElement>(null);
  const valueBeforeRemoving = useRef<unknown>(undefined);
  // Which one it is stays as it was when its row came, whatever names its own passes through as it is typed.
  const existing = useRef(editor.startsFromGitHub ? existingVariableOf(variable, variablesOf(row.saved)) : undefined);
  const was = existing.current;
  const isChanged =
    was !== undefined && (!isSameVariable(was['name'], variable['name']) || was['value'] !== variable['value']);
  const name = text(variable['name']);
  const absent = variable['absent'] === true;
  const nameProblem = problemIn(`variable-${index}-name`);
  const valueProblem = problemIn(`variable-${index}-value`);
  // With a problem it stays open, so its field is there to go to.
  const open = opened || nameProblem !== undefined || valueProblem !== undefined;
  useEffect(() => {
    if (startsOpen) {
      form.current?.querySelector<HTMLElement>('.field')?.focus();
    }
  }, []);
  return (
    <li class="variable-row">
      <div class="selectable-row entry-row">
        <button
          class="row"
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpened(!open);
          }}
        >
          <VariableSummary
            name={name === '' ? 'New variable' : name}
            value={absent ? 'Removed from the environment.' : text(variable['value'])}
          />
          {!editor.startsFromGitHub ? (
            <span class="muted small">Only here</span>
          ) : was === undefined ? (
            <span class="pill pill-new">New</span>
          ) : (
            isChanged && <span class="pill pill-drift">Changed</span>
          )}
        </button>
        {isChanged && (
          <button
            class="button button-quiet button-small"
            type="button"
            aria-label={`Reset ${name}`}
            onClick={(event) => {
              focusFirstButtonIn(event.currentTarget.closest('li'));
              onChange(was);
            }}
          >
            Reset
          </button>
        )}
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`${was === undefined ? 'Remove' : 'Delete'} ${name === '' ? 'new variable' : name}`}
          onClick={onRemove}
        >
          {was === undefined ? 'Remove' : 'Delete'}
        </button>
      </div>
      {open && (
        <div class="variable-fields" ref={form}>
          <TextBox
            label="Name"
            field={`variable-${index}-name`}
            mono
            uppercase
            value={name}
            problem={nameProblem}
            note={
              name.trim() === '' ? undefined : (
                <>
                  {was !== undefined &&
                    !isSameVariable(was['name'], name) &&
                    `Renamed. On GitHub now: ${text(was['name'])}. `}
                  <VariableNameNote name={name} />
                </>
              )
            }
            onText={(typed) => {
              setOpened(true);
              onChange(renamedVariable(variable, asVariableName(typed), was));
              return undefined;
            }}
          />
          {!absent && (
            <VariableValue
              editor={editor}
              row={row}
              variable={variable}
              change={(next) => {
                setOpened(true);
                onChange(next);
              }}
              field={`variable-${index}-value`}
              problem={valueProblem}
            />
          )}
          {!editor.startsFromGitHub && (
            <EntryStateChoice
              subject="variable"
              removeLabel="Remove it from the environment"
              absent={absent}
              whenAbsent="Applying deletes it from the environment on GitHub."
              onAbsent={(removes) => {
                setOpened(true);
                if (removes) {
                  valueBeforeRemoving.current = variable['value'];
                  onChange({ name, absent: true });
                } else {
                  const value = valueBeforeRemoving.current;
                  onChange(value === undefined ? { name } : { name, value });
                }
              }}
            />
          )}
        </div>
      )}
    </li>
  );
}

function LinkedVariable({
  reference,
  listing,
  typedInstead,
  shared,
  onRemove,
}: {
  readonly reference: string;
  /** Undefined for one that isn't in the library, as one an import brings with it. */
  readonly listing: ProfileListing | undefined;
  /** The variable of the same name typed in the environment. */
  readonly typedInstead: Entry | undefined;
  readonly shared: SharedDefinitions;
  readonly onRemove: () => void;
}): JSX.Element {
  const name = listing?.variable?.name ?? listing?.name ?? profileName(reference);
  const summary = (
    <>
      <VariableSummary name={name} value={listing?.variable?.value ?? ''} struck={typedInstead !== undefined} />
      <span class="pill">Shared</span>
    </>
  );
  return (
    <li class="variable-row">
      <div class="selectable-row entry-row">
        {listing === undefined ? (
          <div class="row">{summary}</div>
        ) : (
          <Link class="row" router={shared.router} to={definitionAddress(shared.profiles, listing)}>
            {summary}
          </Link>
        )}
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Remove shared ${name}`}
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
      {typedInstead !== undefined && (
        <p class="variable-overridden muted small">
          {typedInstead['absent'] === true
            ? 'The variable is deleted from the environment instead, as set here.'
            : 'The value typed here is used instead of the shared one.'}
        </p>
      )}
    </li>
  );
}

/** The variables an environment holds, typed in it or linked from the library. */
export function EnvironmentVariables({
  editor,
  row,
  entry,
  change,
  problemIn,
  shared,
}: {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly entry: Entry;
  readonly change: (entry: Entry) => void;
  readonly problemIn: (field: EntryField) => string | undefined;
  readonly shared: SharedDefinitions;
}): JSX.Element {
  const [addedAt, setAddedAt] = useState<number | undefined>(undefined);
  const newButton = useRef<HTMLButtonElement>(null);
  const missingPermissions = editor.environmentPartMissingPermissions.value.variables;
  const typed = variablesOf(entry);
  const existing = editor.startsFromGitHub ? variablesOf(row.saved) : [];
  const deleted = deletedVariables(existing, typed);
  const references = variableReferencesOf(entry);
  const folder = dirname(editor.file);
  const listingOf = (reference: string): ProfileListing | undefined =>
    shared.profiles.definitions.value.find((listing) => listing.file === resolve(folder, reference));
  const rows = useRef<readonly KeyedVariable[]>([]);
  rows.current = keyedVariables(typed, rows.current);
  // The button that removed a row goes with it.
  const afterRemoving = (next: Entry): void => {
    setAddedAt(undefined);
    change(next);
    newButton.current?.focus();
  };
  return (
    <section class="settings-group" aria-label="Variables">
      <div>
        <h2>Variables</h2>
        <p class="muted small">
          Jobs that use this environment get these. They win over the repository's variable of the same name.
        </p>
      </div>
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      <fieldset class="environment-part" disabled={missingPermissions.length > 0}>
        <legend class="visually-hidden">Variables of the environment</legend>
        {references.length + typed.length + deleted.length > 0 && (
          <ul class="rows">
            {references.map((reference, at) => {
              const listing = listingOf(reference);
              return (
                <LinkedVariable
                  key={reference}
                  reference={reference}
                  listing={listing}
                  typedInstead={typed.find((own) => isSameVariable(own['name'], listing?.variable?.name))}
                  shared={shared}
                  onRemove={() => {
                    afterRemoving(
                      withVariableReferences(
                        entry,
                        references.filter((_, other) => other !== at),
                      ),
                    );
                  }}
                />
              );
            })}
            {rows.current.map(({ key, variable }, index) => (
              <TypedVariable
                key={key}
                editor={editor}
                row={row}
                index={index}
                variable={variable}
                startsOpen={index === addedAt}
                problemIn={problemIn}
                onChange={(next) => {
                  change(
                    withVariables(
                      entry,
                      typed.map((item, at) => (at === index ? next : item)),
                    ),
                  );
                }}
                onRemove={() => {
                  afterRemoving(
                    withVariables(
                      entry,
                      typed.filter((_, at) => at !== index),
                    ),
                  );
                }}
              />
            ))}
            {deleted.map((variable) => (
              <li key={`deleted ${text(variable['name'])}`} class="variable-row">
                <div class="selectable-row entry-row">
                  <div class="row">
                    <VariableSummary name={text(variable['name'])} value={text(variable['value'])} struck />
                    <span class="pill pill-remove">Deleted</span>
                  </div>
                  <button
                    class="button button-quiet button-small"
                    type="button"
                    aria-label={`Put it back: ${text(variable['name'])}`}
                    onClick={() => {
                      afterRemoving(
                        withVariables(entry, [
                          ...existing.flatMap((item) =>
                            item === variable
                              ? [item]
                              : typed.filter((other) => existingVariableOf(other, [item]) !== undefined),
                          ),
                          ...typed.filter((other) => existingVariableOf(other, existing) === undefined),
                        ]),
                      );
                    }}
                  >
                    Put it back
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <SharedDefinitionPicker
          section="variables"
          profiles={shared.profiles}
          folder={folder}
          named={references}
          onPick={({ variable: shared }, reference) => {
            if (editor.startsFromGitHub) {
              if (shared !== undefined) {
                run(editor.sayWhetherSecret(shared.value, false));
                change(withSharedVariable(entry, shared));
              }
              return;
            }
            change(withVariableReferences(entry, [...references, reference]));
          }}
        />
        <button
          class="button"
          type="button"
          ref={newButton}
          onClick={() => {
            setAddedAt(typed.length);
            change(withVariables(entry, [...typed, { name: '' }]));
          }}
        >
          New variable here
        </button>
      </fieldset>
      {!editor.startsFromGitHub && (
        <p class="muted small">Other variables in this environment on GitHub stay as they are.</p>
      )}
    </section>
  );
}
