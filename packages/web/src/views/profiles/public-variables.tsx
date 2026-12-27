import type { JSX } from 'preact';

import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';

export function PublicVariablesNotice({
  profiles,
  repositories,
}: {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
}): JSX.Element | null {
  const source = profiles.source.value;
  const repository = source.kind === 'repository' ? repositories.publicRepositoryNamed(source.repository) : undefined;
  return repository === undefined ? null : (
    <p class="notice notice-drift public-variables">
      <strong>Anyone can see these values.</strong> Your profiles are kept in a public repository,{' '}
      <span class="mono">{repository}</span>.
    </p>
  );
}
