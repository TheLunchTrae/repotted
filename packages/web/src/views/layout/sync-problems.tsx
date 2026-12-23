import type { JSX } from 'preact';

import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { Banners } from '../profiles/profiles.js';
import { RepositoriesProblems } from '../repositories/repositories.js';

interface SyncProblemsProps {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly pageShowsProfileProblems: boolean;
  readonly pageShowsRepositoryProblems: boolean;
}

/** What the header's sync ran into, less what the page under it already says. */
export function SyncProblems({
  profiles,
  repositories,
  pageShowsProfileProblems,
  pageShowsRepositoryProblems,
}: SyncProblemsProps): JSX.Element {
  return (
    <div class="shell-notice sync-problems">
      {!pageShowsProfileProblems && <Banners profiles={profiles} />}
      {!pageShowsRepositoryProblems && <RepositoriesProblems repositories={repositories} />}
    </div>
  );
}
