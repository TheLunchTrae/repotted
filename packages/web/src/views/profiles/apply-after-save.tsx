import type { JSX } from 'preact';

import type { ApplyAfterSave, SavedChange } from '../../app/repositories/apply-after-save.js';
import { useModal } from '../layout/shell.js';

interface QuestionProps {
  readonly change: SavedChange;
  readonly onReview: (repositories: readonly string[]) => void;
  readonly onClose: () => void;
}

function ApplyQuestion({ change, onReview, onClose }: QuestionProps): JSX.Element {
  const dialog = useModal();
  const { repositories, kept } = change;
  return (
    <dialog class="dialog" ref={dialog} aria-labelledby="apply-after-save-heading" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'review') {
            onReview(repositories.map((repository) => repository.name));
          }
        }}
      >
        <h2 id="apply-after-save-heading">
          Apply this change to {repositories.length === 1 ? '1 repository' : `${repositories.length} repositories`}?
        </h2>
        <div class="apply-after-save">
          <p id="apply-after-save-repositories">
            <span class="mono">{change.profileName}</span> is saved, and gives{' '}
            {repositories.length === 1 ? 'this repository' : 'these repositories'} something new:
          </p>
          <ul class="small" role="list" aria-labelledby="apply-after-save-repositories" tabIndex={0}>
            {repositories.map(({ name, folder }) => (
              <li key={name}>
                <span class="mono">{name}</span>
                {folder !== undefined && <span class="muted"> in folder {folder}</span>}
              </li>
            ))}
          </ul>
        </div>
        {kept.length > 0 && (
          <div class="apply-after-save">
            <p id="apply-after-save-kept">A profile that applies later sets these, so they stay as they are:</p>
            <ul class="small" role="list" aria-labelledby="apply-after-save-kept" tabIndex={0}>
              {kept.map(({ repository, setting, from }) => (
                <li key={`${repository} ${setting} ${from}`}>
                  <span class="mono">{repository}</span> gets “{setting}” from{' '}
                  {from === undefined ? 'its own settings' : <span class="mono">{from}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p class="muted small">
          The review covers all the profiles of each repository. Nothing is written to GitHub until you apply.
        </p>
        <div class="form-actions">
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              dialog.current?.close('not-now');
            }}
          >
            Not now
          </button>
          <button class="button button-primary" type="submit" value="review" autofocus>
            Review apply
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Asks once after a save, and keeps no list of a profile's repositories. */
export function ApplyAfterSaveDialog({
  applyAfterSave,
  onReview,
}: {
  readonly applyAfterSave: ApplyAfterSave;
  readonly onReview: (repositories: readonly string[]) => void;
}): JSX.Element | null {
  const change = applyAfterSave.offer.value;
  return change === undefined ? null : (
    <ApplyQuestion
      change={change}
      onReview={onReview}
      onClose={() => {
        applyAfterSave.offer.value = undefined;
      }}
    />
  );
}
