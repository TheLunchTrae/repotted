import { type ConfigurationProblem, isDeepEqual, permissionsInProse } from '@repotted/core';
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';

import { sectionTitles } from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';
import { entryLists, type SaveMode } from '../../app/profile-editor/entry-edits.js';
import {
  brokenVariableLinkIn,
  type ChoiceToConfirm,
  type EditorPlace,
  type ProfileEditor,
  type SettingFilter,
  type SettingRow,
} from '../../app/profile-editor/profile-editor.js';
import { type SettingField, textFor } from '../../app/profile-editor/setting-fields.js';
import { BarActions } from '../layout/action-bar.js';
import { FormDialog } from '../layout/form-dialog.js';
import { land } from '../layout/land.js';
import { run } from '../layout/run.js';
import { useModal } from '../layout/shell.js';
import { TextList } from '../layout/text-list.js';
import { BarActionHelp, Tooltip } from '../layout/tooltip.js';
import { SharedDefinition, type SharedDefinitions } from '../profiles/shared-definitions.js';
import { ActionSearchBox } from './action-search.js';
import { BatchActions, stopManagingLabels, useBatchUndoConfirmation } from './batch-actions.js';
import { ChangedEntries } from './changed-entries.js';
import { describeValue } from './describe-value.js';
import { Entries, type EntryGoTo } from './entries.js';
import { InvalidProfile } from './invalid-profile.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';
import { ChangesOneApply } from './one-time-editing.js';
import { PatternChecks } from './pattern-checks.js';
import { SavePreviewDialog } from './save-preview.js';
import { SaveProblems } from './save-problems.js';
import { SecretNames } from './secret-names.js';
import { VariablesLikeSecrets } from './variables.js';
import { asSentence, WhatWasNotRead } from './what-was-not-read.js';

function cannotBeChanged({ greyedOutOnGitHubWhile, missingPermissions, reasonNotRead }: SettingRow): boolean {
  return greyedOutOnGitHubWhile !== undefined || missingPermissions.length > 0 || reasonNotRead !== undefined;
}

/** For a setting of one apply that is laid over what the repository has. */
function stateOverGitHub(editor: ProfileEditor, row: SettingRow): string {
  const { field, value, applied, reasonNotRead } = row;
  if (reasonNotRead !== undefined) {
    return asSentence(reasonNotRead);
  }
  const now =
    applied === undefined
      ? editor.whyNotReported(field) === undefined
        ? 'not set'
        : 'not reported'
      : describeValue(field, applied);
  if (editor.isSettingChanged(row)) {
    return `Changed. On GitHub now: ${now}.`;
  }
  return value === undefined
    ? applied === undefined
      ? asSentence(editor.whyNotReported(field) ?? 'Not set on GitHub')
      : `This apply clears it. On GitHub now: ${now}.`
    : '';
}

