import type { UnsyncedProfile } from '@repotted/core';
import type { JSX } from 'preact';

import type { Router } from '../../app/navigation/router.js';
import { type Profiles, type SavesToGitHub, shownFileName } from '../../app/profiles/profiles.js';
import { Link } from '../layout/link.js';
import { run } from '../layout/run.js';

const changeNames: Readonly<Record<UnsyncedProfile['kind'], string>> = {
  create: 'New',
  update: 'Changed',
  delete: 'Deleted',
};

/** The header card's part for changes to profiles that GitHub doesn't have yet. */
export function SavesStatus({
  saves,
  profiles,
  router,
  keepsFiles,
  onAct,
}: {
  readonly saves: SavesToGitHub;
  readonly profiles: Profiles;
  readonly router: Router;
  /** Whether this browser still has the changes after a reload. */
  readonly keepsFiles: boolean;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}): JSX.Element {
  const { changes, conflicts, problem } = saves;
  return (
    <section aria-label="Saves to GitHub">
      <p class="menu-heading">
        <strong>Saves to GitHub</strong>
        {problem !== undefined ? (
          <>
            <span class="problem">
              Not saved to <span class="mono">{saves.repository}</span>.{' '}
              {/[.!?]$/u.test(problem) ? problem : `${problem}.`}
            </span>
            <span class="muted">
              {keepsFiles
                ? 'This browser keeps the changes until they are saved there.'
                : "This browser doesn't keep the changes, so closing the tab loses them."}
            </span>
          </>
        ) : (
          changes.length > 0 && (
            <span class="muted">
              Saving to <span class="mono">{saves.repository}</span>. You can keep working
              {keepsFiles ? ', and a reload carries on from here.' : ' in this tab.'}
            </span>
          )
        )}
      </p>
      {problem !== undefined && (
        <p class="queue-row-actions queue-section-actions">
          <button
            class="button button-small"
            type="button"
            onClick={() => {
              onAct();
              run(profiles.refresh());
            }}
          >
            Try again
          </button>
        </p>
      )}
      <ul class="queue-list">
        {conflicts.map((file) => (
          <li key={file} class="queue-row">
            <strong>{shownFileName(file)}</strong>
            <span class="problem small">Changed both here and on GitHub.</span>
            <span class="queue-row-actions">
              <Link class="button button-small" router={router} to="/profiles">
                Choose a version
              </Link>
            </span>
          </li>
        ))}
        {changes.map((change) => (
          <li key={change.file} class="queue-row">
            <strong>{shownFileName(change.file)}</strong>
            <span class="muted small">{changeNames[change.kind]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
