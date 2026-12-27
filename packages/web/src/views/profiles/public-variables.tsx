import type { JSX } from 'preact';

import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories, Repository } from '../../app/repositories/repositories.js';

interface PublicNoticeProps {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
}

function publicRepositoryOfProfiles({ profiles, repositories }: PublicNoticeProps): string | undefined {
  const source = profiles.source.value;
  return source.kind === 'repository' ? repositories.publicRepositoryNamed(source.repository) : undefined;
}

export function PublicVariablesNotice(props: PublicNoticeProps): JSX.Element | null {
  const repository = publicRepositoryOfProfiles(props);
  return repository === undefined ? null : (
    <p class="notice notice-drift public-variables">
      <strong>Anyone can see these values.</strong> Your profiles are kept in a public repository,{' '}
      <span class="mono">{repository}</span>.
    </p>
  );
}

/** Nothing for a public repository, whose workflows show the names of its secrets already. */
export function PublicSecretNamesNotice({
  repository,
  ...props
}: PublicNoticeProps & { readonly repository: Repository }): JSX.Element | null {
  const kept = repository.private ? publicRepositoryOfProfiles(props) : undefined;
  return kept === undefined ? null : (
    <p class="notice notice-drift public-variables">
      <strong>Anyone can see these names.</strong> This repository is private, but your profiles are kept in a public
      repository, <span class="mono">{kept}</span>.
    </p>
  );
}
