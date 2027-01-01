import type { JSX } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';

import {
  ownSettingsPage,
  repositoryAddress,
  repositoryInAddress,
  tabInAddress,
} from '../../app/navigation/addressed-repository.js';
import type { Router } from '../../app/navigation/router.js';
import { defaultRepositorySettingsFile, writeDefaultRepositorySettings } from '../../app/profiles/built-in-profile.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { type RepositoryProfiles, shownProfileName } from '../../app/repositories/repository-profiles.js';
import { Link } from '../layout/link.js';
import { loadingTexts } from '../layout/loading-lines.js';
import { Loading, LoadingLine } from '../layout/loading.js';
import { useNotifications } from '../layout/notifications.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { ProfileSettings } from '../profile-editor/profile-editor.js';
import { RepairProfile } from '../profile-editor/profile-repair.js';
import { SecretNamesNotice } from '../profile-editor/secret-names.js';
import { PublicSecretNamesNotice } from '../profiles/public-variables.js';

interface OwnSettingsProps {
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly router: Router;
  /** The one Repotted has default settings for, which its own settings change. It may not be in the list yet. */
  readonly repositoryWithDefaults: string | undefined;
  /** Where the page was opened from, which it goes back to. */
  readonly openedFrom: '/' | '/settings';
}

function CannotRead({
  reason,
  retry,
}: {
  readonly reason: string;
  readonly retry: () => Promise<unknown>;
}): JSX.Element {
  return (
    <>
      <ProblemNotice>{reason}</ProblemNotice>
      <p>
        <button
          class="button"
          type="button"
          onClick={() => {
            run(retry());
          }}
        >
          Try again
        </button>
      </p>
    </>
  );
}

/** One repository's own settings, over what its profiles set. Saving changes nothing on GitHub until an apply. */
export function OwnSettingsPage({
  repositories,
  profiles,
  assignments,
  router,
  repositoryWithDefaults,
  openedFrom,
}: OwnSettingsProps): JSX.Element {
  const notifications = useNotifications();
  const named = repositoryInAddress(router.search.value)?.toLowerCase();
  const list = repositories.list.value;
  const overDefaults = named !== undefined && named === repositoryWithDefaults?.toLowerCase();
  const listedRepository = list?.repositories.find((item) => item.full_name.toLowerCase() === named);
  const repository = listedRepository?.full_name ?? (overDefaults ? repositoryWithDefaults : undefined);
  const tab = tabInAddress(router.search.value);
  const landOn = useMemo(() => (tab === undefined ? undefined : ({ kind: 'tab', tab } as const)), [tab]);
  const file = repository === undefined ? undefined : assignments.ownSettingsFileOf(repository);
  const listed = profiles.listed.value;
  const under = repository === undefined ? [] : assignments.profilesUnderOwnSettingsOf(repository);
  const layers = under.join('\n');
  useEffect(() => {
    if (listed && repository !== undefined && file !== undefined) {
      run(
        writeDefaultRepositorySettings().then(() =>
          profiles.openOwnSettings(
            repository,
            file,
            () => [
              ...(overDefaults ? [defaultRepositorySettingsFile] : []),
              ...assignments
                .profilesUnderOwnSettingsOf(repository)
                .map((profilePath) => assignments.fileOf(profilePath)),
            ],
            () => repositories.ownerTypeOf(repository),
          ),
        ),
      );
    }
  }, [profiles, assignments, repositories, listed, repository, file, layers, overDefaults]);
  const editor = repository === undefined ? undefined : profiles.ownSettingsEditor(repository);
  if (repository === undefined) {
    return (
      <div class="page">
        <div class="page-body">
          {list === undefined ? (
            repositories.error.value === undefined ? (
              <Loading>
                <LoadingLine {...loadingTexts.repositories} />
              </Loading>
            ) : (
              <CannotRead
                reason={`Couldn't read your repositories: ${repositories.error.value}`}
                retry={() => repositories.load()}
              />
            )
          ) : (
            <>
              <h1>That repository isn't in your list</h1>
              <p>
                <Link class="link" router={router} to="/">
                  Go to your repositories
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    );
  }
  const goesBackTo = openedFrom === '/settings' ? openedFrom : repositoryAddress(repository);
  const overThese = [
    ...(overDefaults ? ["Repotted's default repository settings"] : []),
    ...under.map(shownProfileName),
  ];
  const save = async (): Promise<void> => {
    const repair = editor?.repair.peek();
    await profiles.saveOwnSettings(repository);
    if (editor === undefined || editor.saveError.peek() !== undefined || repair?.saveError.peek() !== undefined) {
      return;
    }
    notifications?.show({
      message: `Own settings of ${repository} saved.`,
      detail: 'Nothing changes on GitHub until you review an apply.',
    });
    // Unless the file still needs putting right, or another page was opened while the save ran.
    if (repair === undefined && router.path.peek() === ownSettingsPage) {
      router.go(goesBackTo);
    }
  };
  return (
    <div class="page">
      <article class="page-body" aria-labelledby="own-settings-title">
        <p>
          <Link class="link back-link" router={router} to={goesBackTo}>
            {openedFrom === '/settings' ? 'Back to settings' : 'Back to repositories'}
          </Link>
        </p>
        <div class="page-heading">
          <div>
            <h1 id="own-settings-title">
              Own settings of <span class="mono">{repository}</span>
            </h1>
            <p class="muted">
              {overThese.length === 0
                ? 'They apply to this repository alone.'
                : `They apply to this repository alone, over ${overThese.join(', ')}.`}{' '}
              Nothing changes on GitHub until you review an apply.
            </p>
          </div>
        </div>
        {!listed && profiles.listingError.value !== undefined ? (
          <CannotRead
            reason={`Couldn't list the profiles: ${profiles.listingError.value}`}
            retry={() => profiles.refresh()}
          />
        ) : editor === undefined ||
          (!editor.loaded.value && editor.loadError.value === undefined && editor.repair.value === undefined) ? (
          <Loading>
            <LoadingLine {...loadingTexts.ownSettings} />
          </Loading>
        ) : editor.repair.value !== undefined ? (
          <RepairProfile editor={editor} save={save} />
        ) : editor.loadError.value !== undefined ? (
          <>
            <ProblemNotice>{editor.loadError.value}</ProblemNotice>
            {editor.dirty.value && (
              <p>
                You have changes that are not saved. They come back once that is put right.{' '}
                <button
                  class="link link-in-text"
                  type="button"
                  onClick={() => {
                    run(editor.resetAll());
                  }}
                >
                  Reset them
                </button>
              </p>
            )}
          </>
        ) : (
          <SecretNamesNotice.Provider
            value={
              listedRepository === undefined ? null : (
                <PublicSecretNamesNotice
                  repository={listedRepository}
                  profiles={profiles}
                  repositories={repositories}
                />
              )
            }
          >
            <ProfileSettings
              key={editor.file}
              name={`Own settings of ${repository}`}
              editor={editor}
              sharedDefinitions={{ profiles, router }}
              listsConfigurationProblems
              landOn={landOn}
              saving={{
                save,
                discardDraft: () => Promise.resolve(),
                onGitHub: profiles.source.value.kind === 'repository',
              }}
            />
          </SecretNamesNotice.Provider>
        )}
      </article>
    </div>
  );
}
