import type { DefinitionKind } from '@repotted/core';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { messageOf } from '../../app/failure.js';
import type { Router } from '../../app/navigation/router.js';
import type { SaveMode } from '../../app/profile-editor/entry-edits.js';
import type { EditorPlace } from '../../app/profile-editor/profile-editor.js';
import type { BackgroundChange } from '../../app/profiles/background-changes.js';
import type { BranchPreview } from '../../app/profiles/branch-preview.js';
import type { ProfileAssignee, ProfileListing, Profiles } from '../../app/profiles/profiles.js';
import type { ApplyAfterSave, SettingsByRepository } from '../../app/repositories/apply-after-save.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { profileName } from '../../app/repositories/repository-profiles.js';
import { Link } from '../layout/link.js';
import { Loading, LoadingList } from '../layout/loading.js';
import { useNotifications, useProfileConfirmation } from '../layout/notifications.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { run } from '../layout/run.js';
import { CancelButton, useModal } from '../layout/shell.js';
import { InvalidProfile } from '../profile-editor/invalid-profile.js';
import { ProfileSettings } from '../profile-editor/profile-editor.js';
import { RepairProfile } from '../profile-editor/profile-repair.js';
import { previewAddress, PreviewPicker } from './branch-preview.js';
import { type FolderDialog, FolderDialogs, FolderedList, SelectedPanel, shownIn, useFolderFocus } from './folders.js';
import { exportListing, ImportButton, ImportPage } from './import.js';
import { NewProfileForm } from './new-profile.js';
import { OwnerTypeDialog } from './owner-type.js';
import { SyncNote } from './sync-note.js';

const ownerTypes = {
  user: 'For personal accounts',
  organization: 'For organizations',
} as const;

type ProfilesDialog = FolderDialog | { readonly kind: 'delete'; readonly listings: readonly ProfileListing[] };

interface RowProps {
  readonly listing: ProfileListing;
  readonly profiles: Profiles;
  readonly onOpen: (listing: ProfileListing) => void;
}

/** Where the captured profile will be listed. */
export function CapturesUnderWay({
  profiles,
  kind,
}: {
  readonly profiles: Profiles;
  readonly kind: DefinitionKind | undefined;
}): JSX.Element {
  return (
    <>
      {profiles.captures.underWay.value
        .filter(({ profile }) => profile.definitionKind === kind)
        .map(({ id, repository, profile }) => (
          <Loading key={id}>
            Capturing {repository} as {profile.name.trim()}…
          </Loading>
        ))}
    </>
  );
}

export function ChangingPill({ change }: { readonly change: BackgroundChange | undefined }): JSX.Element | null {
  return change === undefined ? null : <span class="pill">{change.filesAre}…</span>;
}

function ProfileRow({ listing, profiles, onOpen }: RowProps): JSX.Element {
  const changing = profiles.backgroundChanges.changeTo(listing.file);
  return (
    <li class="selectable-row">
      <input
        class="select-box"
        type="checkbox"
        aria-label={`Select ${profiles.shownPathOf(listing)}`}
        checked={profiles.isInBatch(listing)}
        disabled={changing !== undefined}
        onChange={(event) => {
          profiles.selectForBatch([listing], event.currentTarget.checked);
        }}
      />
      <button
        class="row profile-row"
        type="button"
        data-profile={listing.file}
        onClick={() => {
          onOpen(listing);
        }}
      >
        <span class="row-name">{listing.name}</span>
        <ChangingPill change={changing} />
        {profiles.unsaved.value.has(listing.file) && <span class="pill pill-drift">Not saved</span>}
        {listing.problem !== null && <span class="pill pill-remove">Problem</span>}
        <span class="profile-row-details muted small">
          {listing.problem === null && (
            <span>{listing.owner_type === null ? 'For any owner' : ownerTypes[listing.owner_type]}</span>
          )}
        </span>
      </button>
    </li>
  );
}

function counted(count: number, noun: string, nouns: string): string {
  return `${count} ${count === 1 ? noun : nouns}`;
}

