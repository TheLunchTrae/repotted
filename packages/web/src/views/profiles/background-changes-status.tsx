import type { JSX } from 'preact';

import type { BackgroundChanges } from '../../app/profiles/background-changes.js';
import { run } from '../layout/run.js';

/** The header card's part for moves, deletes and changes of folders that GitHub doesn't have yet. */
export function BackgroundChangesStatus({
  changes,
  onAct,
}: {
  readonly changes: BackgroundChanges;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}): JSX.Element {
  return (
    <section aria-label="Moves and deletes">
      <p class="menu-heading">
        <strong>Moves and deletes</strong>
        {changes.underWay.value.length > 0 && (
          <span class="muted">You can keep working in this tab. Closing it stops those that are still waiting.</span>
        )}
      </p>
      <ul class="queue-list">
        {changes.list.value.map(({ id, name, status, problem }) => (
          <li key={id} class="queue-row">
            <strong>{name}</strong>
            {status === 'failed' ? (
              <>
                <span class="queue-problem small">{problem}</span>
                <span class="queue-row-actions">
                  <button
                    class="button button-small"
                    type="button"
                    aria-label={`Try again: ${name}`}
                    onClick={() => {
                      onAct();
                      run(changes.tryAgain(id));
                    }}
                  >
                    Try again
                  </button>
                  <button
                    class="button button-quiet button-small"
                    type="button"
                    aria-label={`Dismiss: ${name}`}
                    onClick={() => {
                      onAct();
                      changes.dismiss(id);
                    }}
                  >
                    Dismiss
                  </button>
                </span>
              </>
            ) : (
              <span class="muted small">{status === 'waiting' ? 'Waiting' : 'Writing'}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
