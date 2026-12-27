import type { JSX } from 'preact';

import { counted } from '../../app/counted.js';
import type { ApplyAfterSave, SavedChange } from '../../app/repositories/apply-after-save.js';
import { FormDialog } from '../layout/form-dialog.js';
import { useModal } from '../layout/shell.js';

interface QuestionProps {
  readonly change: SavedChange;
  readonly onReview: (repositories: readonly string[]) => void;
  readonly onClose: () => void;
}

function ApplyQuestion({ change, onReview, onClose }: QuestionProps): JSX.Element {
  const dialog = useModal();
  const { repositories, kept, onlyNamesSecrets } = change;
  const count = counted(repositories.length, 'repository', 'repositories');
  return (
    <FormDialog
      dialog={dialog}
      heading={onlyNamesSecrets ? `Review the secrets of ${count}?` : `Apply this change to ${count}?`}
      startsOn="submit"
      cancelLabel="Not now"
      submitLabel="Review apply"
      onSubmit={() => {
        onReview(repositories.map((repository) => repository.name));
      }}
      onClose={onClose}
    >
      <div class="apply-after-save">
        <p id="apply-after-save-repositories">
          <strong>{change.profileName}</strong> is saved, and {onlyNamesSecrets ? 'lists new secrets for' : 'gives'}{' '}
          {repositories.length === 1 ? 'this repository' : 'these repositories'}
          {onlyNamesSecrets ? '' : ' something new'}:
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
          <p id="apply-after-save-kept">These come from what applies later, so they stay as they are:</p>
          <ul class="small" role="list" aria-labelledby="apply-after-save-kept" tabIndex={0}>
            {kept.map(({ repository, setting, from }) => (
              <li key={`${repository} ${setting} ${from}`}>
                <span class="mono">{repository}</span> gets “{setting}” from{' '}
                {from === undefined ? 'its own settings' : <strong>{from}</strong>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p class="muted small">
        {onlyNamesSecrets && 'The names alone change nothing on GitHub. '}The review covers everything each repository
        uses. Nothing is written to GitHub until you apply.
      </p>
    </FormDialog>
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
