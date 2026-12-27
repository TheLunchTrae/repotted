import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import type { ProfileListing, Profiles } from '../../app/profiles/profiles.js';
import { addableVariables, addVariables, type VariablesPlace } from '../../app/repositories/add-variables.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import { useNotifications } from '../layout/notifications.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { run } from '../layout/run.js';

interface PlaceChoice {
  readonly key: string;
  readonly label: string;
  readonly place: VariablesPlace;
}

function placeGroups(
  repositories: Repositories,
  profiles: Profiles,
): readonly { readonly heading: string; readonly choices: readonly PlaceChoice[] }[] {
  return [
    {
      heading: 'Folders',
      choices: repositories.folderNames.value.map((name) => ({
        key: `folder ${name}`,
        label: `Folder: ${name}`,
        place: { kind: 'folder', name },
      })),
    },
    {
      heading: 'Repositories',
      choices: repositories.repositoriesBeforeSearch.value.map(({ full_name: name }) => ({
        key: `repository ${name}`,
        label: name,
        place: { kind: 'repository', name },
      })),
    },
    {
      heading: 'Environments',
      choices: profiles.definitions.value
        .filter(
          (listing) =>
            listing.kind === 'environment' &&
            listing.problem === null &&
            profiles.backgroundChanges.changeTo(listing.file) === undefined,
        )
        .map((environment) => ({
          key: `environment ${environment.file}`,
          label: `Environment: ${profiles.shownPathOf(environment)}`,
          place: { kind: 'environment', environment },
        })),
    },
  ];
}

/** Gives the selected variables to one folder, repository or environment. */
export function AddVariablesTo({
  selection,
  profiles,
  repositories,
  assignments,
}: {
  readonly selection: readonly ProfileListing[];
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly assignments: RepositoryProfiles;
}): JSX.Element {
  const notifications = useNotifications();
  const [picked, setPicked] = useState('');
  const [adding, add] = usePendingAction();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const groups = placeGroups(repositories, profiles).filter(({ choices }) => choices.length > 0);
  const chosen = groups.flatMap(({ choices }) => choices).find(({ key }) => key === picked);
  const addable = addableVariables(profiles);
  const broken = selection.filter((listing) => !addable.includes(listing));
  return (
    <form
      class="panel-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen === undefined) {
          return;
        }
        run(
          add(async () => {
            const added = await addVariables(chosen.place, selection, { repositories, assignments, profiles });
            setProblem('problem' in added ? added.problem : undefined);
            if ('done' in added) {
              notifications?.show(added.done);
            }
          }),
        );
      }}
    >
      <label class="field-label" for="add-variables-to">
        Add to
      </label>
      <div class="move-row">
        <select
          id="add-variables-to"
          class="field"
          value={chosen?.key ?? ''}
          aria-describedby={problem === undefined ? 'add-variables-help' : 'add-variables-problem'}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
            setProblem(undefined);
          }}
        >
          <option value="" disabled>
            Choose where
          </option>
          {groups.map(({ heading, choices }) => (
            <optgroup key={heading} label={heading}>
              {choices.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <PendingButton
          pending={adding}
          class="button"
          type="submit"
          disabled={chosen === undefined || broken.length > 0 || profiles.profileWorkUnderWay.value}
        >
          Add
        </PendingButton>
      </div>
      {problem !== undefined && (
        <p id="add-variables-problem" class="problem small" role="alert">
          {problem}
        </p>
      )}
      <p id="add-variables-help" class="muted small">
        {broken.length > 0
          ? `Repair or deselect ${broken.map((listing) => profiles.shownPathOf(listing)).join(', ')} first.`
          : 'A folder, a repository or an environment. Nothing changes on GitHub until you review an apply.'}
      </p>
    </form>
  );
}
