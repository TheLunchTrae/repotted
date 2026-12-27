import type { JSX } from 'preact';
import { useId } from 'preact/hooks';

import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories, Repository } from '../../app/repositories/repositories.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import { PublicSecretNamesNotice } from '../profiles/public-variables.js';
import { areProfilesReadFor, originInWords, ProfilesNotRead } from './repository-variables.js';

/** The names of the secrets the repository needs. All of them come from the profiles, so opening it reads nothing. */
export function PanelSecrets({
  repository,
  repositories,
  profiles,
  assignments,
  onEditOwnSettings,
}: {
  readonly repository: Repository;
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly onEditOwnSettings: () => void;
}): JSX.Element {
  const id = useId();
  const { full_name: fullName } = repository;
  const lists = assignments.secretsOf(fullName);
  if (lists.length === 0 && areProfilesReadFor(repository, assignments)) {
    return (
      <button class="button button-quiet button-small" type="button" onClick={onEditOwnSettings}>
        List the secrets it needs
      </button>
    );
  }
  return (
    <section class="panel-profiles" aria-labelledby="repository-secrets-heading">
      <div class="panel-profiles-heading">
        <h3 id="repository-secrets-heading">Secrets</h3>
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Edit the secrets of ${fullName}`}
          disabled={!assignments.areProfilesListed.value}
          onClick={onEditOwnSettings}
        >
          Edit
        </button>
      </div>
      {lists.map(({ environment, secrets }, index) => (
        <div key={environment} class="panel-secrets">
          {environment !== undefined && (
            <p id={`${id}-${index}`} class="muted small">
              In environment <span class="mono">{environment}</span>
            </p>
          )}
          <ul
            class="rows"
            aria-labelledby={environment === undefined ? 'repository-secrets-heading' : `${id}-${index}`}
          >
            {secrets.map(({ name, from }) => (
              <li key={name} class="assigned-variable">
                <span class="row-name mono">{name}</span>
                <span class="assigned-variable-from muted small">{originInWords(from)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {lists.length === 0 ? (
        <ProfilesNotRead profiles={profiles} assignments={assignments} />
      ) : (
        <PublicSecretNamesNotice repository={repository} profiles={profiles} repositories={repositories} />
      )}
    </section>
  );
}