function assigneesInWords(assignees: readonly ProfileAssignee[]): string {
  const repositories = assignees.filter((assignee) => assignee.kind === 'repository').length;
  const folders = assignees.length - repositories;
  if (assignees.length === 1) {
    return repositories === 1 ? 'this repository' : 'this folder';
  }
  return [
    ...(repositories > 0 ? [counted(repositories, 'repository', 'repositories')] : []),
    ...(folders > 0 ? [counted(folders, 'folder', 'folders')] : []),
  ].join(' and ');
}

function UnassignedFrom({
  assignees,
  deleted,
  namesProfiles,
}: {
  readonly assignees: readonly ProfileAssignee[];
  /** As the sentence names what is deleted, such as `this profile`. */
  readonly deleted: string;
  readonly namesProfiles: boolean;
}): JSX.Element {
  return (
    <div class="unassigned-from">
      <p id="unassigned-from">
        This will unassign {deleted} from {assigneesInWords(assignees)}:
      </p>
      <ul class="unassigned-names small" role="list" aria-labelledby="unassigned-from" tabIndex={0}>
        {assignees.map((assignee) => (
          <li key={`${assignee.kind} ${assignee.name}`}>
            {assignee.kind === 'folder' ? (
              <>
                Folder <strong>{assignee.name}</strong>, with{' '}
                {counted(assignee.repositoryCount, 'repository', 'repositories')}
              </>
            ) : (
              <span class="mono">{assignee.name}</span>
            )}
            {namesProfiles && <span class="muted"> ({assignee.profiles.map(profileName).join(', ')})</span>}
          </li>
        ))}
      </ul>
      <p class="muted small">Settings already applied on GitHub stay as they are.</p>
    </div>
  );
}

interface DeleteProps {
  readonly listings: readonly ProfileListing[];
  readonly profiles: Profiles;
  /** With whether they were deleted. */
  readonly onClose: (deleted: boolean) => void;
}

