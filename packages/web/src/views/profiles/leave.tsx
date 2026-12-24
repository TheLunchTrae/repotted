import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { PendingButton } from '../layout/pending-button.js';

import type { SharedPreferences } from '../../app/preferences/shared-preferences.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { run } from '../layout/run.js';
import { useModal } from '../layout/shell.js';

interface LeaveProps {
  readonly profiles: Profiles;
  readonly preferences: SharedPreferences;
  /** Whether this browser still has the profiles after a reload. */
  readonly keepsFiles: boolean;
  readonly onLeave: () => void;
  readonly onClose: () => void;
}

export function SignOutQuestion({ profiles, preferences, keepsFiles, onLeave, onClose }: LeaveProps): JSX.Element {
  const dialog = useModal();
  const [working, setWorking] = useState(false);
  const [saving, setSaving] = useState(true);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [savedButNotSynced, setSavedButNotSynced] = useState(profiles.unsaved.value.size === 0);
  const names = profiles.unsavedNames.value;
  // A try that starts or ends while this is open doesn't change what was asked.
  const listChangesFailed = useRef(false);
  listChangesFailed.current ||= preferences.savesToGitHub.value?.problem !== undefined;
  const losesListChanges = listChangesFailed.current;
  const signOut = (): void => {
    dialog.current?.close();
    onLeave();
  };
  const leave = async (save: boolean): Promise<void> => {
    if (working) {
      return;
    }
    setSaving(save);
    setWorking(true);
    setProblem(undefined);
    try {
      if (save) {
        const saved = await profiles.saveAll();
        if (saved === 'unsaved') {
          setProblem(
            "Some changes weren't saved. A profile with a draft, or with a value that isn't valid, is saved from its own page: stay signed in to do that, or discard the changes.",
          );
          return;
        }
        if (saved === 'unsynced') {
          setSavedButNotSynced(true);
          return;
        }
      } else {
        await profiles.discardAll();
        if (profiles.savesToGitHub.value !== undefined) {
          setSavedButNotSynced(true);
          return;
        }
      }
      if (preferences.savesToGitHub.value?.problem !== undefined) {
        setSavedButNotSynced(true);
        return;
      }
      // A question put away while this ran, as a second Escape can, is an answer to stay.
      if (dialog.current?.open === true) {
        signOut();
      }
    } finally {
      setWorking(false);
    }
  };
  const [first = '', second = ''] = names;
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="leave-heading"
      onClose={onClose}
      onCancel={(event) => {
        // Escape while a save runs would put the question away and still sign out when the save ends.
        if (working) {
          event.preventDefault();
        }
      }}
    >
      {savedButNotSynced ? (
        <>
          <h2 id="leave-heading">Sign out before your changes are synced?</h2>
          {(profiles.savesToGitHub.value !== undefined || !losesListChanges) && (
            <p>
              {keepsFiles
                ? 'Your changes are saved in this browser, but'
                : 'Your changes last only until this tab closes, and'}{' '}
              the last sync didn't finish or left a profile changed in both places, so where your profiles are kept
              doesn't have them all. Stay signed in to sort that out on the Profiles page.
            </p>
          )}
          {losesListChanges && (
            <p>
              GitHub doesn't have your latest changes to the repository list, such as its folders and assigned profiles.
              Signing out drops them. Stay signed in to try again from the card in the header.
            </p>
          )}
        </>
      ) : (
        <>
          <h2 id="leave-heading">Save your changes before you sign out?</h2>
          <p>
            {names.length === 1
              ? `${first} has unsaved changes.`
              : names.length === 2
                ? `${first} and ${second} have unsaved changes.`
                : `${names.length} profiles have unsaved changes.`}{' '}
            Signing out discards changes that aren't saved.
          </p>
        </>
      )}
      {problem !== undefined && (
        <p class="problem" role="alert">
          {problem}
        </p>
      )}
      <div class="form-actions">
        <button
          class="button button-quiet"
          type="button"
          disabled={working}
          onClick={() => {
            dialog.current?.close();
          }}
        >
          Stay signed in
        </button>
        {savedButNotSynced ? (
          <button class="button" type="button" autofocus onClick={signOut}>
            Sign out anyway
          </button>
        ) : (
          <>
            <PendingButton
              pending={working && !saving}
              class="button"
              type="button"
              disabled={working}
              onClick={() => {
                run(leave(false));
              }}
            >
              Discard and sign out
            </PendingButton>
            <PendingButton
              pending={working && saving}
              class="button button-primary"
              type="button"
              disabled={working}
              autofocus
              onClick={() => {
                run(leave(true));
              }}
            >
              Save and sign out
            </PendingButton>
          </>
        )}
      </div>
    </dialog>
  );
}
