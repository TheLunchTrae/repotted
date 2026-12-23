import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { ownSettingsPage, repositoryAddress, repositoryInAddress } from '../../app/navigation/addressed-repository.js';
import type { Router } from '../../app/navigation/router.js';
import type { EditorPlace } from '../../app/profile-editor/profile-editor.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { type RepositoryProfiles, shownProfileName } from '../../app/repositories/repository-profiles.js';
import { Link } from '../layout/link.js';
import { Loading } from '../layout/loading.js';
import { useNotifications } from '../layout/notifications.js';
import { run } from '../layout/run.js';
import { InvalidProfile } from '../profile-editor/invalid-profile.js';
import { ProfileSettings } from '../profile-editor/profile-editor.js';
import { RepairProfile } from '../profile-editor/profile-repair.js';

interface OwnSettingsProps {
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly router: Router;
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
      <p class="notice notice-problem" role="alert">
        {reason}
      </p>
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
export function OwnSettingsPage({ repositories, profiles, assignments, router }: OwnSettingsProps): JSX.Element {
  const notifications = useNotifications();
  const [landOn, setLandOn] = useState<EditorPlace | undefined>(undefined);
  const named = repositoryInAddress(router.search.value)?.toLowerCase();
  const list = repositories.list.value;
  const repository = list?.repositories.find((item) => item.full_name.toLowerCase() === named)?.full_name;
  const file = repository === undefined ? undefined : assignments.ownSettingsFileOf(repository);
  const listed = profiles.listed.value;
  const under = repository === undefined ? [] : assignments.profilesUnderOwnSettingsOf(repository);
  const layers = under.join('\n');
  useEffect(() => {
    if (listed && repository !== undefined && file !== undefined) {
      run(
        profiles.openOwnSettings(repository, file, () =>
          assignments.profilesUnderOwnSettingsOf(repository).map((profilePath) => assignments.fileOf(profilePath)),
        ),
      );
    }
  }, [profiles, assignments, listed, repository, file, layers]);
  const editor = repository === undefined ? undefined : profiles.ownSettingsEditor(repository);
  if (repository === undefined) {
    return (
      <div class="page">
        <div class="page-body">
          {list === undefined ? (
            repositories.error.value === undefined ? (
              <Loading>Reading your repositories…</Loading>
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
                <Link router={router} to="/">
                  Go to your repositories
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    );
  }
  const save = async (): Promise<void> => {
    const repair = editor?.repair.peek();
    await profiles.saveOwnSettings(repository);
    if (editor === undefined || editor.saveError.peek() !== undefined || repair?.saveError.peek() !== undefined) {
      return;
    }
    notifications?.show({
      message: `Own settings of ${repository} saved.`,
      detail: 'Review an apply to change the repository.',
    });
    // Unless the file still needs putting right, or another page was opened while the save ran.
    if (repair === undefined && router.path.peek() === ownSettingsPage) {
      router.go(repositoryAddress(repository));
    }
  };
  return (
    <div class="page">
      <article class="page-body" aria-labelledby="own-settings-title">
        <p>
          <Link router={router} to={repositoryAddress(repository)}>
            Back to repositories
          </Link>
        </p>
        <div class="page-heading">
          <div>
            <h1 id="own-settings-title">
              Own settings of <span class="mono">{repository}</span>
            </h1>
            <p class="muted">
              {under.length === 0
                ? 'They apply to this repository alone.'
                : `They apply to this repository alone, over ${under.map(shownProfileName).join(', ')}.`}{' '}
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
          <Loading>Reading its own settings…</Loading>
        ) : editor.repair.value !== undefined ? (
          <RepairProfile editor={editor} save={save} />
        ) : editor.loadError.value !== undefined ? (
          <>
            <p class="notice notice-problem" role="alert">
              {editor.loadError.value}
            </p>
            {editor.dirty.value && (
              <p>
                You have changes that are not saved. They come back once that is put right.{' '}
                <button
                  class="link"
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
          <>
            {editor.configurationProblems.value.length > 0 && (
              <InvalidProfile
                editor={editor}
                onGoTo={(place) => {
                  // A new object each time, so the same link goes again.
                  setLandOn({ ...place });
                }}
              />
            )}
            <ProfileSettings
              key={editor.file}
              name={`Own settings of ${repository}`}
              editor={editor}
              landOn={landOn}
              onLanded={() => {
                setLandOn(undefined);
              }}
              ownerTypeHasPushRulesets={editor.ownerType.value !== 'user'}
              saving={{
                save,
                discardDraft: () => Promise.resolve(),
                onGitHub: profiles.source.value.kind === 'repository',
              }}
            />
          </>
        )}
      </article>
    </div>
  );
}