export function DeleteProfiles({ listings, profiles, onClose }: DeleteProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const dialog = useModal();
  const [error, setError] = useState<string | undefined>(undefined);
  const deleted = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const dependents = profiles.dependents(...listings);
  const source = profiles.source.value.kind;
  const one = listings.length === 1 ? listings[0] : undefined;
  const noun = listings.every((listing) => listing.kind !== undefined) ? 'definition' : 'profile';
  const stillReferenced = dependents.length > 0 && listings.some((listing) => listing.kind !== undefined);
  // The list stays as it was agreed to while the delete takes them off it.
  const shownAssignees = useRef<readonly ProfileAssignee[]>([]);
  if (!deleting) {
    shownAssignees.current = profiles.assigneesOf(listings);
  }
  const assignees = stillReferenced ? [] : shownAssignees.current;
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="delete-heading"
      onCancel={(event) => {
        // Escape would hide why a delete under way failed.
        if (deleting) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        onClose(deleted.current);
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'delete') {
            event.preventDefault();
            setDeleting(true);
            run(
              profiles
                .remove(listings, assignees, () => {
                  confirm(
                    listings.length === 1
                      ? `${listings[0]?.name ?? 'Profile'} deleted.`
                      : `${listings.length} ${noun}s deleted.`,
                  );
                })
                .then((failure) => {
                  setError(failure);
                  if (failure === undefined) {
                    deleted.current = true;
                    dialog.current?.close();
                  }
                })
                .finally(() => {
                  setDeleting(false);
                }),
            );
          }
        }}
      >
        <h2 id="delete-heading">{one === undefined ? `Delete ${listings.length} ${noun}s?` : `Delete ${one.name}?`}</h2>
        {one === undefined ? (
          <ul class="muted small selected-names">
            {listings.map((listing) => (
              <li key={listing.file} class="mono">
                {profiles.pathOf(listing)}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            This deletes <span class="mono">{profiles.pathOf(one)}</span>.
          </p>
        )}
        <p>
          {source === 'repository'
            ? `The deletion is committed to the repository, whose history keeps ${one === undefined ? 'the files as they were' : 'the file as it was'} at the last sync. Changes made since then can't be brought back.`
            : source === 'folder'
              ? `${one === undefined ? 'The files are' : 'The file is'} deleted from the folder on this computer too. ${one === undefined ? 'They' : 'It'} can't be brought back from here.`
              : `${one === undefined ? 'They' : 'It'} can't be brought back.`}
        </p>
        {assignees.length > 0 && (
          <UnassignedFrom
            assignees={assignees}
            deleted={one === undefined ? `these ${noun}s` : `this ${noun}`}
            namesProfiles={one === undefined}
          />
        )}
        {dependents.length > 0 && (
          <p>Remove references from {dependents.map((item) => item.name).join(', ')} before deleting.</p>
        )}
        {error !== undefined && (
          <p class="notice notice-problem" role="alert">
            {error}
          </p>
        )}
        <div class="form-actions">
          {/* The dialog opens with the keyboard on Cancel, so Enter never deletes by itself. */}
          <CancelButton dialog={dialog} disabled={deleting} autofocus />
          <PendingButton
            pending={deleting}
            class="button button-danger"
            type="submit"
            value="delete"
            disabled={stillReferenced || profiles.profileWorkUnderWay.value}
          >
            {assignees.length > 0
              ? 'Unassign and delete'
              : one === undefined
                ? `Delete ${listings.length} ${noun}s`
                : one.kind === undefined
                  ? 'Delete profile'
                  : 'Delete definition'}
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}

interface ProfileProps {
  readonly router: Router;
  readonly standalone?: boolean;
  readonly listing: ProfileListing;
  readonly profiles: Profiles;
  readonly applyAfterSave: ApplyAfterSave;
  /** Back to the list it was opened from, after a delete, or a save that leaves nothing to edit next. */
  readonly onLeave: () => void;
}

export function Profile({ listing, profiles, applyAfterSave, router, standalone, onLeave }: ProfileProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const [showYaml, setShowYaml] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [changingOwner, setChangingOwner] = useState(false);
  const [exporting, exportIt] = usePendingAction();
  const notifications = useNotifications();
  const [landOn, setLandOn] = useState<EditorPlace | undefined>(undefined);
  const uncaptured = profiles.settingsCaptureCouldNotRead.value.get(listing.file);
  const editor = profiles.editor.value;
  const opened = profiles.opened.value;
  const save = async (mode: SaveMode = 'applies'): Promise<void> => {
    const current = profiles.editor.value;
    if (current === undefined || !(mode === 'applies' ? current.canSave.value : current.canSaveAsDraft.value)) {
      return;
    }
    const repair = current.repair.value;
    // Fixing the profile, or saving its references or new reusable definitions, lets editing go on, so it stays open.
    const editingGoesOn =
      listing.problem !== null ||
      repair !== undefined ||
      current.referencesChanged.value ||
      current.reusableDefinitions.value.length > 0;
    let repositoriesBefore: SettingsByRepository | undefined;
    await profiles.save(mode, async () => {
      // A draft changes nothing that applies.
      repositoriesBefore = mode === 'draft' ? undefined : await applyAfterSave.readRepositories();
    });
    if (current.saveError.value === undefined && repair?.saveError.value === undefined) {
      confirm(`${listing.name} saved${mode === 'draft' ? ' as a draft' : ''}.`);
      // Unless another profile, or another page, was opened while the save ran.
      if (!editingGoesOn && profiles.selected.peek()?.file === listing.file) {
        onLeave();
      }
      if (repositoriesBefore !== undefined) {
        await applyAfterSave.offerApply(listing.name, repositoriesBefore);
      }
    }
  };
  const changing = profiles.backgroundChanges.changeTo(listing.file);
  // The question about the delete closes first.
  if (changing !== undefined && !deleting) {
    return (
      <article class={standalone === true ? 'definition-editor' : 'page-body'} aria-labelledby="profile-heading">
        <h1 id="profile-heading">{listing.name}</h1>
        <p class="mono small muted">{profiles.pathOf(listing)}</p>
        <Loading>
          {changing.filesAre} it on GitHub.{' '}
          {changing.filesAre === 'Moving' ? 'You can edit it once it has moved.' : 'You can go on with something else.'}
        </Loading>
      </article>
    );
  }
  return (
    <article class={standalone === true ? 'definition-editor' : 'page-body'} aria-labelledby="profile-heading">
      <div class="page-heading">
        <div>
          <h1 id="profile-heading">{listing.name}</h1>
          <p class="muted">
            {listing.owner_type === null ? 'For any owner' : ownerTypes[listing.owner_type]}
            {editor?.loaded.value === true && (
              <>
                {' '}
                <button
                  class="link"
                  type="button"
                  aria-label="Change who the profile is for"
                  onClick={() => {
                    setChangingOwner(true);
                  }}
                >
                  Change
                </button>
              </>
            )}
          </p>
          <p class="mono small muted">{profiles.pathOf(listing)}</p>
        </div>
        <div class="page-actions">
          <button
            class="button"
            type="button"
            onClick={() => {
              setShowYaml(!showYaml);
            }}
          >
            {showYaml ? 'Hide YAML' : 'Show YAML'}
          </button>
          {opened?.file === listing.file && (
            <PendingButton
              pending={exporting}
              class="button"
              type="button"
              onClick={() => {
                run(
                  exportIt(async () => {
                    let carried: number;
                    try {
                      carried = await exportListing(profiles, listing);
                    } catch (error) {
                      notifications?.show({
                        message: `Couldn't export ${listing.name}.yaml.`,
                        detail: messageOf(error),
                      });
                      return;
                    }
                    notifications?.show({
                      message:
                        carried === 0
                          ? `Exported ${listing.name}.yaml.`
                          : `Exported ${listing.name}.yaml, with ${carried === 1 ? 'its reusable item' : `its ${carried} reusable items`} inside it.`,
                    });
                  }),
                );
              }}
            >
              Export
            </PendingButton>
          )}
          <button
            class="button"
            type="button"
            disabled={
              listing.kind !== undefined && (editor?.dirty.value === true || profiles.dependents(listing).length > 0)
            }
            onClick={() => {
              setDeleting(true);
            }}
          >
            {listing.kind === undefined ? 'Delete profile' : 'Delete definition'}
          </button>
        </div>
      </div>
      {changingOwner && editor !== undefined && (
        <OwnerTypeDialog
          editor={editor}
          profiles={profiles}
          onClose={() => {
            setChangingOwner(false);
          }}
        />
      )}
      {deleting && (
        <DeleteProfiles
          listings={[listing]}
          profiles={profiles}
          onClose={(deleted) => {
            setDeleting(false);
            if (deleted) {
              onLeave();
            }
          }}
        />
      )}
      {uncaptured !== undefined && (
        <div class="notice notice-drift" role="status">
          <details class="uncaptured">
            <summary>
              <span>
                {uncaptured.count === 1 ? "1 setting wasn't captured" : `${uncaptured.count} settings weren't captured`}
              </span>
              <span class="uncaptured-toggle">
                <span class="uncaptured-show">Show</span>
                <span class="uncaptured-hide">Hide</span>
              </span>
            </summary>
            <ul>
              {uncaptured.groups.map((group) => (
                <li key={group.settings.join()}>
                  <strong>{group.settings.join(', ')}</strong>
                  <span class="uncaptured-reason">{group.reason}</span>
                </li>
              ))}
            </ul>
          </details>
          {uncaptured.installationSettingsUrl !== null && (
            <p class="notice-actions">
              <a class="button button-small" href={uncaptured.installationSettingsUrl} target="_blank" rel="noreferrer">
                Review on GitHub
              </a>
            </p>
          )}
        </div>
      )}
      {listing.problem !== null &&
        editor?.repair.value === undefined &&
        (editor?.loaded.value === true && editor.configurationProblems.value.length > 0 ? (
          <InvalidProfile
            editor={editor}
            onGoTo={(place) => {
              // A new object each time, so the same link goes again.
              setLandOn({ ...place });
            }}
          />
        ) : (
          <p class="notice notice-problem" role="alert">
            {listing.problem}
          </p>
        ))}
      {editor?.repair.value !== undefined && <RepairProfile editor={editor} save={save} />}
      {listing.kind !== undefined && standalone !== true && (
        <p class="notice">
          {profiles.consumerNames(listing).length === 0
            ? 'Not used by anything.'
            : `Used by: ${profiles.consumerNames(listing).join(', ')}. Saving it changes each of them.`}{' '}
          Nothing changes on GitHub until you review and apply.
        </p>
      )}
      {editor?.loaded.value === false && editor.loadError.value === undefined && editor.repair.value === undefined && (
        <Loading>Reading the profile…</Loading>
      )}
      {editor?.loaded.value === true && (
        <ProfileSettings
          key={editor.file}
          name={listing.name}
          editor={editor}
          saving={{
            ...(listing.kind === undefined ? {} : { saveLabel: 'Save definition' }),
            save,
            discardDraft: () => profiles.discardDraft(),
            onGitHub: profiles.source.value.kind === 'repository',
          }}
          sharedDefinitions={listing.kind === undefined ? { profiles, router } : undefined}
          ownerTypeHasPushRulesets={listing.owner_type !== 'user'}
          landOn={landOn}
          onLanded={() => {
            setLandOn(undefined);
          }}
        />
      )}
      {showYaml && opened?.file === listing.file && (
        <pre class="code" role="region" tabIndex={0} aria-label={`${listing.name} as YAML`}>
          {opened.text}
        </pre>
      )}
    </article>
  );
}

interface ProfilesProps {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly applyAfterSave: ApplyAfterSave;
  readonly router: Router;
  readonly preview: BranchPreview;
  readonly newProfileForm: { readonly repository: string | undefined } | undefined;
}

export function Banners({ profiles }: { readonly profiles: Profiles }): JSX.Element | null {
  const [keepingLocal, keepLocal] = usePendingAction();
  const [keepingRemote, keepRemote] = usePendingAction();
  const source = profiles.source.value;
  const conflicts = profiles.conflicts.value;
  const busy = profiles.profileWorkUnderWay.value;
  const elsewhere = source.kind === 'folder' ? 'in the folder' : 'on GitHub';
  if (conflicts.length === 0 && profiles.sync.value.status !== 'failed' && profiles.listingError.value === undefined) {
    return null;
  }
  return (
    <>
      {profiles.listingError.value !== undefined && (
        <p class="notice notice-problem" role="alert">
          Couldn't list the profiles: {profiles.listingError.value}
        </p>
      )}
      {profiles.sync.value.status === 'failed' && (
        <div class="notice notice-problem">
          <SyncNote profiles={profiles} />
        </div>
      )}
      {conflicts.length > 0 && (
        <div class="notice notice-drift" role="alert">
          <p>
            {conflicts.length === 1
              ? `${conflicts[0]} changed both here and ${elsewhere} since the last sync.`
              : `${conflicts.length} profiles changed both here and ${elsewhere} since the last sync: ${conflicts.join(', ')}.`}{' '}
            Which version do you want to keep?
            {source.kind === 'repository' &&
              ' Where both changed the settings of a profile, your choice settles only what clashes.'}
          </p>
          <div class="notice-actions">
            <PendingButton
              pending={keepingLocal}
              class="button"
              type="button"
              disabled={busy}
              onClick={() => {
                run(keepLocal(() => profiles.keep('local')));
              }}
            >
              Keep mine
            </PendingButton>
            <PendingButton
              pending={keepingRemote}
              class="button"
              type="button"
              disabled={busy}
              onClick={() => {
                run(keepRemote(() => profiles.keep('remote')));
              }}
            >
              {source.kind === 'folder' ? "Use the folder's" : "Use GitHub's"}
            </PendingButton>
          </div>
        </div>
      )}
    </>
  );
}

export function ProfilesPage({
  profiles,
  repositories,
  applyAfterSave,
  router,
  preview,
  newProfileForm,
}: ProfilesProps): JSX.Element {
  const source = profiles.source.value;
  const tree = profiles.tree.value;
  const selected = profiles.selected.value?.kind === undefined ? profiles.selected.value : undefined;
  const batch = profiles.batch.value.filter((listing) => listing.kind === undefined);
  const busy = profiles.profileWorkUnderWay.value;
  const total = profiles.listings.value.filter((listing) => listing.kind === undefined).length;
  const searching = profiles.search.value.trim() !== '';
  const nothingToList = total === 0 && profiles.foldersIn(undefined).length === 0;
  const shown = shownIn(tree);
  const everyShownProfileSelected = profiles.everySelected(shown);
  const importing = new URLSearchParams(router.search.value).has('import');
  // The list and an open profile, the new-profile form, or an import, are two screens.
  const showing = importing ? '/profiles?import' : newProfileForm !== undefined ? '/profiles/new' : selected?.file;
  const open = showing !== undefined;
  const [picking, setPicking] = useState(false);
  const [dialog, setDialog] = useState<ProfilesDialog | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listScroll = useRef(0);
  const first = useRef(true);
  const previous = useRef(showing);
  useEffect(() => {
    const left = previous.current;
    previous.current = showing;
    if (first.current) {
      first.current = false;
      return;
    }
    // The button that was pressed is gone with the screen it was on, so the new screen takes the focus.
    if (open) {
      scrollTo(0, 0);
      document.querySelector<HTMLElement>('.profiles-back')?.focus();
      return;
    }
    // Back to the row that was open, where the list was left, or to New profile after its form, or else to
    // the heading, as when the open profile was deleted or synced away.
    const row =
      left === undefined ? null : document.querySelector<HTMLElement>(`button.row[data-profile="${CSS.escape(left)}"]`);
    const newProfile =
      left === '/profiles/new' ? document.querySelector<HTMLElement>('.page-actions a[href="/profiles/new"]') : null;
    scrollTo(0, row === null ? 0 : listScroll.current);
    (row ?? newProfile ?? heading.current)?.focus({
      preventScroll: row !== null,
    });
  }, [showing]);

  const openProfile = (listing: ProfileListing): void => {
    listScroll.current = scrollY;
    router.go('/profiles');
    run(profiles.select(listing));
  };
  const focusFolder = useFolderFocus(heading);
  // The buttons that deselect go with the selection's panel.
  const deselectAll = (): void => {
    profiles.selectForBatch(batch, false);
    requestAnimationFrame(() => {
      heading.current?.focus();
    });
  };

  const dialogs = (
    <>
      {dialog?.kind === 'delete' && (
        <DeleteProfiles
          listings={dialog.listings}
          profiles={profiles}
          onClose={(deleted) => {
            setDialog(undefined);
            if (deleted) {
              focusFolder(undefined);
            }
          }}
        />
      )}
      {dialog !== undefined && dialog.kind !== 'delete' && (
        <FolderDialogs
          profiles={profiles}
          dialog={dialog}
          focusFolder={focusFolder}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      )}
    </>
  );

  if (importing) {
    return (
      <div class="page profiles-open">
        <div class="profiles-open-top">
          <Banners profiles={profiles} />
        </div>
        <ImportPage profiles={profiles} router={router} kind={undefined} />
      </div>
    );
  }

  if (open) {
    return (
      <div class="page profiles-open">
        <div class="profiles-open-top">
          <button
            class="link profiles-back"
            type="button"
            onClick={() => {
              // An editor keeps its unsaved changes when its profile is closed, and the list marks it Not saved.
              run(profiles.select(undefined));
              if (newProfileForm !== undefined) {
                router.go('/profiles');
              }
            }}
          >
            All profiles
          </button>
          <Banners profiles={profiles} />
        </div>
        {newProfileForm !== undefined ? (
          <NewProfileForm
            profiles={profiles}
            repositories={repositories}
            router={router}
            repositoryToCapture={newProfileForm.repository}
          />
        ) : (
          selected !== undefined && (
            <Profile
              key={selected.file}
              listing={selected}
              profiles={profiles}
              applyAfterSave={applyAfterSave}
              router={router}
              onLeave={() => {
                run(profiles.select(undefined));
              }}
            />
          )
        )}
      </div>
    );
  }

  return (
    <div class={batch.length > 0 ? 'page page-with-panel' : 'page'}>
      <section class="page-body" aria-labelledby="profiles-heading">
        <div class="page-heading">
          <div>
            <h1 id="profiles-heading" ref={heading} tabIndex={-1}>
              Profiles
            </h1>
            <p class="muted">
              {source.kind === 'repository' ? (
                <>
                  Kept in <span class="mono">{source.repository}</span>
                  {source.path === '' ? (
                    ''
                  ) : (
                    <>
                      {' '}
                      in <span class="mono">{source.path}</span>
                    </>
                  )}
                  .{' '}
                </>
              ) : source.kind === 'folder' ? (
                <>
                  Kept in <span class="mono">{source.name}</span> on this computer.{' '}
                </>
              ) : (
                'Kept in this browser. '
              )}
              A profile describes how a repository should be set up.
            </p>
          </div>
          <div class="page-actions">
            {source.kind === 'repository' && (
              <button
                class="button"
                type="button"
                onClick={() => {
                  setPicking(true);
                }}
              >
                Preview
              </button>
            )}
            <ImportButton profiles={profiles} router={router} kind={undefined} />
            <Link class="button button-primary" router={router} to="/profiles/new">
              New profile
            </Link>
          </div>
        </div>
        {picking && source.kind === 'repository' && (
          <PreviewPicker
            preview={preview}
            repository={source.repository}
            onPick={(branch) => {
              router.go(previewAddress(branch));
            }}
            onClose={() => {
              setPicking(false);
            }}
          />
        )}
        <Banners profiles={profiles} />

        <CapturesUnderWay profiles={profiles} kind={undefined} />
        {busy && profiles.hasList.value && total > 0 && <Loading>Updating profiles…</Loading>}
        {!profiles.hasList.value ||
        (nothingToList &&
          (busy || profiles.listingError.value !== undefined || profiles.sync.value.status === 'failed')) ? (
          (busy || (profiles.listingError.value === undefined && profiles.sync.value.status !== 'failed')) && (
            <LoadingList>Reading your profiles…</LoadingList>
          )
        ) : nothingToList ? (
          <div class="empty">
            <h2>No profiles yet</h2>
            {source.kind === 'folder' ? (
              <p>
                <span class="mono">{source.name}</span> has no profiles yet.
              </p>
            ) : source.kind === 'repository' ? (
              <p>
                <span class="mono">{source.repository}</span> has no profiles
                {source.path === '' ? '' : ` in ${source.path}`} yet.
              </p>
            ) : (
              <>
                <p>There are no profiles in this browser yet.</p>
                <p>
                  If you keep profiles in a GitHub repository, choose it in{' '}
                  <Link router={router} to="/settings">
                    Settings
                  </Link>
                  .
                </p>
              </>
            )}
            <Link class="button button-primary" router={router} to="/profiles/new">
              New profile
            </Link>
          </div>
        ) : (
          <>
            <div class="toolbar">
              <input
                class="field"
                type="search"
                ref={search}
                placeholder="Find a profile"
                aria-label="Find a profile"
                value={profiles.search.value}
                onInput={(event) => {
                  profiles.search.value = event.currentTarget.value;
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    profiles.search.value = '';
                  }
                }}
              />
              <span class="muted" role="status">
                {shown.length === total
                  ? `${total} ${total === 1 ? 'profile' : 'profiles'}`
                  : `${shown.length} of ${total} profiles`}
              </span>
              {shown.length > 0 && (
                <button
                  class="button button-quiet"
                  type="button"
                  onClick={() => {
                    profiles.selectForBatch(shown, !everyShownProfileSelected);
                  }}
                >
                  {everyShownProfileSelected ? 'Deselect all' : 'Select all'}
                </button>
              )}
              <button
                class="button button-quiet"
                type="button"
                onClick={() => {
                  setDialog({ kind: 'new-folder', library: undefined, listings: batch });
                }}
              >
                New folder
              </button>
            </div>
            {searching && tree.profiles.length + tree.folders.length === 0 ? (
              <div class="empty">
                <h2>No profiles found</h2>
                <p>No profile matches "{profiles.search.value.trim()}".</p>
                <button
                  class="button"
                  type="button"
                  onClick={() => {
                    profiles.search.value = '';
                    search.current?.focus();
                  }}
                >
                  Clear search
                </button>
              </div>
            ) : (
              <FolderedList
                tree={tree}
                library={undefined}
                profiles={profiles}
                searching={searching}
                onDialog={setDialog}
                row={(listing) => (
                  <ProfileRow key={listing.file} listing={listing} profiles={profiles} onOpen={openProfile} />
                )}
              />
            )}
          </>
        )}
      </section>
      {batch.length > 0 && (
        <SelectedPanel
          library={undefined}
          profiles={profiles}
          selection={batch}
          onNewFolder={() => {
            setDialog({ kind: 'new-folder', library: undefined, listings: batch });
          }}
          onDelete={() => {
            setDialog({ kind: 'delete', listings: batch });
          }}
          onMoved={focusFolder}
          onDeselectAll={deselectAll}
        />
      )}
      {dialogs}
    </div>
  );
}
