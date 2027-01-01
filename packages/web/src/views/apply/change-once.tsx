import type { JSX } from 'preact';

import { ImportFileButton } from '../profiles/import.js';

/**
 * Starts a one-time apply that saves nothing: **Edit** opens on what one
 * repository has, and on no edits for several,
 * and **Import** on what a chosen profile or definition file sets.
 * `onImport` says why when the file can't be applied.
 */
export function ChangeOnce({
  repositories,
  onEdit,
  onImport,
}: {
  readonly repositories: 'one' | 'several';
  readonly onEdit: () => void;
  readonly onImport: (fileName: string, text: string) => Promise<string | undefined>;
}): JSX.Element {
  return (
    <div class="panel-form">
      <strong>Change settings once</strong>
      <p class="muted small">
        {repositories === 'one' ? 'Change or delete what it has now' : 'Edit them here'}, or import a profile, ruleset,
        environment, or Actions policy. Nothing is saved to your profiles.
      </p>
      <div class="panel-actions">
        <button class="button" type="button" onClick={onEdit}>
          Edit
        </button>
        <ImportFileButton onImport={onImport} />
      </div>
    </div>
  );
}
