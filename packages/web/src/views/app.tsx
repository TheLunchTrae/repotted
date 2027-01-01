import { computed, type ReadonlySignal } from '@preact/signals';
import { type GitHub, parseRepo, sameName } from '@repotted/core';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { Account, User } from '../app/account/account.js';
import { ApplyQueue } from '../app/apply/apply-queue.js';
import { Apply } from '../app/apply/apply.js';
import { BatchApply } from '../app/apply/batch-apply.js';
import { Comparison } from '../app/apply/comparison.js';
import { VariableUpdate } from '../app/apply/variable-update.js';
import {
  AddressedRepository,
  ownSettingsAddress,
  ownSettingsPage,
  repositoryAddress,
} from '../app/navigation/addressed-repository.js';
import type { Router } from '../app/navigation/router.js';
import { Notifications } from '../app/notifications.js';
import { repositoryFoldersKey } from '../app/preferences/preference-changes.js';
import type { BrowserPreferences } from '../app/preferences/preferences.js';
import { SharedPreferences } from '../app/preferences/shared-preferences.js';
import { BranchPreview } from '../app/profiles/branch-preview.js';
import { defaultRepositorySettingsFile, writeDefaultRepositorySettings } from '../app/profiles/built-in-profile.js';
import { ConfigCreation } from '../app/profiles/config-creation.js';
import { ConfigDiscovery } from '../app/profiles/config-discovery.js';
import { configTopic } from '../app/profiles/config-marker.js';
import { DefaultRepositorySettings } from '../app/profiles/default-repository-settings.js';
import { definitionTypes } from '../app/profiles/definition-types.js';
import type { LocalFolders } from '../app/profiles/local-folder.js';
import { Profiles } from '../app/profiles/profiles.js';
import { ApplyAfterSave } from '../app/repositories/apply-after-save.js';
import { AssignedProfiles } from '../app/repositories/assigned-profiles.js';
import { reviewAssignedProfiles } from '../app/repositories/profile-reviews.js';
import { Repositories } from '../app/repositories/repositories.js';
import { RepositoryProfiles } from '../app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../app/repositories/saved-assignments.js';
import { VariablesOnGitHub } from '../app/repositories/variables-on-github.js';
import type { Keeping } from '../app/storage/kept-files.js';
import { until } from '../app/until.js';
import { SignIn } from './account/sign-in.js';
import { ApplyPage } from './apply/apply.js';
import { BatchPage } from './apply/batch.js';
import { ComparePage } from './apply/compare.js';
import { QueueStatus } from './apply/queue-status.js';
import { LeaveQuestionDialog } from './layout/leave-question.js';
import { Link } from './layout/link.js';
import { NotificationContext, Toasts } from './layout/notifications.js';
import { ReturnToTop } from './layout/return-to-top.js';
import { run } from './layout/run.js';
import { Shell } from './layout/shell.js';
import { SyncButton } from './layout/sync-button.js';
import { SyncProblems } from './layout/sync-problems.js';
import { ApplyAfterSaveDialog } from './profiles/apply-after-save.js';
import { BranchPreviewPage } from './profiles/branch-preview.js';
import { DefinitionsPage } from './profiles/definitions.js';
import { FoundConfig } from './profiles/found-config.js';
import { SignOutQuestion } from './profiles/leave.js';
import { ProfilesPage } from './profiles/profiles.js';
import { VariableUpdateDialog } from './profiles/variable-update.js';
import { OwnSettingsPage } from './repositories/own-settings.js';
import { RepositoriesPage, useHideConfirmation } from './repositories/repositories.js';
import { SettingsPage } from './settings/settings.js';

const titles: Readonly<Record<string, string>> = {
  '/': 'Repositories',
  '/profiles': 'Profiles',
  '/profiles/new': 'New profile',
  '/settings': 'Settings',
  '/compare': 'Compare',
  '/apply': 'Apply',
  '/batch': 'Apply to several',
  [ownSettingsPage]: 'Own settings',
};

const profilePagePaths: ReadonlySet<string> = new Set([
  '/profiles',
  ...definitionTypes.map((definition) => definition.path),
]);

interface AppProps {
  readonly account: Account;
  readonly github: GitHub;
  readonly preferences: BrowserPreferences;
  readonly router: Router;
  readonly keeping: ReadonlySignal<Keeping>;
  /** Resolves once the files written so far are kept, or can't be. */
  readonly filesKept: () => Promise<void>;
  readonly folders: LocalFolders;
}

