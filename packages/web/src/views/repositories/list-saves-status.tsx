import type { JSX } from 'preact';

import type { PreferenceSaves, SharedPreferences } from '../../app/preferences/shared-preferences.js';
import { run } from '../layout/run.js';

const mostRows = 20;

/** An apply is over by the time its record is saved, unlike the setting to apply profiles on a move. */
function nameOfChange(words: string): string {
  return words.replace(/^Apply (?=profiles? )(?!profiles on move )/u, 'Record applying ');
}

/** The changes to folders, assignments and what is hidden that the config repository doesn't have yet. */
export function ListSavesStatus({
  saves,
  preferences,
  onAct,
}: {
  readonly saves: PreferenceSaves;
  readonly preferences: SharedPreferences;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}): JSX.Element {
  const { repository, changes, problem } = saves;
  return (
    <section aria-label="Repository list">
      <p class="menu-heading">
        <strong>Repository list</strong>
        {problem === undefined ? (
          <span class="muted">
            Saving to <span class="mono">{repository}</span>. You can keep working in this tab.
          </span>
        ) : (
          <>
            <span class="problem">{/[.!?]$/u.test(problem) ? problem : `${problem}.`}</span>
            <span class="muted">Closing the tab loses these changes.</span>
          </>
        )}
      </p>
      {problem !== undefined && (
        <p class="queue-row-actions queue-section-actions">
          <button
            class="button button-small"
            type="button"
            onClick={() => {
              onAct();
              run(preferences.trySavingAgain());
            }}
          >
            Try again
          </button>
          <button
            class="button button-quiet button-small"
            type="button"
            onClick={() => {
              onAct();
              run(preferences.discardUnsaved());
            }}
          >
            Discard
          </button>
        </p>
      )}
      <ul class="queue-list">
        {changes.slice(0, mostRows).map(({ action, noun, nounQualifier, name }) => {
          const what = nameOfChange([action, noun, nounQualifier].filter((part) => part !== undefined).join(' '));
          return (
            <li key={`${what}: ${name}`} class="queue-row">
              <strong>{name}</strong>
              <span class="muted small">{what}</span>
            </li>
          );
        })}
        {changes.length > mostRows && (
          <li class="queue-row">
            <span class="muted small">And {changes.length - mostRows} more</span>
          </li>
        )}
      </ul>
    </section>
  );
}
