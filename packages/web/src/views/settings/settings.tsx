import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';

import type { Account, User } from '../../app/account/account.js';
import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { ConfigCreation } from '../../app/profiles/config-creation.js';
import type { DefaultRepositorySettings } from '../../app/profiles/default-repository-settings.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import type { Keeping } from '../../app/storage/kept-files.js';
import { DocsLink } from '../layout/docs-link.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { Banners } from '../profiles/profiles.js';
import { SyncNote } from '../profiles/sync-note.js';
import { AddProfilesChoice } from './add-profiles-choice.js';
import { CreateRepositoryForm } from './create-repository.js';
import { DefaultSettingsOffer, DefaultSettingsRow } from './default-repository-settings.js';

interface SuggestedRepository {
  readonly repository: string;
  readonly addProfiles: boolean;
}

interface ConnectFormProps {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  /** What the form opens with, in place of the repository the profiles are in. */
  readonly suggested: SuggestedRepository | undefined;
  readonly onClose: () => void;
  readonly onConnected: () => void;
}

function ConnectForm({ profiles, repositories, suggested, onClose, onConnected }: ConnectFormProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const source = profiles.source.value;
  const [repository, setRepository] = useState(
    suggested?.repository ?? (source.kind === 'repository' ? source.repository : ''),
  );
  const [path, setPath] = useState(suggested === undefined && source.kind === 'repository' ? source.path : '');
  const [addLocal, setAddLocal] = useState(suggested?.addProfiles ?? false);
  const [working, startConnecting] = usePendingAction();
  const error = profiles.connectError.value;
  const count = profiles.listings.value.length;
  const isPublic = repositories.publicRepositoryNamed(repository.trim()) !== undefined;
  const alreadyKeptThere =
    source.kind === 'repository' &&
    source.repository.toLowerCase() === repository.trim().toLowerCase() &&
    source.path === path.trim().replace(/^\/+|\/+$/gu, '');

  const connect = async (): Promise<void> => {
    const problem = await profiles.connect(repository, path, addLocal && !alreadyKeptThere);
    if (problem === undefined) {
      confirm('Config repository connected.');
      onConnected();
      onClose();
    }
  };

  return (
    <form
      class="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(startConnecting(connect));
      }}
    >
      <h2>Keep profiles on GitHub</h2>
      <p class="muted">
        Profiles live in a repository, so they follow you to any browser and keep their history. Each save is a commit
        to the repository's default branch.
      </p>
      <label class="form-field">
        <span>Repository</span>
        <input
          class="field mono"
          list="connect-repositories"
          required
          placeholder="owner/name, such as you/repotted-config"
          value={repository}
          onInput={(event) => {
            setRepository(event.currentTarget.value);
          }}
        />
        <datalist id="connect-repositories">
          {(repositories.list.value?.repositories ?? []).map((item) => (
            <option key={item.full_name} value={item.full_name} />
          ))}
        </datalist>
        <span class="muted small">
          Any repository the Repotted App is installed on, with the Contents permission. An empty one works.
        </span>
        {isPublic && (
          <span class="small">
            This repository is public: anyone can read everything in it, the names of your secrets included.
          </span>
        )}
      </label>
      <label class="form-field">
        <span>Folder in the repository</span>
        <input
          class="field mono"
          placeholder="The repository's root"
          value={path}
          onInput={(event) => {
            setPath(event.currentTarget.value);
          }}
        />
        <span class="muted small">
          Only YAML files sync, from this folder and the folders in it. Hidden folders such as .github stay out.
        </span>
      </label>
      {count > 0 && !alreadyKeptThere && (
        <AddProfilesChoice source={source} count={count} checked={addLocal} onChange={setAddLocal} />
      )}
      <ProblemNotice>{error}</ProblemNotice>
      <div class="form-actions">
        <PendingButton pending={working} class="button button-primary" type="submit">
          Use this repository
        </PendingButton>
        <button class="button button-quiet" type="button" disabled={working} onClick={onClose}>
          Cancel
        </button>
        {working && (
          <span class="muted small" role="status">
            Syncing with GitHub…
          </span>
        )}
      </div>
    </form>
  );
}

interface SettingsProps {
  readonly account: Account;
  readonly user: User;
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly keeping: Keeping;
  readonly creation: ConfigCreation;
  readonly assignments: RepositoryProfiles;
  readonly defaults: DefaultRepositorySettings;
  readonly onReviewDefaults: (repository: string) => void;
  readonly onEditDefaults: (repository: string) => void;
  readonly onSignOut: () => void;
}

