import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

import { neededInWords } from '../../app/apply/secret-groups.js';
import { counted } from '../../app/counted.js';
import type { CheckedDefaults, DefaultRepositorySettings } from '../../app/profiles/default-repository-settings.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import { FormDialog } from '../layout/form-dialog.js';
import { Loading } from '../layout/loading.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { usePendingAction } from '../layout/pending-button.js';
import { run } from '../layout/run.js';
import { useModal } from '../layout/shell.js';

interface DefaultSettingsProps {
  readonly defaults: DefaultRepositorySettings;
  readonly repository: string;
  readonly onReview: (repository: string) => void;
}

function partLeftOut(limits: readonly string[]): string {
  return limits.length === 0 ? '' : ` Some of it can't be checked or set here: ${limits.join(', and ')}.`;
}

function checkedInWords({ changeCount, missingSecretCount, limits }: CheckedDefaults, fillers: number): string {
  const needed = neededInWords({ missing: missingSecretCount, fillers });
  if (changeCount > 0) {
    return `${counted(changeCount, 'change')} to review${needed === undefined ? '' : `, and ${needed}`}.${partLeftOut(limits)}`;
  }
  if (needed !== undefined) {
    return `Applied, but ${needed}.${partLeftOut(limits)}`;
  }
  return limits.length === 0
    ? 'Applied.'
    : `Applied, except for what can't be checked or set here: ${limits.join(', and ')}.`;
}

/** The offer of the default settings for the repository the profiles were just put in, until it is taken or put off. */
export function DefaultSettingsOffer({
  defaults,
  repository,
  onReview,
  onDismiss,
}: DefaultSettingsProps & { readonly onDismiss: () => void }): JSX.Element | null {
  const state = defaults.state.value;
  if (state.kind !== 'checked' || state.repository !== repository || state.changeCount === 0) {
    return null;
  }
  return (
    <div class="notice" role="region" aria-labelledby="default-settings-offer">
      <strong id="default-settings-offer">
        Apply Repotted's default settings to <span class="mono">{repository}</span>?
      </strong>
      <p class="small">
        They block deleting and force pushing the default branch, and turn off what Repotted doesn't use there: Actions,
        issues, projects, the wiki, discussions, and Pages. You review the changes before anything is applied.
        {partLeftOut(state.limits)}
      </p>
      <div class="notice-actions">
        <button
          class="button button-primary"
          type="button"
          onClick={() => {
            onReview(repository);
          }}
        >
          Review changes…
        </button>
        <button class="button button-quiet" type="button" onClick={onDismiss}>
          Not now
        </button>
      </div>
    </div>
  );
}

interface DefaultSettingsRowProps extends DefaultSettingsProps {
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly onEdit: (repository: string) => void;
}

function ResetDialog({
  repository,
  profiles,
  file,
  onClose,
}: {
  readonly repository: string;
  readonly profiles: Profiles;
  readonly file: string;
  readonly onClose: (reset: boolean) => void;
}): JSX.Element {
  const dialog = useModal();
  const confirm = useProfileConfirmation(profiles);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [resetting, reset] = usePendingAction();
  const wasReset = useRef(false);
  return (
    <FormDialog
      dialog={dialog}
      heading="Reset to Repotted's defaults?"
      startsOn="cancel"
      submitLabel="Reset"
      isDestructive
      submitDisabled={profiles.profileWorkUnderWay.value}
      pending={resetting}
      problem={problem}
      onSubmit={(event) => {
        event.preventDefault();
        run(
          reset(async () => {
            const failure = await profiles.removeOwnSettings(repository, file);
            setProblem(failure);
            if (failure === undefined) {
              confirm('Default repository settings reset.');
              wasReset.current = true;
              dialog.current?.close();
            }
          }),
        );
      }}
      onClose={() => {
        onClose(wasReset.current);
      }}
    >
      <p>
        This removes everything in the own settings of <span class="mono">{repository}</span>, including what was added
        from the Repositories page. Nothing changes on GitHub until you review an apply.
      </p>
    </FormDialog>
  );
}

function rulesetsInProse(names: readonly string[]): string {
  return new Intl.ListFormat('en-US').format(names.map((name) => `“${name}”`));
}

export function DefaultSettingsRow({
  defaults,
  repository,
  profiles,
  assignments,
  onReview,
  onEdit,
}: DefaultSettingsRowProps): JSX.Element | null {
  const [askingToReset, setAskingToReset] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const state = defaults.state.value;
  if (state.kind === 'idle' || state.kind === 'none' || state.repository !== repository) {
    return null;
  }
  const isChanged = assignments.editableOwnSettingsOf(repository) !== undefined;
  const fillers =
    state.kind === 'checked'
      ? state.secretsSet.filter((secret) => assignments.fillers.holds(repository, secret)).length
      : 0;
  const blocking = state.kind === 'checked' ? state.rulesetsThatBlockSyncs : [];
  return (
    <div class="setting-row">
      <div class="setting-text">
        <strong>Default repository settings</strong>
        <span class="muted small">
          For the repository that keeps your profiles. They stop the default branch from being deleted or force pushed,
          and turn off what Repotted doesn't use there: Actions, issues, projects, the wiki, discussions, and Pages.
          Pull requests stay as they are.
          {isChanged && ' Your changes apply on top.'}
        </span>
        {state.kind === 'checking' ? (
          <Loading>Checking the repository…</Loading>
        ) : state.kind === 'failed' ? (
          <span class="problem small" role="alert">
            Couldn't check the repository. {/[.!?]$/u.test(state.message) ? state.message : `${state.message}.`}
          </span>
        ) : (
          <span class="muted small" role="status">
            {checkedInWords(state, fillers)}
          </span>
        )}
        {blocking.length > 0 && (
          <span class="problem small">
            {rulesetsInProse(blocking)} would refuse commits made straight to the default branch, so your profiles
            couldn't sync. Edit {blocking.length === 1 ? 'it' : 'them'}, or add a bypass for yourself.
          </span>
        )}
        <div class="setting-choices">
          {state.kind === 'failed' ? (
            <button
              class="button button-quiet"
              type="button"
              onClick={() => {
                run(defaults.check(repository));
              }}
            >
              Check again
            </button>
          ) : (
            state.kind === 'checked' &&
            state.changeCount + state.missingSecretCount + fillers > 0 && (
              <button
                class="button button-quiet"
                type="button"
                onClick={() => {
                  onReview(repository);
                }}
              >
                Apply default repository settings…
              </button>
            )
          )}
          <button
            class="button button-quiet"
            type="button"
            ref={editButton}
            aria-label="Edit default repository settings"
            disabled={!profiles.listed.value}
            onClick={() => {
              onEdit(repository);
            }}
          >
            Edit
          </button>
          {isChanged && (
            <button
              class="button button-quiet"
              type="button"
              aria-label="Reset default repository settings"
              onClick={() => {
                setAskingToReset(true);
              }}
            >
              Reset…
            </button>
          )}
        </div>
        {askingToReset && (
          <ResetDialog
            repository={repository}
            profiles={profiles}
            file={assignments.ownSettingsFileOf(repository)}
            onClose={(reset) => {
              setAskingToReset(false);
              if (reset) {
                // The button that had the keyboard goes with the changes.
                requestAnimationFrame(() => {
                  editButton.current?.focus();
                });
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
