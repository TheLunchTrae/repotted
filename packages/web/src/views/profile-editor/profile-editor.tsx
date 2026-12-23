import { type ConfigurationProblem, permissionsInProse } from '@repotted/core';
import type { ComponentChildren, JSX } from 'preact';
import { useCallback, useEffect, useId, useRef, useState } from 'preact/hooks';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';

import type { Router } from '../../app/navigation/router.js';
import { entryListTitles, entryLists, type SaveMode } from '../../app/profile-editor/entry-edits.js';
import type {
  ChoiceToConfirm,
  EditorPlace,
  ProfileEditor,
  SettingFilter,
  SettingRow,
} from '../../app/profile-editor/profile-editor.js';
import { sameValue } from '../../app/profile-editor/same-value.js';
import type { SettingField } from '../../app/profile-editor/setting-fields.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { dirname } from '../../engine/path.js';
import { BarActions } from '../layout/action-bar.js';
import { land } from '../layout/land.js';
import { run } from '../layout/run.js';
import { useModal } from '../layout/shell.js';
import { SharedDefinition } from '../profiles/shared-definitions.js';
import { ActionSearchBox } from './action-search.js';
import {
  BatchActions,
  BatchUndoNotice,
  describePatternsDone,
  describeProfileResetDone,
  describeSettingsDone,
} from './batch-actions.js';
import { describeValue } from './describe-value.js';
import { Entries, type EntryGoTo } from './entries.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';
import { PatternChecks } from './pattern-checks.js';
import { SavePreviewDialog } from './save-preview.js';
import { SaveProblems } from './save-problems.js';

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
        {row.optionsForProfileOwnerType.map((option) => (
          <label key={option.label}>
            <input
              type="radio"
              name={id}
              checked={sameValue(option.value, value)}
              disabled={row.greyedOutOnGitHubWhile !== undefined || row.missingPermissions.length > 0}
              onChange={(event) => {
                // The browser checks the option at once; it stays as it was while the choice waits for a yes.
                event.currentTarget.checked = sameValue(option.value, value);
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
        disabled={row.greyedOutOnGitHubWhile !== undefined || row.missingPermissions.length > 0}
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
      disabled={row.greyedOutOnGitHubWhile !== undefined || row.missingPermissions.length > 0}
      placeholder={value === undefined ? 'Not managed' : undefined}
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

/** A value in a sentence: on or off as such, and any other by its quoted name. */
function valueInSentence(field: SettingField, value: unknown): string {
  const named = describeValue(field, value);
  return named === 'On' || named === 'Off' ? named.toLowerCase() : `“${named}”`;
}

function settingsCounted(count: number): string {
  return `${String(count)} ${count === 1 ? 'setting' : 'settings'}`;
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
        {removes ? 'Remove' : 'Skip'} {settingsCounted(turnsOff.length)}?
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
  const listsPatterns = field.path.join('.') === editor.patternsPath;
  return (
    <div
      class={`setting${field.indentedUnderPreviousSetting ? ' setting-nested' : ''}${row.typedTextProblem !== undefined ? ' setting-problem' : row.unsaved ? ' setting-unsaved' : ''}${row.turnedOffByChoiceToConfirm ? ' setting-turning-off' : ''}`}
    >
      <div class="setting-head">
        <div class="setting-text">
          <span>
            <strong id={`${id}-label`}>{field.label}</strong>
            {row.valueShownIsFromDraft && <span class="pill pill-draft">Draft</span>}
            {row.ownerTag !== undefined && <span class="pill pill-owner">{row.ownerTag} only</span>}
          </span>
          <span class="muted small">
            {row.valueShownIsFromDraft
              ? `In the draft${managed ? '' : ': not managed'}. Applies now: ${describeValue(field, row.applied)}.`
              : !managed
                ? editor.ownSettingsOf === undefined
                  ? 'Not managed: each repository keeps its own.'
                  : 'Not managed: GitHub keeps what it has.'
                : row.source === 'here'
                  ? `Set in ${here}.`
                  : row.source === undefined
                    ? `Set in ${here}, not saved yet.`
                    : `From ${row.source}.`}
            {row.unsaved && managed && row.source !== undefined && ' Not saved yet.'}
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
            row.source === 'here' && (
              <button
                class="button button-quiet button-small"
                type="button"
                aria-label={`Remove ${field.label}`}
                onClick={() => {
                  run(editor.set(field, undefined));
                }}
              >
                Remove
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
        <p key={hidden.key} class="small hidden-note">
          {hidden.label}, hidden while this is {describeValue(field, row.value)}, has text that can't be saved.{' '}
          <button
            class="link"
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
            {settingsCounted(row.turnsOff.length)} GitHub ignores while this is {valueInSentence(field, row.value)}:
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
      {field.note !== undefined && <p class="muted small">{field.note}</p>}
      {editor.ownSettingsOf !== undefined && field.key === 'selected_actions.patterns_allowed' && (
        <p class="muted small">
          A list set here replaces the one its profiles set. To keep theirs and add to it, use Added action patterns.
        </p>
      )}
      {listsPatterns && editor.patterns !== undefined && <PatternChecks checks={editor.patterns} />}
      {listsPatterns &&
        row.missingPermissions.length === 0 &&
        row.greyedOutOnGitHubWhile === undefined &&
        (editor.patternsMatchingNothing.value > 0 || editor.batchDone.value?.scope === 'patterns') && (
          <div class="batch-row">
            <BatchActions
              editor={editor}
              scope="patterns"
              describeDone={describePatternsDone}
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

function DiscardDraft({ saving, onClose }: DraftProps & { readonly onClose: () => void }): JSX.Element {
  const dialog = useModal();
  return (
    <dialog class="dialog" ref={dialog} aria-labelledby="discard-heading" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'discard') {
            run(saving.discardDraft());
          }
        }}
      >
        <h2 id="discard-heading">Discard the draft?</h2>
        <p>
          The profile goes back to what applies now. The changes in the draft can't be brought back
          {saving.onGitHub ? ", except from the repository's history" : ''}.
        </p>
        <div class="form-actions">
          {/* The dialog opens with the keyboard on Keep it, so Enter never discards by itself. */}
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              dialog.current?.close('keep');
            }}
            autofocus
          >
            Keep it
          </button>
          <button class="button button-danger" type="submit" value="discard">
            Discard draft
          </button>
        </div>
      </form>
    </dialog>
  );
}

function DraftBanner({ editor, saving }: DraftProps): JSX.Element | null {
  const [discarding, setDiscarding] = useState(false);
  const count = editor.draftCount.value;
  const warnings = editor.savedDraftWarnings.value;
  if (count === 0) {
    return null;
  }
  return (
    <div class="notice notice-drift">
      <p role="status">
        <strong>{count === 1 ? 'Draft: 1 change.' : `Draft: ${count} changes.`}</strong>{' '}
        {count === 1 ? "It doesn't" : "They don't"} apply yet: a plan leaves {count === 1 ? 'it' : 'them'} out until you
        save.
      </p>
      {warnings.length > 0 && (
        <ul>
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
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
          editor={editor}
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

const filterNames: readonly { readonly id: SettingFilter; readonly name: string }[] = [
  { id: 'managed', name: 'Managed' },
  { id: 'unsaved', name: 'Not saved yet' },
  { id: 'drafts', name: 'Drafts' },
];

interface ProfileSettingsProps {
  readonly name: string;
  readonly editor: ProfileEditor;
  readonly saving: EditorSaving;
  readonly ownerTypeHasPushRulesets: boolean;
  readonly sharedDefinitions?: { readonly profiles: Profiles; readonly router: Router } | undefined;
  /** A place to go to, as when a link outside the editor names one; each new object is gone to. */
  readonly landOn?: EditorPlace | undefined;
  /** Once the editor has gone to `landOn`, so the owner lets go of it and a later editor doesn't go there again. */
  readonly onLanded?: (() => void) | undefined;
}

export function ProfileSettings({
  name,
  editor,
  saving,
  ownerTypeHasPushRulesets,
  sharedDefinitions,
  landOn,
  onLanded,
}: ProfileSettingsProps): JSX.Element {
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
      unsaved:
        groups.some((group) => group.rows.some((row) => row.unsaved || row.typedTextProblem !== undefined)) ||
        editor.reusableDefinitions.value.some((definition) => definition.section === section.section),
      drafted: groups.some((group) => group.rows.some((row) => row.valueShownIsFromDraft)),
    })),
    ...supportedLists.map((item) => ({
      id: item,
      name: entryListTitles[item],
      unsaved:
        entries[item].some((row) => row.unsaved) ||
        editor.reusableDefinitions.value.some((definition) => definition.section === item),
      drafted: entries[item].some((row) => row.inDraft !== undefined),
    })),
  ];
  const current = list ?? shown?.section.section ?? '';
  const sharedDefinition =
    sharedDefinitions === undefined ? null : (
      <SharedDefinition
        section={current}
        profiles={sharedDefinitions.profiles}
        router={sharedDefinitions.router}
        folder={dirname(editor.file)}
        references={editor.references.value}
        inherited={editor.sourceFiles.value}
        disabled={editor.saving.value}
        onChange={(references) => run(editor.setReferences(references))}
      />
    );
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
  const goTo = (place: EditorPlace): void => {
    if (place.kind === 'configuration') {
      setPlaceToLand({ id: configurationNoticeId(editor, place.problem), marks: '.notice' });
      return;
    }
    editor.clearFilters();
    setEntryGoTo(undefined);
    if (!tabNames.some((item) => item.id === place.tab)) {
      return;
    }
    setTab(place.tab);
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
  // Each new place asked for is gone to, as the same place asked for again is.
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
  const saveBar = useRef<HTMLDivElement>(null);
  const [focusUndoAfterReset, setFocusUndoAfterReset] = useState(false);
  const [focusResetAfterUndo, setFocusResetAfterUndo] = useState(false);
  const resetUndoShown = editor.batchDone.value?.scope === 'profile';
  const undoAfterResetFocused = useCallback(() => {
    setFocusUndoAfterReset(false);
  }, []);
  const resetUndone = useCallback(() => {
    setFocusResetAfterUndo(true);
  }, []);
  // On a phone Reset is in the closed More menu, so the keyboard goes back to More.
  useEffect(() => {
    if (focusResetAfterUndo && !resetUndoShown) {
      const reset = saveBar.current?.querySelector<HTMLElement>('[data-reset-all]');
      const closedMenu = reset?.closest('details:not([open])');
      (closedMenu?.querySelector<HTMLElement>('summary') ?? reset)?.focus();
      setFocusResetAfterUndo(false);
    }
  }, [focusResetAfterUndo, resetUndoShown]);
  const saveError = editor.saveError.value;
  const blocking = editor.problemsBlockingSave.value.length > 0;
  const tabs = useRef<HTMLDivElement>(null);
  // The arrow keys move between tabs, as in a tab list, and only the shown tab is a Tab stop.
  const move = (event: KeyboardEvent, index: number): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = tabNames[(index + step + tabNames.length) % tabNames.length];
    if (step !== 0 && next !== undefined) {
      event.preventDefault();
      setEntryGoTo(undefined);
      setTab(next.id);
      tabs.current?.querySelector<HTMLElement>(`#tab-${next.id}`)?.focus();
    }
  };
  const save = (
    <PendingButton
      pending={savingChanges}
      class={saving.primaryActionInsteadOfSave === undefined ? 'button button-primary' : 'button'}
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
    <>
      <DraftBanner editor={editor} saving={saving} />
      {editor.problemsBlockingSave.value
        .filter((problem) => problem.place.kind === 'configuration')
        .map((problem) => {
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
                  Remove invalid configuration
                </button>
              ) : (
                <p class="muted small">Open {problem.where} to correct this configuration.</p>
              )}
            </div>
          );
        })}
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
              editor.search(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                editor.search('');
              }
            }}
          />
          <div class="segments" role="group" aria-label="Show only">
            {filterNames
              .filter(({ id }) => id !== 'drafts' || editor.draftCount.value > 0 || editor.filters.value.has(id))
              .map(({ id, name }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={editor.filters.value.has(id)}
                    onChange={(event) => {
                      editor.filter(id, event.currentTarget.checked);
                      // The Drafts filter goes once it is off on a profile with no draft, and takes the keyboard with it.
                      if (id === 'drafts' && !event.currentTarget.checked) {
                        search.current?.focus();
                      }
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
        (editor.foundBatch.value.namedHere > 0 ||
          editor.foundBatch.value.unsaved > 0 ||
          editor.batchDone.value?.scope === 'found') && (
          <div class="batch-row found-batch">
            <BatchActions
              editor={editor}
              scope="found"
              describeDone={describeSettingsDone}
              actions={[
                {
                  label: 'Reset all',
                  count: editor.foundBatch.value.unsaved,
                  counted: editor.foundBatch.value.unsaved === 1 ? 'setting' : 'settings',
                  act: () => editor.resetAllFound(),
                },
                {
                  label: 'Remove all',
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
                <p class="muted small">{group.description}</p>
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
      {!filtering && (
        <>
          <div class="tabs" role="tablist" aria-label="Settings" ref={tabs}>
            {tabNames.map(({ id, name, unsaved, drafted }, index) => {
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
                    setEntryGoTo(undefined);
                    setTab(id);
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
                    unsaved && (
                      <>
                        <span class="dot" aria-hidden="true" />
                        <span class="visually-hidden">, not saved yet</span>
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
                      <p class="muted small">{group.description}</p>
                    </div>
                    <BatchActions
                      editor={editor}
                      scope={group}
                      name={group.title}
                      describeDone={describeSettingsDone}
                      actions={[
                        {
                          label: 'Reset all',
                          count: batch.unsaved,
                          counted: batch.unsaved === 1 ? 'setting' : 'settings',
                          act: () => editor.resetAllIn(group),
                        },
                        {
                          label: 'Remove all',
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
              <Entries
                key={list}
                editor={editor}
                list={list}
                ownerTypeHasPushRulesets={ownerTypeHasPushRulesets}
                goTo={entryGoTo?.list === list ? entryGoTo : undefined}
                single={editor.definitionSection.value === list}
              />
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
      <div class="save-bar" ref={saveBar}>
        <BatchUndoNotice
          editor={editor}
          scope="profile"
          describeDone={describeProfileResetDone}
          changesWaitForSave={false}
          focusUndo={focusUndoAfterReset}
          onUndoFocused={undoAfterResetFocused}
          onUndo={resetUndone}
        />
        {saveError !== undefined && (
          <p class="problem" role="alert">
            {saveError}
          </p>
        )}
        <SaveProblems editor={editor} onGoTo={goTo} />
        <span class={blocking ? 'visually-hidden' : 'muted small'} role="status">
          {editor.saving.value
            ? 'Saving…'
            : !editor.dirty.value
              ? saving.newFile === true
                ? 'Not saved yet.'
                : editor.unknownFields.value.length > 0
                  ? 'Unrecognized keys will be removed when you save.'
                  : editor.draftCount.value > 0
                    ? 'Everything is saved, some of it as a draft. Save applies the draft.'
                    : 'Everything is saved.'
              : blocking
                ? `${editor.problemsBlockingSave.value.length === 1 ? 'One thing holds' : `${editor.problemsBlockingSave.value.length} things hold`} the save back.`
                : (editor.draftProblem.value ?? 'You have changes that are not saved.')}
        </span>
        <BarActions
          mainAction={saving.primaryActionInsteadOfSave ?? save}
          otherActions={
            <>
              <button
                class="button button-quiet"
                type="button"
                data-reset-all
                disabled={!editor.dirty.value || editor.saving.value}
                onClick={() => {
                  setFocusUndoAfterReset(true);
                  run(editor.resetAll({ offerUndo: true }));
                }}
              >
                Reset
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
              )}
              {saving.primaryActionInsteadOfSave !== undefined && save}
              {saving.extraBarActions}
            </>
          }
        />
      </div>
    </>
  );
}