function Control({ row, editor }: { readonly row: SettingRow; readonly editor: ProfileEditor }): JSX.Element {
  const { field, value, typedTextProblem: invalid, textBeingTyped: text } = row;
  const id = `setting-${field.path.join('-')}`;
  if (field.kind === 'choice') {
    return (
      <div
        class="segments"
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-invalid={invalid !== undefined}
        aria-describedby={invalid === undefined ? undefined : `${id}-problem`}
      >
        {row.optionsOffered.map((option) => (
          <label key={option.label}>
            <input
              type="radio"
              name={id}
              checked={isDeepEqual(option.value, value)}
              disabled={cannotBeChanged(row)}
              onChange={(event) => {
                // The browser checks the option at once; it stays as it was while the choice waits for a yes.
                event.currentTarget.checked = isDeepEqual(option.value, value);
                run(editor.choose(field, option.value));
              }}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    );
  }
  const typed = (text: string): void => {
    run(editor.type(field, text));
  };
  if (field.kind === 'list') {
    return (
      <textarea
        id={id}
        class="field field-lines mono"
        rows={Math.max(3, Array.isArray(value) ? value.length + 1 : 3)}
        aria-labelledby={`${id}-label`}
        aria-invalid={invalid !== undefined}
        aria-describedby={invalid === undefined ? undefined : `${id}-problem`}
        disabled={cannotBeChanged(row)}
        value={text ?? (Array.isArray(value) ? value.join('\n') : '')}
        onInput={(event) => {
          typed(event.currentTarget.value);
        }}
        onBlur={() => {
          editor.settle(field);
        }}
      />
    );
  }
  return (
    <input
      id={id}
      class={field.kind === 'number' ? 'field field-number' : 'field'}
      inputMode={field.kind === 'number' ? 'numeric' : undefined}
      aria-labelledby={`${id}-label`}
      aria-invalid={invalid !== undefined}
      aria-describedby={invalid === undefined ? undefined : `${id}-problem`}
      disabled={cannotBeChanged(row)}
      placeholder={
        editor.startsFromGitHub
          ? 'Empty'
          : value === undefined
            ? editor.changesOneApply
              ? 'Not changed'
              : 'Not managed'
            : undefined
      }
      value={text ?? (typeof value === 'string' || typeof value === 'number' ? String(value) : '')}
      onInput={(event) => {
        typed(event.currentTarget.value);
      }}
      onBlur={() => {
        editor.settle(field);
      }}
    />
  );
}

function valueInSentence(field: SettingField, value: unknown): string {
  const named = describeValue(field, value);
  return named === 'On' || named === 'Off' ? named.toLowerCase() : `“${named}”`;
}

function ChoiceConfirmation({
  choice,
  editor,
}: {
  readonly choice: ChoiceToConfirm;
  readonly editor: ProfileEditor;
}): JSX.Element {
  const headingId = useId();
  const { field, value, turnsOff } = choice;
  const removes = editor.canHoldDrafts;
  const skippedBy = editor.ownSettingsOf === undefined ? 'this apply' : 'an apply';
  return (
    <div class="notice notice-drift choice-confirmation" role="alert" aria-labelledby={headingId}>
      <strong id={headingId}>
        {removes ? 'Remove' : 'Skip'} {counted(turnsOff.length, 'setting')}?
      </strong>
      <p class="small">
        GitHub ignores {turnsOff.length === 1 ? 'it' : 'these'} while {field.label} is {valueInSentence(field, value)},
        so {removes ? 'saving removes them from this profile' : `${skippedBy} skips them`}:
      </p>
      <ul class="small">
        {turnsOff.map((other) => (
          <li key={other.key}>{other.label}</li>
        ))}
      </ul>
      <div class="notice-actions">
        <button
          class="button button-small button-danger"
          type="button"
          onClick={() => {
            run(editor.confirmChoice());
          }}
        >
          {removes ? 'Remove' : 'Skip'}
        </button>
        <button
          class="button button-small"
          type="button"
          onClick={() => {
            editor.cancelChoice();
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function Setting({ row, editor }: { readonly row: SettingRow; readonly editor: ProfileEditor }): JSX.Element {
  const { field } = row;
  const id = `setting-${field.path.join('-')}`;
  const managed = row.value !== undefined;
  const here = editor.placeInProse;
  const stopManaging = stopManagingLabels(editor);
  const listsPatterns = field.path.join('.') === editor.patternsPath;
  return (
    <div
      class={`setting${field.indentedUnderPreviousSetting ? ' setting-nested' : ''}${row.typedTextProblem !== undefined ? ' setting-problem' : editor.isSettingChanged(row) ? ' setting-unsaved' : ''}${row.turnedOffByChoiceToConfirm ? ' setting-turning-off' : ''}`}
    >
      <div class="setting-head">
        <div class="setting-text">
          <span>
            <strong id={`${id}-label`}>{field.label}</strong>
            {field.tooltip !== undefined && <Tooltip about={field.label} text={field.tooltip} />}
            {row.valueShownIsFromDraft && <span class="pill pill-draft">Draft</span>}
            {row.ownerTag !== undefined && <span class="pill pill-owner">{row.ownerTag} only</span>}
          </span>
          <span class="muted small">
            {row.valueShownIsFromDraft ? (
              `In the draft${managed ? '' : ': not managed'}. Applies now: ${describeValue(field, row.applied)}.`
            ) : editor.startsFromGitHub ? (
              stateOverGitHub(editor, row)
            ) : !managed ? (
              editor.changesOneApply ? (
                'Not changed: GitHub keeps what it has.'
              ) : editor.ownSettingsOf === undefined ? (
                'Not managed: each repository keeps its own.'
              ) : (
                'Not managed: GitHub keeps what it has.'
              )
            ) : editor.changesOneApply && editor.isSettingChanged(row) ? (
              'Changed in this apply.'
            ) : row.source === 'here' ? (
              `Set in ${here}.`
            ) : row.source === undefined ? (
              `Set in ${here}, not saved yet.`
            ) : (
              <>
                From <span class="mono">{row.source}</span>.
              </>
            )}
            {row.unsaved && managed && row.source !== undefined && !editor.changesOneApply && ' Not saved yet.'}
            {row.greyedOutOnGitHubWhile !== undefined &&
              ` Off on GitHub with ${row.greyedOutOnGitHubWhile.field.label} set to ${describeValue(row.greyedOutOnGitHubWhile.field, row.greyedOutOnGitHubWhile.value)}.`}
            {row.missingPermissionsItsGroupAndSectionDoNotName.length > 0 &&
              ` Needs the ${permissionsInProse(row.missingPermissionsItsGroupAndSectionDoNotName)}.`}
          </span>
        </div>
        <Control row={row} editor={editor} />
        <div class="setting-actions">
          {row.unsaved || row.textBeingTyped !== undefined ? (
            <button
              class="button button-quiet button-small"
              type="button"
              aria-label={`Reset ${field.label}`}
              onClick={() => {
                run(editor.reset(field));
              }}
            >
              Reset
            </button>
          ) : (
            row.source === 'here' &&
            !editor.startsFromGitHub && (
              <button
                class="button button-quiet button-small"
                type="button"
                aria-label={`${stopManaging.one}: ${field.label}`}
                onClick={() => {
                  run(editor.set(field, undefined));
                }}
              >
                {stopManaging.one}
              </button>
            )
          )}
        </div>
      </div>
      {row.typedTextProblem !== undefined && (
        <p id={`${id}-problem`} class="problem small" role="alert">
          {row.typedTextProblem}
        </p>
      )}
      {row.hiddenWithTextThatCannotBeSaved.map((hidden) => (
        <p key={hidden.key} class="problem small">
          {hidden.label}, hidden while this is {describeValue(field, row.value)}, has text that can't be saved.{' '}
          <button
            class="link link-in-text"
            type="button"
            aria-label={`Reset ${hidden.label}`}
            onClick={() => {
              run(editor.reset(hidden));
            }}
          >
            Reset it
          </button>
        </p>
      ))}
      {row.choiceToConfirm !== undefined && <ChoiceConfirmation choice={row.choiceToConfirm} editor={editor} />}
      {row.turnsOff.length > 0 && (
        <div class="small turns-off">
          <p>
            {editor.canHoldDrafts
              ? 'Saving removes'
              : editor.ownSettingsOf === undefined
                ? 'This apply skips'
                : 'An apply skips'}{' '}
            {counted(row.turnsOff.length, 'setting')} GitHub ignores while this is {valueInSentence(field, row.value)}:
          </p>
          <ul>
            {row.turnsOff.map((other) => (
              <li key={other.key}>{other.label}</li>
            ))}
          </ul>
          {row.unsaved && (
            <p>
              <button
                class="link"
                type="button"
                aria-label={`Undo the change to ${field.label}`}
                onClick={() => {
                  run(editor.reset(field));
                }}
              >
                Undo
              </button>
            </p>
          )}
        </div>
      )}
      {field.note !== undefined && <p class="muted small">{textFor(field.note, editor)}</p>}
      {editor.ownSettingsOf !== undefined && field.key === 'selected_actions.patterns_allowed' && (
        <p class="muted small">
          A list set here replaces the one its profiles set. To keep theirs and add to it, use Added action patterns.
        </p>
      )}
      {listsPatterns && editor.patterns !== undefined && <PatternChecks checks={editor.patterns} />}
      {listsPatterns &&
        row.missingPermissions.length === 0 &&
        row.greyedOutOnGitHubWhile === undefined &&
        editor.patternsMatchingNothing.value > 0 && (
          <div class="batch-row">
            <BatchActions
              editor={editor}
              scope="patterns"
              actions={[
                {
                  label: 'Remove those matching nothing',
                  count: editor.patternsMatchingNothing.value,
                  counted: editor.patternsMatchingNothing.value === 1 ? 'pattern' : 'patterns',
                  act: () => editor.removePatternsMatchingNothing(),
                },
              ]}
            />
          </div>
        )}
      {listsPatterns && editor.actionSearch !== undefined && row.missingPermissions.length === 0 && (
        <ActionSearchBox editor={editor} search={editor.actionSearch} />
      )}
    </div>
  );
}

export interface EditorSaving {
  readonly save: (mode?: SaveMode) => Promise<void>;
  readonly discardDraft: () => Promise<void>;
  readonly onGitHub: boolean;
  readonly saveLabel?: string;
  /** For a file Repotted is adding, such as an import: saving adds it, so it needs no change first. */
  readonly newFile?: boolean;
  readonly extraBarActions?: ComponentChildren;
  readonly primaryActionInsteadOfSave?: ComponentChildren;
}

interface DraftProps {
  readonly editor: ProfileEditor;
  readonly saving: EditorSaving;
}

function DiscardDraft({ saving, onClose }: Pick<DraftProps, 'saving'> & { readonly onClose: () => void }): JSX.Element {
  const dialog = useModal();
  return (
    <FormDialog
      dialog={dialog}
      heading="Discard the draft?"
      startsOn="cancel"
      cancelLabel="Keep it"
      submitLabel="Discard draft"
      isDestructive
      onSubmit={() => {
        run(saving.discardDraft());
      }}
      onClose={onClose}
    >
      <p>
        The profile goes back to what applies now. The changes in the draft can't be brought back
        {saving.onGitHub ? ", except from the repository's history" : ''}.
      </p>
    </FormDialog>
  );
}

function DraftBanner({ editor, saving }: DraftProps): JSX.Element | null {
  const [discarding, setDiscarding] = useState(false);
  const count = editor.draftCount.value;
  const warnings = editor.savedWarnings.value;
  if (count === 0) {
    return warnings.length === 0 ? null : (
      <div class="notice notice-drift">
        <TextList items={warnings} />
      </div>
    );
  }
  return (
    <div class="notice notice-drift">
      <p role="status">
        <strong>{count === 1 ? 'Draft: 1 change.' : `Draft: ${count} changes.`}</strong>{' '}
        {count === 1 ? "It doesn't" : "They don't"} apply yet: a plan leaves {count === 1 ? 'it' : 'them'} out until you
        save.
      </p>
      {warnings.length > 0 && <TextList items={warnings} />}
      <div class="notice-actions">
        <button
          class="button button-small"
          type="button"
          disabled={!editor.canDiscardDraft.value}
          aria-describedby={editor.dirty.value ? 'discard-hint' : undefined}
          onClick={() => {
            setDiscarding(true);
          }}
        >
          Discard draft
        </button>
        {editor.dirty.value && (
          <span class="small" id="discard-hint">
            Save or reset your changes to discard the draft.
          </span>
        )}
      </div>
      {discarding && (
        <DiscardDraft
          saving={saving}
          onClose={() => {
            setDiscarding(false);
          }}
        />
      )}
    </div>
  );
}

function configurationNoticeId(editor: ProfileEditor, problem: ConfigurationProblem): string {
  return `configuration-${String(editor.configurationProblems.value.indexOf(problem))}`;
}

function barStatus(editor: ProfileEditor, saving: EditorSaving): string {
  if (editor.saving.value && !editor.changesOneApply) {
    return 'Saving…';
  }
  const problems = editor.problemsBlockingSave.value.length;
  if (editor.dirty.value && problems > 0) {
    return `${problems === 1 ? 'One thing holds' : `${problems} things hold`} the ${editor.changesOneApply ? 'review' : 'save'} back.`;
  }
  if (editor.changesOneApply) {
    return editor.startsFromGitHub && editor.changeCount.value > 0
      ? `${counted(editor.changeCount.value, 'change')}.`
      : editor.holdsChanges.value
        ? 'Nothing is written to GitHub until you review and apply.'
        : 'Nothing is changed yet.';
  }
  if (editor.dirty.value) {
    return editor.draftProblem.value ?? 'You have changes that are not saved.';
  }
  if (saving.newFile === true) {
    return 'Not saved yet.';
  }
  if (editor.unknownFields.value.length > 0) {
    return 'Unrecognized keys will be removed when you save.';
  }
  return editor.draftCount.value > 0
    ? 'Everything is saved, some of it as a draft. Save applies the draft.'
    : 'Everything is saved.';
}

interface FilterChoice {
  readonly filter: SettingFilter | undefined;
  readonly name: string;
}

function filterChoices(editor: ProfileEditor): readonly FilterChoice[] {
  const all: FilterChoice = { filter: undefined, name: 'All' };
  if (editor.changesOneApply) {
    const count = editor.changeCount.value;
    return [all, { filter: 'changed', name: count === 0 ? 'Changed' : `Changed (${count})` }];
  }
  return [
    all,
    { filter: 'managed', name: 'Managed' },
    { filter: 'unsaved', name: 'Not saved yet' },
    ...(editor.draftCount.value > 0 || editor.filter.value === 'drafts'
      ? [{ filter: 'drafts', name: 'Drafts' } as const]
      : []),
  ];
}

interface ProfileSettingsProps {
  readonly name: string;
  readonly editor: ProfileEditor;
  readonly saving: EditorSaving;
  /** Whether what makes the profile invalid is also listed over the settings, with links to each place. */
  readonly listsConfigurationProblems?: boolean;
  readonly sharedDefinitions: SharedDefinitions;
  /** A place to go to, as when a link outside the editor names one; each new object is gone to. */
  readonly landOn?: EditorPlace | undefined;
  /** Once the editor has gone to `landOn`, so the owner lets go of it and a later editor doesn't go there again. */
  readonly onLanded?: (() => void) | undefined;
}

export function ProfileSettings({
  name,
  editor,
  saving,
  listsConfigurationProblems = false,
  sharedDefinitions,
  landOn,
  onLanded,
}: ProfileSettingsProps): JSX.Element {
  const filterGroup = useId();
  const [savingChanges, saveChanges] = usePendingAction();
  const [savingDraft, saveDraft] = usePendingAction();
  const saveWithFeedback = async (mode?: Parameters<EditorSaving['save']>[0]): Promise<void> => {
    await (mode === 'draft' ? saveDraft(() => saving.save(mode)) : saveChanges(() => saving.save(mode)));
  };
  const sections = editor.sections.value;
  const supportedLists = entryLists.filter(
    (list) => editor.definitionSection.value === undefined || list === editor.definitionSection.value,
  );
  const [tab, setTab] = useState(sections[0]?.section.section ?? supportedLists[0] ?? '');
  const entries = editor.entries.value;
  const list = supportedLists.find((item) => item === tab);
  const shown = list === undefined ? (sections.find((item) => item.section.section === tab) ?? sections[0]) : undefined;
  const problemCounts = editor.problemCountByTab.value;
  const tabNames = [
    ...sections.map(({ section, groups }) => ({
      id: section.section,
      name: section.name,
      changed:
        groups.some((group) =>
          group.rows.some((row) => editor.isSettingChanged(row) || row.typedTextProblem !== undefined),
        ) || editor.reusableDefinitions.value.some((definition) => definition.section === section.section),
      drafted: groups.some((group) => group.rows.some((row) => row.valueShownIsFromDraft)),
    })),
    ...supportedLists.map((item) => ({
      id: item,
      name: sectionTitles[item],
      changed:
        entries[item].some((row) => editor.isEntryChanged(row)) ||
        editor.reusableDefinitions.value.some((definition) => definition.section === item),
      drafted: entries[item].some((row) => row.inDraft !== undefined),
    })),
  ];
  const current = list ?? shown?.section.section ?? '';
  const sharedDefinition = <SharedDefinition section={current} editor={editor} {...sharedDefinitions} />;
  const [entryGoTo, setEntryGoTo] = useState<EntryGoTo | undefined>(undefined);
  const [placeToLand, setPlaceToLand] = useState<
    { readonly id: string; readonly marks: string; readonly orElseTab?: string } | undefined
  >(undefined);
  // The place shows once its tab does, so it takes the keyboard after that render.
  useEffect(() => {
    if (placeToLand === undefined) {
      return;
    }
    // A place the editor doesn't draw, as a setting the profile's owner type lacks, falls back to its tab.
    const element =
      document.getElementById(placeToLand.id) ??
      (placeToLand.orElseTab === undefined ? null : document.getElementById(`tab-${placeToLand.orElseTab}`));
    const marked = element?.closest<HTMLElement>(placeToLand.marks) ?? element;
    if (element !== null && marked !== null) {
      // A choice's radio group has no id of its own, so its chosen option, or else its first, takes the keyboard.
      const target = element.matches('input, select, textarea, button')
        ? element
        : (marked.querySelector<HTMLElement>('input:checked:enabled') ??
          marked.querySelector<HTMLElement>('input:enabled, select:enabled, textarea:enabled') ??
          marked);
      // A place with nothing to type in or choose, as a setting turned off on GitHub, takes the keyboard itself.
      if (target === marked && !marked.hasAttribute('tabindex')) {
        marked.tabIndex = -1;
      }
      land(target, marked);
    }
    setPlaceToLand(undefined);
  }, [placeToLand]);
  const showTab = (id: string): void => {
    run(editor.addTypedSecretNames());
    setEntryGoTo(undefined);
    setTab(id);
  };
  const goTo = (place: EditorPlace): void => {
    if (place.kind === 'configuration') {
      setPlaceToLand({ id: configurationNoticeId(editor, place.problem), marks: '.notice' });
      return;
    }
    editor.clearFilters();
    if (!tabNames.some((item) => item.id === place.tab)) {
      setEntryGoTo(undefined);
      return;
    }
    showTab(place.tab);
    if (place.kind === 'setting') {
      setPlaceToLand({
        id: `setting-${place.field.path.join('-')}-label`,
        marks: '.setting, .tab',
        orElseTab: place.tab,
      });
    } else if (place.kind === 'entry') {
      setEntryGoTo({ list: place.tab, rowKey: place.row.key, field: place.field });
    } else {
      setPlaceToLand({ id: `tab-${place.tab}`, marks: '.tab' });
    }
  };
  useEffect(() => {
    if (landOn !== undefined) {
      goTo(landOn);
      onLanded?.();
    }
  }, [landOn]);
  const settingsUrl = editor.installationSettingsUrl.value;
  const filtering = editor.definitionSection.value === undefined && editor.filtering.value;
  const preview = editor.preview.value;
  const search = useRef<HTMLInputElement>(null);
  useBatchUndoConfirmation(editor);
  const saveError = editor.saveError.value;
  const blocking = editor.problemsBlockingSave.value.length > 0;
  const tabs = useRef<HTMLDivElement>(null);
  // The arrow keys move between tabs, as in a tab list, and only the shown tab is a Tab stop.
  const move = (event: KeyboardEvent, index: number): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = tabNames[(index + step + tabNames.length) % tabNames.length];
    if (step !== 0 && next !== undefined) {
      event.preventDefault();
      showTab(next.id);
      tabs.current?.querySelector<HTMLElement>(`#tab-${next.id}`)?.focus();
    }
  };
  const save = (
    <PendingButton
      pending={savingChanges}
      class="button button-primary"
      type="button"
      disabled={!(saving.newFile === true ? editor.canSaveNewFile.value : editor.canSave.value)}
      onClick={() => {
        run(saveWithFeedback());
      }}
    >
      {saving.saveLabel ?? 'Save'}
    </PendingButton>
  );
  return (
    <ChangesOneApply.Provider value={editor.changesOneApply}>
      {listsConfigurationProblems && editor.configurationProblems.value.length > 0 && (
        <InvalidProfile editor={editor} onGoTo={goTo} />
      )}
      <DraftBanner editor={editor} saving={saving} />
      <VariablesLikeSecrets
        variables={editor.variablesBesideLikeSecrets.value}
        onSay={(value, isSecret) => {
          run(editor.sayWhetherSecret(value, isSecret));
        }}
      />
      {editor.problemsBlockingSave.value.map((problem) => {
        const place = problem.place;
        if (place.kind !== 'configuration') {
          return null;
        }
        return (
          <div
            key={problem.key}
            id={configurationNoticeId(editor, place.problem)}
            class="notice"
            role="alert"
            tabIndex={-1}
          >
            <strong>{problem.name}</strong>
            <p class="problem">{problem.message}</p>
            {place.problem.file === editor.file ? (
              <button
                class="button button-small"
                type="button"
                disabled={editor.saving.value}
                onClick={() => {
                  run(editor.removeInvalidConfiguration(place.problem));
                }}
              >
                {brokenVariableLinkIn(place.problem) === undefined
                  ? 'Remove invalid configuration'
                  : 'Take out this link'}
              </button>
            ) : (
              <p class="muted small">Open {problem.where} to correct this configuration.</p>
            )}
          </div>
        );
      })}
      <WhatWasNotRead warnings={editor.notRead.value} />
      {editor.definitionSection.value === undefined && (
        <div class="filters" role="search" aria-label="Settings">
          <input
            class="field"
            type="search"
            ref={search}
            placeholder="Find a setting"
            aria-label="Find a setting"
            value={editor.query.value}
            onInput={(event) => {
              run(editor.addTypedSecretNames());
              editor.search(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                editor.search('');
              }
            }}
          />
          <div class="segments" role="radiogroup" aria-label="Show">
            {filterChoices(editor).map(({ filter, name }) => (
              <label key={filter ?? 'all'}>
                <input
                  type="radio"
                  name={filterGroup}
                  checked={editor.filter.value === filter}
                  onChange={() => {
                    run(editor.addTypedSecretNames());
                    editor.showOnly(filter);
                  }}
                />
                <span>{name}</span>
              </label>
            ))}
          </div>
          {filtering && (
            <button
              class="button button-quiet button-small"
              type="button"
              onClick={() => {
                editor.clearFilters();
                search.current?.focus();
              }}
            >
              Show every setting
            </button>
          )}
          {/* The message is there before it has anything to say, so a screen reader announces what it comes to say. */}
          <p class={filtering ? 'muted small' : 'visually-hidden'} role="status">
            {filtering ? editor.foundSummary.value : ''}
          </p>
        </div>
      )}
      {editor.definitionSection.value === undefined && editor.settingsHiddenForOwnerTypeCount.value > 0 && (
        <p class="muted small">
          {editor.settingsHiddenForOwnerTypeCount.value === 1
            ? '1 setting that only organizations have is hidden.'
            : `${editor.settingsHiddenForOwnerTypeCount.value} settings that only organizations have are hidden.`}
        </p>
      )}
      {filtering &&
        editor.changedEntriesFound.value.length === 0 &&
        (editor.foundBatch.value.namedHere > 0 || editor.foundBatch.value.unsaved > 0) && (
          <div class="batch-row found-batch">
            <BatchActions
              editor={editor}
              scope="found"
              actions={[
                {
                  label: 'Reset all',
                  count: editor.foundBatch.value.unsaved,
                  counted: editor.foundBatch.value.unsaved === 1 ? 'setting' : 'settings',
                  act: () => editor.resetAllFound(),
                },
                {
                  label: stopManagingLabels(editor).all,
                  count: editor.foundBatch.value.namedHere,
                  counted: editor.foundBatch.value.namedHere === 1 ? 'setting' : 'settings',
                  act: () => editor.removeAllFound(),
                },
              ]}
            />
          </div>
        )}
      {filtering && (
        <div class="groups">
          {editor.found.value.map(({ tab: name, group, rows, missingPermissions }) => (
            <section key={`${name} ${group.title}`} class="settings-group" aria-label={`${name}: ${group.title}`}>
              <div>
                <h2>
                  <span class="muted">{name}</span> {group.title}
                </h2>
                <p class="muted small">{textFor(group.description, editor)}</p>
              </div>
              {missingPermissions.length > 0 && (
                <MissingPermissionsNote permissions={missingPermissions} settingsUrl={settingsUrl} />
              )}
              <div class="settings">
                {rows.map((row) => (
                  <Setting key={row.field.key} row={row} editor={editor} />
                ))}
              </div>
            </section>
          ))}
          <ChangedEntries editor={editor} onOpen={goTo} />
        </div>
      )}
      {!filtering && (
        <>
          <div class="tabs" role="tablist" aria-label="Settings" ref={tabs}>
            {tabNames.map(({ id, name, changed, drafted }, index) => {
              const problemCount = problemCounts.get(id) ?? 0;
              return (
                <button
                  key={id}
                  class="tab"
                  type="button"
                  role="tab"
                  id={`tab-${id}`}
                  aria-selected={current === id}
                  aria-controls="settings-panel"
                  tabIndex={current === id ? 0 : -1}
                  onClick={() => {
                    showTab(id);
                  }}
                  onKeyDown={(event) => {
                    move(event, index);
                  }}
                >
                  {name}
                  {drafted && <span class="pill pill-draft">Draft</span>}
                  {problemCount > 0 ? (
                    <>
                      <span class="tab-problems" aria-hidden="true">
                        {problemCount}
                      </span>
                      <span class="visually-hidden">, {problemCount} to fix</span>
                    </>
                  ) : (
                    changed && (
                      <>
                        <span class="dot" aria-hidden="true" />
                        <span class="visually-hidden">{editor.changesOneApply ? ', changed' : ', not saved yet'}</span>
                      </>
                    )
                  )}
                </button>
              );
            })}
          </div>
          {shown !== undefined && (
            <div id="settings-panel" class="groups" role="tabpanel" aria-labelledby={`tab-${shown.section.section}`}>
              {sharedDefinition}
              {shown.missingPermissionsEverySettingShares.length > 0 && (
                <MissingPermissionsNote
                  permissions={shown.missingPermissionsEverySettingShares}
                  settingsUrl={settingsUrl}
                />
              )}
              {shown.groups.map(({ group, rows, missingPermissions, batch }) => (
                <section key={group.title} class="settings-group" aria-label={group.title}>
                  <div class="group-head">
                    <div>
                      <h2>{group.title}</h2>
                      <p class="muted small">{textFor(group.description, editor)}</p>
                    </div>
                    <BatchActions
                      editor={editor}
                      scope={group}
                      name={group.title}
                      actions={[
                        {
                          label: 'Reset all',
                          count: batch.unsaved,
                          counted: batch.unsaved === 1 ? 'setting' : 'settings',
                          act: () => editor.resetAllIn(group),
                        },
                        {
                          label: stopManagingLabels(editor).all,
                          count: batch.namedHere,
                          counted:
                            (batch.namedHere === 1 ? 'setting' : 'settings') +
                            (batch.namedHereThatGitHubHides > 0
                              ? `, ${batch.namedHereThatGitHubHides} hidden by GitHub,`
                              : ''),
                          act: () => editor.removeAllIn(group),
                        },
                      ]}
                    />
                  </div>
                  {missingPermissions.length > 0 && (
                    <MissingPermissionsNote permissions={missingPermissions} settingsUrl={settingsUrl} />
                  )}
                  <div class="settings">
                    {rows.map((row) => (
                      <Setting key={row.field.key} row={row} editor={editor} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
          {list !== undefined && (
            <div id="settings-panel" class="groups" role="tabpanel" aria-labelledby={`tab-${list}`}>
              {sharedDefinition}
              {list === 'secrets' ? (
                <SecretNames editor={editor} goTo={entryGoTo?.list === list ? entryGoTo : undefined} />
              ) : (
                <Entries
                  key={list}
                  editor={editor}
                  list={list}
                  goTo={entryGoTo?.list === list ? entryGoTo : undefined}
                  single={editor.definitionSection.value === list}
                  shared={sharedDefinitions}
                />
              )}
            </div>
          )}
        </>
      )}
      {preview !== undefined && (
        <SavePreviewDialog
          name={name}
          editor={editor}
          saving={{ ...saving, save: saveWithFeedback }}
          preview={preview}
        />
      )}
      <div class="save-bar">
        {saveError !== undefined && (
          <p class="problem" role="alert">
            {saveError}
          </p>
        )}
        <SaveProblems editor={editor} onGoTo={goTo} />
        <span class={blocking ? 'visually-hidden' : 'muted small'} role="status">
          {barStatus(editor, saving)}
        </span>
        <BarActions
          mainAction={saving.primaryActionInsteadOfSave ?? save}
          otherActions={
            <>
              <button
                class="button button-quiet"
                type="button"
                data-batch-actions="profile"
                disabled={!editor.dirty.value || editor.saving.value}
                onClick={() => {
                  run(editor.resetAll({ offerUndo: true }));
                }}
              >
                {editor.startsFromGitHub ? 'Reset all' : 'Reset'}
              </button>
              {(editor.canHoldDrafts || editor.ownSettingsOf !== undefined) && (
                <button
                  class="button button-quiet"
                  type="button"
                  disabled={!editor.canSave.value}
                  onClick={() => {
                    run(editor.openPreview());
                  }}
                >
                  Preview
                </button>
              )}
              {editor.canHoldDrafts && (
                <span class="bar-action">
                  <PendingButton
                    pending={savingDraft}
                    class="button"
                    type="button"
                    disabled={
                      !(saving.newFile === true ? editor.canSaveNewFileAsDraft.value : editor.canSaveAsDraft.value)
                    }
                    onClick={() => {
                      run(saveWithFeedback('draft'));
                    }}
                  >
                    Save as draft
                  </PendingButton>
                  <BarActionHelp
                    about="Save as draft"
                    text="Keeps your changes in the profile without applying them. They start to apply once you click Save."
                  />
                </span>
              )}
              {saving.extraBarActions}
            </>
          }
        />
      </div>
    </ChangesOneApply.Provider>
  );
}