export function SettingsPage({
  account,
  user,
  profiles,
  repositories,
  keeping,
  creation,
  assignments,
  defaults,
  onReviewDefaults,
  onEditDefaults,
  onSignOut,
}: SettingsProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const [choosingFolder, chooseFolder] = usePendingAction();
  const [movingToBrowser, moveToBrowser] = usePendingAction();
  const [form, setForm] = useState<'connect' | 'create' | undefined>(undefined);
  const [suggested, setSuggested] = useState<SuggestedRepository | undefined>(undefined);
  // The repository the profiles were just put in, which the default settings are offered for until they are put off.
  const [offered, setOffered] = useState<string | undefined>(undefined);
  const source = profiles.source.value;
  const kept = source.kind === 'repository' ? source.repository : undefined;
  const settingsOfKept = kept === undefined ? undefined : assignments.versionsTextOf(kept);
  useEffect(() => {
    if (kept === undefined) {
      defaults.forget();
    } else if (settingsOfKept !== undefined) {
      run(defaults.check(kept));
    }
  }, [defaults, kept, settingsOfKept]);
  const busy = profiles.profileWorkUnderWay.value;
  const onGitHub = source.kind === 'repository';
  const inFolder = source.kind === 'folder';
  const [addToFolder, setAddToFolder] = useState(false);
  const count = profiles.listings.value.length;

  return (
    <div class="page">
      <div class="page-body page-narrow">
        <div class="page-heading">
          <div>
            <h1>Settings</h1>
            <p class="muted">For the whole app, in this browser.</p>
          </div>
        </div>
        <Banners profiles={profiles} />

        <section class="settings-group" aria-labelledby="settings-account">
          <h2 id="settings-account">Account</h2>
          <div class="settings">
            <div class="setting-row">
              <img
                class="avatar"
                src={`https://avatars.githubusercontent.com/${encodeURIComponent(user.login)}?size=80`}
                alt=""
                width="40"
                height="40"
              />
              <div class="setting-text">
                <strong>{user.login}</strong>
                <span class="muted small">Signed in with the Repotted App</span>
              </div>
              <a class="button button-quiet" href={repottedAppInstallUrl} target="_blank" rel="noreferrer">
                Add repositories
              </a>
              <PendingButton
                pending={account.signingOut.value}
                class="button button-quiet"
                type="button"
                onClick={onSignOut}
              >
                Sign out
              </PendingButton>
            </div>
          </div>
        </section>

        <section class="settings-group" aria-labelledby="settings-profiles">
          <div>
            <h2 id="settings-profiles">Profiles</h2>
            <p class="muted small">Where your profiles are kept.</p>
          </div>
          {form === 'create' || creation.unfinished.value ? (
            <div class="settings">
              <CreateRepositoryForm
                creation={creation}
                login={user.login}
                profiles={profiles}
                onUseExisting={(repository) => {
                  setSuggested({ repository, addProfiles: creation.asked.value.addProfiles });
                  creation.forget();
                  setForm('connect');
                }}
                onClose={() => {
                  setForm(undefined);
                }}
                onConnected={(repository) => {
                  setOffered(repository);
                  setForm(undefined);
                }}
              />
            </div>
          ) : form === 'connect' ? (
            <div class="settings">
              <ConnectForm
                profiles={profiles}
                repositories={repositories}
                suggested={suggested}
                onClose={() => {
                  setForm(undefined);
                }}
                onConnected={() => {
                  // Read when the form closes, by when the profiles are kept in the repository.
                  const now = profiles.source.peek();
                  setOffered(now.kind === 'repository' ? now.repository : undefined);
                }}
              />
            </div>
          ) : (
            <>
              {kept !== undefined && offered === kept && (
                <DefaultSettingsOffer
                  defaults={defaults}
                  repository={kept}
                  onReview={onReviewDefaults}
                  onDismiss={() => {
                    setOffered(undefined);
                  }}
                />
              )}
              <div class="settings">
                {profiles.connectError.value !== undefined && (
                  <p class="setting-row problem" role="alert">
                    Couldn't change where profiles are kept: {profiles.connectError.value}
                  </p>
                )}
                {profiles.markProblem.value !== undefined && (
                  <p class="setting-row problem" role="alert">
                    {profiles.markProblem.value}
                  </p>
                )}
                <div class="setting-row">
                  <div class="setting-text">
                    <strong>
                      {onGitHub
                        ? 'In a GitHub repository'
                        : inFolder
                          ? 'In a folder on this computer'
                          : 'In this browser'}
                    </strong>
                    {onGitHub ? (
                      <span class="mono small">
                        {source.repository}
                        {source.path === '' ? '' : `/${source.path}`}
                      </span>
                    ) : inFolder ? (
                      <span class="mono small">{source.name}</span>
                    ) : (
                      <span class="muted small">
                        {keeping === 'visit-only'
                          ? 'This browser keeps no files for the site, so they last until the tab closes.'
                          : 'Only this browser has them. Clearing the site’s data deletes them.'}
                      </span>
                    )}
                    {profiles.sync.value.status !== 'failed' && <SyncNote profiles={profiles} />}
                  </div>
                  {onGitHub && (
                    <a
                      class="button button-quiet"
                      href={`https://github.com/${source.repository}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open on GitHub
                    </a>
                  )}
                </div>
                {kept !== undefined && (
                  <DefaultSettingsRow
                    defaults={defaults}
                    repository={kept}
                    profiles={profiles}
                    assignments={assignments}
                    onReview={onReviewDefaults}
                    onEdit={onEditDefaults}
                  />
                )}
                <div class="setting-row">
                  <div class="setting-text">
                    <strong>{onGitHub ? 'Use another repository' : 'Keep profiles on GitHub'}</strong>
                    <span class="muted small">Profiles follow you to any browser and keep their history.</span>
                  </div>
                  <button
                    class="button button-quiet"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      profiles.connectError.value = undefined;
                      creation.forget();
                      setForm('create');
                    }}
                  >
                    Create a repository…
                  </button>
                  <button
                    class="button button-quiet"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      profiles.connectError.value = undefined;
                      setSuggested(undefined);
                      setForm('connect');
                    }}
                  >
                    {onGitHub ? 'Change repository…' : 'Use a GitHub repository…'}
                  </button>
                </div>
                <div class="setting-row">
                  <div class="setting-text">
                    <strong>{inFolder ? 'Use another folder' : 'Keep profiles in a folder on this computer'}</strong>
                    {profiles.foldersSupported ? (
                      <>
                        <span class="muted small">
                          Profiles are files in a folder you pick, which other tools can read and change. Pick one that
                          holds only profiles: every YAML file in it and its subfolders is read as one. The browser may
                          ask again on a later visit before Repotted uses it.
                        </span>
                        {!inFolder && count > 0 && (
                          <label class="check small">
                            <input
                              type="checkbox"
                              checked={addToFolder}
                              onChange={(event) => {
                                setAddToFolder(event.currentTarget.checked);
                              }}
                            />
                            <span>
                              Add the {count === 1 ? 'profile' : `${count} profiles`} from{' '}
                              {source.kind === 'browser' ? (
                                'this browser'
                              ) : (
                                <span class="mono">{source.repository}</span>
                              )}
                            </span>
                          </label>
                        )}
                      </>
                    ) : (
                      <span class="muted small">
                        This browser can't give a site a folder. Chrome, Edge, and other Chromium browsers can.
                      </span>
                    )}
                  </div>
                  {profiles.foldersSupported && (
                    <PendingButton
                      pending={choosingFolder}
                      class="button button-quiet"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const before = profiles.source.value;
                        run(
                          chooseFolder(() =>
                            profiles.useFolder(addToFolder && !inFolder).then((failure) => {
                              if (failure === undefined && profiles.source.value !== before) {
                                confirm('Profiles folder connected.');
                              }
                            }),
                          ),
                        );
                      }}
                    >
                      {inFolder ? 'Change folder…' : 'Choose a folder…'}
                    </PendingButton>
                  )}
                </div>
                {(onGitHub || inFolder) && (
                  <div class="setting-row">
                    <div class="setting-text">
                      <strong>Keep profiles in this browser</strong>
                      <span class="muted small">
                        {onGitHub
                          ? 'The repository keeps every profile it has.'
                          : 'The folder keeps every profile it has.'}
                      </span>
                    </div>
                    <PendingButton
                      pending={movingToBrowser}
                      class="button button-quiet"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        run(
                          moveToBrowser(() =>
                            profiles.keepInBrowser().then(() => {
                              if (profiles.source.value.kind === 'browser') {
                                confirm('Profiles moved to this browser.');
                              }
                            }),
                          ),
                        );
                      }}
                    >
                      Use this browser
                    </PendingButton>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
        <section class="settings-group" aria-labelledby="settings-about">
          <h2 id="settings-about">About Repotted</h2>
          <div class="settings">
            <div class="setting-row">
              <div class="setting-text">
                <strong>Docs</strong>
                <span class="muted small">
                  What Repotted is for, what you can set, and how it is saved and applied.
                </span>
              </div>
              <DocsLink class="button button-quiet" href="https://docs.repotted.dev">
                Open the docs
              </DocsLink>
            </div>
            <div class="setting-row">
              <div class="setting-text">
                <strong>Repotted on GitHub</strong>
                <span class="muted small">Browse the code, report an issue, or contribute.</span>
                <span class="mono muted small">TheLunchTrae/repotted</span>
              </div>
              <a
                class="button button-quiet"
                href="https://github.com/TheLunchTrae/repotted"
                target="_blank"
                rel="noreferrer"
              >
                <span>
                  View on GitHub{' '}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M9 2h5v5M14 2 7 9M6 2H2v12h12v-4" />
                  </svg>
                </span>
                <span class="visually-hidden"> (opens in a new tab)</span>
              </a>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