function SignedIn({
  account,
  github,
  preferences,
  router,
  keeping,
  filesKept,
  folders,
  user,
}: AppProps & { readonly user: User }): JSX.Element {
  const notifications = useMemo(() => new Notifications(), []);
  // The top page of the section each page's apply was started in: Settings for one of the config repository's default settings.
  const applyStartedIn = useRef({ '/apply': '/', '/batch': '/' });
  const ownSettingsOpenedFrom = useRef<'/' | '/settings'>('/');
  const {
    repositories,
    profiles,
    assignments,
    discovery,
    comparison,
    apply,
    batch,
    queue,
    creation,
    defaults,
    preview,
    reviewProfiles,
    applyAfterSave,
    variableUpdate,
    variablesOnGitHub,
  } = useMemo(() => {
    const refusedWhileKeeping = (lists: SharedPreferences): void => {
      account.gitHubRefusedSignIn(lists.savesToGitHub.peek() !== undefined);
    };
    // The hidden repositories and owners follow the profiles: to their repository, or this browser. Using
    // the profiles' place from the start means the first list shows what that place hides. Folders follow them
    // too, but which folders are closed stays in this browser, so opening one commits nothing.
    const shared: SharedPreferences = new SharedPreferences(
      github,
      preferences,
      () => {
        refusedWhileKeeping(shared);
      },
      (keys, destination) => {
        if (keys.includes(repositoryProfilesKey)) {
          notifications.show({
            message: 'Repository profiles saved.',
            detail: destination === 'repository' ? 'Synced with GitHub.' : 'Saved in this browser.',
          });
        }
      },
    );
    const refused = (): void => {
      refusedWhileKeeping(shared);
    };
    const kept = new Profiles(github, preferences, refused, folders);
    const sharedRead = shared.use(kept.source.value);
    run(sharedRead);
    // Which profiles each repository uses follows the profiles too, since it names them by their paths.
    const assigned = new RepositoryProfiles(shared, kept);
    shared.tellVariablesBy(assigned.isVariable);
    const sayApplied = (count: number): void => {
      notifications.show({ message: `Applied to ${count === 1 ? '1 repository' : `${count} repositories`}.` });
    };
    // Every write to a repository's setup goes through the one queue, which outlasts the pages that add to it.
    const queued = new ApplyQueue({
      github,
      account: user.login.toLowerCase(),
      onSignedOut: refused,
      assignments: assigned,
      now: Date.now,
      filesKept,
      // Its own settings are among what a repository uses, and only the list of profiles tells of them.
      assignmentsLoaded: Promise.all([sharedRead, kept.firstListing]).then(() => undefined),
      profilesMoved: () => kept.moveFinished(),
      hasUnsavedRecords: computed(() => shared.savesToGitHub.value !== undefined),
      onApplied: sayApplied,
    });
    kept.trackUse(new AssignedProfiles(shared, assigned, queued));
    // An apply that is written whole has nothing left to show, so its page gives way to its section's top page.
    const backToSection = (page: Apply | BatchApply, path: '/apply' | '/batch', count: number): void => {
      sayApplied(count);
      run(page.close());
      if (router.path.peek() === path) {
        router.go(applyStartedIn.current[path], { landOnTop: true, withoutAsking: true });
      }
    };
    const applying: Apply = new Apply(
      github,
      refused,
      (work) => kept.write(work),
      assigned,
      queued,
      () => {
        backToSection(applying, '/apply', 1);
      },
    );
    const batching: BatchApply = new BatchApply(
      github,
      refused,
      assigned,
      (count) => {
        backToSection(batching, '/batch', count);
      },
      queued,
    );
    const reviewProfiles = (names: readonly string[], startedIn = '/'): string | undefined => {
      // Only the list of profiles tells which repositories have settings of their own.
      if (!assigned.areProfilesListed.peek()) {
        return 'Your profiles are still being read.';
      }
      const review = reviewAssignedProfiles(names, assigned, applying, batching);
      run(review.work);
      applyStartedIn.current[review.path] = startedIn;
      router.go(review.path);
      return undefined;
    };
    const listed = new Repositories(github, user, shared, preferences, refused, reviewProfiles, assigned);
    for (const page of [applying, batching]) {
      page.tellOwnerTypesBy((repository) => listed.ownerTypeOf(repository));
    }
    const updating = new VariableUpdate(github, refused, assigned, queued);
    return {
      repositories: listed,
      profiles: kept,
      assignments: assigned,
      discovery: new ConfigDiscovery(github, user.login, kept, refused, (repository) => {
        notifications.show({
          message: `Your profiles are in ${repository}.`,
          detail: `Repotted found it by its ${configTopic} topic. Settings changes where profiles are kept.`,
          staysLonger: true,
        });
      }),
      comparison: new Comparison(github, refused, assigned.fillers),
      apply: applying,
      batch: batching,
      queue: queued,
      creation: new ConfigCreation(github, user.login, kept, refused, () => {
        run(listed.load());
      }),
      defaults: new DefaultRepositorySettings(github, refused, assigned),
      preview: new BranchPreview(github, kept, refused),
      reviewProfiles,
      variablesOnGitHub: new VariablesOnGitHub(github, refused),
      variableUpdate: updating,
      applyAfterSave: new ApplyAfterSave(assigned, shared, {
        onceRepositoriesListed: () => listed.onceListed(),
        canAsk: () => profilePagePaths.has(router.path.peek()),
        say: (confirmation) => {
          notifications.show(confirmation);
        },
        askWhereToUpdate: (variable) => {
          run(updating.open(variable));
        },
      }),
    };
  }, [account, github, preferences, filesKept, folders, user, router, notifications]);
  useHideConfirmation(repositories, notifications);
  const address = useMemo(() => new AddressedRepository(repositories, router), [repositories, router]);
  // A page link opens the page at its top, so neither the profile nor the repository last open comes back with it.
  useEffect(
    () =>
      router.onTopOfPage(() => {
        run(profiles.select(undefined));
        repositories.dropOpened();
      }),
    [router, profiles, repositories],
  );
  useEffect(() => {
    run(repositories.load());
    run(profiles.refresh());
  }, [repositories, profiles]);
  useEffect(() => {
    run(queue.load());
  }, [queue]);
  // Looked for once the first list arrives, since it carries each repository's topics.
  const listed = repositories.list.value;
  useEffect(() => {
    if (listed !== undefined) {
      run(discovery.look(listed.repositories));
    }
  }, [discovery, listed]);
  const source = profiles.source.value;
  useEffect(() => {
    run(repositories.preferences.use(source));
  }, [repositories, source]);
  // Each profile a repository uses is read again whenever the profiles or the lists change.
  const listings = profiles.listings.value;
  const savedAssignments = repositories.preferences.read(repositoryProfilesKey);
  const savedFolders = repositories.preferences.read(repositoryFoldersKey);
  useEffect(() => {
    run(assignments.check());
  }, [assignments, listings, savedAssignments, savedFolders]);
  const [repositoryToCapture, setRepositoryToCapture] = useState<string | undefined>(undefined);
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent): void => {
      if (
        profiles.unsaved.value.size > 0 ||
        apply.secretValues.holdsTyped ||
        batch.secrets.values.holdsTyped ||
        queue.holdsSecretValues.value ||
        apply.editor.value?.dirty.value === true ||
        batch.editor.value?.dirty.value === true ||
        profiles.backgroundChanges.underWay.value.length > 0 ||
        profiles.captures.underWay.value.length > 0 ||
        creation.working.value !== undefined ||
        repositories.preferences.savesToGitHub.value !== undefined ||
        // Not kept in this browser, so closing the tab would lose them.
        (keeping.value !== 'keeping' && (profiles.savesToGitHub.value !== undefined || queue.running.value))
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', ask);
    return () => {
      window.removeEventListener('beforeunload', ask);
    };
  }, [profiles, repositories, creation, apply, batch, queue, keeping]);
  // However the sign-in ended, no value outlasts it. The queue keeps the names of the secrets left unset, which a
  // page that closes would drop as shown.
  useEffect(
    () => () => {
      run(queue.forgetSecretValues());
      run(apply.close());
      run(batch.close());
    },
    [apply, batch, queue],
  );
  const path = router.path.value;
  useEffect(() => {
    if (!profilePagePaths.has(path)) {
      applyAfterSave.offer.value = undefined;
      variableUpdate.close();
    }
  }, [applyAfterSave, variableUpdate, path]);
  // The page that waits for its apply says how far it is, so the header's card would say it twice.
  const waitingOnItsPage =
    (path === '/apply' && apply.state.value.kind === 'applying') ||
    (path === '/batch' && batch.state.value.kind === 'applying');
  const library = definitionTypes.find((definition) => definition.path === path);
  const previewedBranch = path === '/profiles' ? (new URLSearchParams(router.search.value).get('preview') ?? '') : '';
  // A preview is of the profiles' repository, so it goes when they are kept somewhere else, before
  // the one the address asks for opens of the new one.
  useEffect(() => {
    run(preview.close());
  }, [source, preview]);
  useEffect(() => {
    if (previewedBranch !== '') {
      run(preview.open(previewedBranch));
    } else if (path !== '/compare') {
      // A comparison made from the preview comes back to it, so the preview waits while one is open.
      run(preview.close());
    }
  }, [previewedBranch, path, preview, source]);
  // A comparison is put away with its page, so one still being made shows nothing later.
  useEffect(() => {
    if (path !== '/compare') {
      comparison.close();
    }
    // Pending applies belong to their pages; a write already under way finishes.
    if (path !== '/apply') {
      run(apply.close());
    }
    if (path !== '/batch') {
      run(batch.close());
    }
    if (path !== ownSettingsPage) {
      ownSettingsOpenedFrom.current = '/';
    }
  }, [path, comparison, apply, batch]);
  useEffect(() => {
    if (path !== '/profiles/new') {
      setRepositoryToCapture(undefined);
    }
  }, [path]);
  const [variableToShare, setVariableToShare] = useState<{ readonly name: string; readonly value: string } | undefined>(
    undefined,
  );
  const atNewVariable = path === '/variables' && new URLSearchParams(router.search.value).has('new');
  useEffect(() => {
    if (!atNewVariable) {
      setVariableToShare(undefined);
    }
  }, [atNewVariable]);
  const [showsSyncProblems, setShowsSyncProblems] = useState(false);
  useEffect(() => {
    setShowsSyncProblems(false);
  }, [path]);
  const title = library?.title ?? titles[path];
  useEffect(() => {
    document.title = title === undefined ? 'Repotted' : `${title} - Repotted`;
  }, [title]);
  const isWriting = (): boolean =>
    queue.running.value ||
    creation.working.value !== undefined ||
    profiles.savingToGitHub.value ||
    repositories.preferences.savingToGitHub.value ||
    profiles.backgroundChanges.underWay.value.length > 0;
  const [leaving, setLeaving] = useState(false);
  const [signOutBlockedWhileWriting, setSignOutBlockedWhileWriting] = useState(false);
  // Once the writes it waited for end, a later one says nothing of a sign-out.
  const stillWriting = isWriting();
  useEffect(() => {
    if (!stillWriting) {
      setSignOutBlockedWhileWriting(false);
    }
  }, [stillWriting]);
  // The queue is the account's, so what it still holds goes with the sign-in.
  const leave = (): void => {
    // Asked again here: a write may have started while the question about unsaved changes was open.
    if (isWriting()) {
      setLeaving(false);
      setSignOutBlockedWhileWriting(true);
      return;
    }
    profiles.captures.stopAll();
    run(Promise.all([apply.close(), batch.close(), queue.discardAll()]).then(() => account.signOut()));
  };
  // Signing out drops what the profiles' editors hold, so unsaved changes are asked about first,
  // and it ends the sign-in that an apply or a save still under way needs.
  const signOut = (): void => {
    if (isWriting()) {
      setSignOutBlockedWhileWriting(true);
      return;
    }
    setSignOutBlockedWhileWriting(false);
    if (
      profiles.unsaved.value.size > 0 ||
      profiles.savesToGitHub.value !== undefined ||
      repositories.preferences.savesToGitHub.value !== undefined
    ) {
      setLeaving(true);
    } else {
      leave();
    }
  };
  const reviewSaved = (names: readonly string[]): void => {
    const problem = reviewProfiles(names, router.path.peek());
    if (problem !== undefined) {
      notifications.show({ message: problem, detail: 'When that finishes, review an apply from Repositories.' });
    }
  };
  const enterSecretValues = async (repository: string): Promise<void> => {
    // The card is there as soon as the app opens, before the profiles are read.
    await until(() => assignments.areProfilesListed.value);
    if (assignments.profilesOf(repository).length === 0) {
      // It was applied with a profile the repository doesn't use, which only the person can pick again.
      router.go(repositoryAddress(repository));
      return;
    }
    router.go('/apply', {
      onLeave: () => {
        run(reviewAssignedProfiles([repository], assignments, apply, batch).work);
        applyStartedIn.current['/apply'] = '/';
      },
    });
  };
  // The account menu, where this is also said, closes with the question, so it is said on the page too.
  const signOutProblem =
    signOutBlockedWhileWriting && isWriting()
      ? `Changes are being written to GitHub. Sign out once the ${queue.running.value ? 'apply' : 'save'} has finished.`
      : account.signOutError.value;
  return (
    <NotificationContext.Provider value={notifications}>
      <Shell
        status={
          <>
            <QueueStatus
              queue={queue}
              profiles={profiles}
              preferences={repositories.preferences}
              router={router}
              hidesApplies={waitingOnItsPage}
              keepsFiles={keeping.value === 'keeping'}
              onEnterValues={(repository) => {
                run(enterSecretValues(repository));
              }}
            />
            <SyncButton
              profiles={profiles}
              repositories={repositories}
              onFinished={() => {
                setShowsSyncProblems(true);
              }}
            />
          </>
        }
        account={account}
        user={user}
        router={router}
        onSignOut={signOut}
      >
        {signOutProblem !== undefined && (
          <p class="notice notice-problem shell-notice" role="alert">
            {signOutProblem}
          </p>
        )}
        {showsSyncProblems && (
          <SyncProblems
            profiles={profiles}
            repositories={repositories}
            pageShowsProfileProblems={
              path === '/settings' ||
              path === '/profiles/new' ||
              library !== undefined ||
              (path === '/profiles' && previewedBranch === '')
            }
            pageShowsRepositoryProblems={path === '/'}
          />
        )}
        <LeaveQuestionDialog router={router} />
        <FoundConfig discovery={discovery} profiles={profiles} />
        {repositories.moveReviewNotice.value !== undefined && (
          <div class="notice notice-drift shell-notice" role="status">
            <p>{repositories.moveReviewNotice.value}</p>
            <button
              class="button button-quiet button-small"
              type="button"
              onClick={() => {
                repositories.moveReviewNotice.value = undefined;
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        {leaving && (
          <SignOutQuestion
            profiles={profiles}
            preferences={repositories.preferences}
            keepsFiles={keeping.value === 'keeping'}
            onLeave={leave}
            onClose={() => {
              setLeaving(false);
            }}
          />
        )}
        {keeping.value === 'stopped' && (
          <p class="notice notice-problem shell-notice" role="alert">
            This browser stopped keeping your changes, as it does when its storage is full. What you change now lasts
            until this tab closes. Free some space, then reload the page.
          </p>
        )}
        {path === '/' ? (
          <RepositoriesPage
            repositories={repositories}
            address={address}
            profiles={profiles}
            assignments={assignments}
            variablesOnGitHub={variablesOnGitHub}
            handlers={{
              onMakeShared: (variable) => {
                setVariableToShare(variable);
                router.go('/variables?new');
              },
              onCapture: (repository) => {
                setRepositoryToCapture(repository);
                router.go('/profiles/new');
              },
              onBatch: (names, profile) => {
                run(
                  (profile === 'once' ? batch.startWithoutProfile(names) : batch.start(names, profile)).then(() => {
                    // The selection has done its work once a batch started from it holds the repositories.
                    if (batch.state.value.kind === 'reviewed' || batch.state.value.kind === 'editing') {
                      repositories.deselectAll();
                    }
                  }),
                );
                applyStartedIn.current['/batch'] = '/';
                router.go('/batch');
              },
              onApply: (repository, profile) => {
                run(profile === 'once' ? apply.startWithoutProfile(repository) : apply.start(repository, profile));
                applyStartedIn.current['/apply'] = '/';
                router.go('/apply');
              },
              onApplyImport: async (repository, fileName, text) => {
                const start = await apply.startFromImport(repository, fileName, text);
                if (start.kind === 'started') {
                  applyStartedIn.current['/apply'] = '/';
                  router.go('/apply');
                }
                return start.kind === 'refused' ? start.problem : undefined;
              },
              onBatchImport: async (names, fileName, text) => {
                const start = await batch.startFromImport(names, fileName, text);
                if (start.kind === 'started') {
                  // The selection has done its work once a batch started from it holds the repositories.
                  repositories.deselectAll();
                  applyStartedIn.current['/batch'] = '/';
                  router.go('/batch');
                }
                return start.kind === 'refused' ? start.problem : undefined;
              },
              onApplyProfiles: (repository, files) => {
                run(apply.startFromProfiles(repository, files));
                applyStartedIn.current['/apply'] = '/';
                router.go('/apply');
              },
              onReviewProfiles: reviewProfiles,
              onEditOwnSettings: (repository, tab) => {
                ownSettingsOpenedFrom.current = '/';
                router.go(ownSettingsAddress(repository, tab));
              },
              onCompare: (repository, profile) => {
                run(comparison.compare(repository, profile));
                router.go('/compare');
              },
            }}
          />
        ) : path === ownSettingsPage ? (
          <OwnSettingsPage
            repositories={repositories}
            profiles={profiles}
            assignments={assignments}
            router={router}
            repositoryWithDefaults={
              source.kind === 'repository' && sameName(parseRepo(source.repository).owner, user.login)
                ? source.repository
                : undefined
            }
            openedFrom={ownSettingsOpenedFrom.current}
          />
        ) : path === '/batch' ? (
          <BatchPage
            batch={batch}
            profiles={profiles}
            assignments={assignments}
            router={router}
            earlierApplies={queue.earlierThan(batch)}
          />
        ) : path === '/apply' ? (
          <ApplyPage
            apply={apply}
            repositories={repositories}
            profiles={profiles}
            assignments={assignments}
            router={router}
            earlierApplies={queue.earlierThan(apply)}
          />
        ) : path === '/compare' ? (
          <ComparePage comparison={comparison} router={router} />
        ) : previewedBranch !== '' ? (
          <BranchPreviewPage
            preview={preview}
            repositories={repositories}
            router={router}
            branch={previewedBranch}
            onCompare={(repository, profile) => {
              run(comparison.compare(repository, profile));
              router.go('/compare');
            }}
          />
        ) : library !== undefined ? (
          <DefinitionsPage
            key={library.kind}
            library={library}
            profiles={profiles}
            repositories={repositories}
            assignments={assignments}
            newVariable={variableToShare}
            applyAfterSave={applyAfterSave}
            router={router}
          />
        ) : path === '/profiles' || path === '/profiles/new' ? (
          <ProfilesPage
            profiles={profiles}
            repositories={repositories}
            applyAfterSave={applyAfterSave}
            router={router}
            preview={preview}
            newProfileForm={path === '/profiles/new' ? { repository: repositoryToCapture } : undefined}
          />
        ) : path === '/settings' ? (
          <SettingsPage
            account={account}
            user={user}
            profiles={profiles}
            repositories={repositories}
            keeping={keeping.value}
            creation={creation}
            assignments={assignments}
            defaults={defaults}
            onReviewDefaults={(repository) => {
              applyStartedIn.current['/apply'] = '/settings';
              router.go('/apply');
              run(
                writeDefaultRepositorySettings().then(() =>
                  apply.startReview(repository, [defaultRepositorySettingsFile]),
                ),
              );
            }}
            onEditDefaults={(repository) => {
              ownSettingsOpenedFrom.current = '/settings';
              router.go(ownSettingsAddress(repository));
            }}
            onSignOut={signOut}
          />
        ) : (
          <div class="page">
            <div class="page-body">
              <h1>There's no page here</h1>
              <p>
                <Link class="link" router={router} to="/">
                  Go to your repositories
                </Link>
              </p>
            </div>
          </div>
        )}
      </Shell>
      <ApplyAfterSaveDialog applyAfterSave={applyAfterSave} onReview={reviewSaved} />
      <VariableUpdateDialog update={variableUpdate} onReview={reviewSaved} />
      <Toasts notifications={notifications}>
        <ReturnToTop />
      </Toasts>
    </NotificationContext.Provider>
  );
}

export function App(props: AppProps): JSX.Element {
  const state = props.account.state.value;
  if (props.keeping.value === 'elsewhere') {
    return (
      <main class="sign-in">
        <div class="sign-in-card">
          <p class="wordmark">Repotted</p>
          <h1>Repotted is open in another tab</h1>
          <p class="muted">
            One tab at a time keeps your profiles, so that two can't save over each other. Go on in the other tab, or
            close it and reload this one.
          </p>
          <button
            class="button button-primary"
            type="button"
            onClick={() => {
              location.reload();
            }}
          >
            Reload
          </button>
        </div>
      </main>
    );
  }
  if (state.status === 'signed-in') {
    return <SignedIn {...props} user={state.user} />;
  }
  return <SignIn account={props.account} />;
}
