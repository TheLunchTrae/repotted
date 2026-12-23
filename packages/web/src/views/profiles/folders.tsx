import type { DefinitionKind } from '@repotted/core';
import type { JSX, RefObject } from 'preact';
import { useRef, useState } from 'preact/hooks';

import { libraryFolder } from '../../app/profiles/definition-types.js';
import { libraryOf, nounsOf, parentFolder, shownFolder } from '../../app/profiles/profile-folders.js';
import type { ProfileFolderNode, ProfileListing, Profiles } from '../../app/profiles/profiles.js';
import { FolderMenu, FolderToggle } from '../layout/folder-parts.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { usePhone } from '../layout/phone.js';
import { ReorderDialog, type ReorderItem } from '../layout/reorder-dialog.js';
import { run } from '../layout/run.js';
import { CancelButton, useModal } from '../layout/shell.js';

export type FolderDialog =
  | {
      readonly kind: 'new-folder';
      readonly library: DefinitionKind | undefined;
      /** Those selected, which can go straight into it. */
      readonly listings: readonly ProfileListing[];
    }
  | { readonly kind: 'rename-folder'; readonly folder: ProfileFolderNode }
  | {
      readonly kind: 'reorder-folder';
      readonly library: DefinitionKind | undefined;
      readonly folder: ProfileFolderNode;
    }
  | {
      readonly kind: 'delete-folder';
      readonly library: DefinitionKind | undefined;
      readonly folder: ProfileFolderNode;
    };

/** Those the list shows, in its order: its folders' first, then its own, leaving out closed folders. */
export function shownIn(node: ProfileFolderNode): readonly ProfileListing[] {
  return node.open ? [...node.folders.flatMap(shownIn), ...node.profiles] : [];
}

function movedMessage(kind: DefinitionKind | undefined): string {
  const { nouns } = nounsOf(kind);
  return `${nouns.charAt(0).toUpperCase()}${nouns.slice(1)} moved.`;
}

type FocusFolder = (path: string | undefined, on?: 'toggle' | 'menu') => void;

/** Puts the focus on a folder's toggle or menu once the page has drawn it, or on `otherwise` for a folder that isn't there. */
export function useFolderFocus(otherwise: RefObject<HTMLElement | null>): FocusFolder {
  return (path, on = 'toggle') => {
    requestAnimationFrame(() => {
      const section = [...document.querySelectorAll<HTMLElement>('section.folder')].find(
        (found) => found.getAttribute('data-folder') === path,
      );
      const menu = section?.querySelector<HTMLElement>('.folder-menu > summary');
      const toggle = section?.querySelector<HTMLElement>('.folder-toggle:not(:disabled)');
      ((on === 'menu' ? menu : (toggle ?? menu)) ?? otherwise.current)?.focus();
    });
  };
}

interface ListProps {
  readonly library: DefinitionKind | undefined;
  readonly profiles: Profiles;
  readonly searching: boolean;
  readonly onDialog: (dialog: FolderDialog) => void;
  readonly row: (listing: ProfileListing) => JSX.Element;
}

function FolderSection({ node, ...list }: ListProps & { readonly node: ProfileFolderNode }): JSX.Element {
  const { library, profiles, searching, onDialog, row } = list;
  const phone = usePhone();
  const name = shownFolder(node.path);
  const inside = shownIn(node);
  const everyShownSelected = profiles.everySelected(inside);
  const select =
    node.open && inside.length > 0
      ? (): void => {
          profiles.selectForBatch(inside, !everyShownSelected);
        }
      : undefined;
  const changing = profiles.backgroundChanges.changeToFolder(node.path);
  const Title = name.includes('/') ? 'h3' : 'h2';
  return (
    <section class="folder" aria-label={name} data-folder={node.path}>
      <div class="folder-heading">
        <Title class="folder-title">
          <FolderToggle
            name={node.name}
            count={node.count}
            open={node.open}
            disabled={searching}
            onToggle={() => {
              profiles.toggleFolder(node.path);
            }}
          />
        </Title>
        {changing !== undefined && <span class="pill">{changing.is}…</span>}
        {!phone && select !== undefined && (
          <button
            class="button button-quiet button-small folder-select"
            type="button"
            aria-label={`${everyShownSelected ? 'Deselect all in' : 'Select all in'} ${name}`}
            onClick={select}
          >
            {everyShownSelected ? 'Deselect all' : 'Select all'}
          </button>
        )}
        <FolderMenu
          name={name}
          phone={phone}
          onSelect={select}
          everySelected={everyShownSelected}
          actions={[
            {
              label: 'Rename',
              onPick: () => {
                onDialog({ kind: 'rename-folder', folder: node });
              },
            },
            ...(profiles.orderIn(node.path).byName.length > 1
              ? [
                  {
                    label: 'Reorder',
                    onPick: () => {
                      onDialog({ kind: 'reorder-folder', library, folder: node });
                    },
                  },
                ]
              : []),
            {
              label: 'Delete folder',
              onPick: () => {
                onDialog({ kind: 'delete-folder', library, folder: node });
              },
            },
          ]}
        />
      </div>
      {node.open && (
        <div class="folder-body">
          {node.folders.map((folder) => (
            <FolderSection key={folder.path} node={folder} {...list} />
          ))}
          {node.profiles.length > 0 && <ul class="rows">{node.profiles.map(row)}</ul>}
          {node.empty && (
            <p class="empty-folder">
              Nothing in this folder yet. Select {nounsOf(library).nouns}, then pick this folder under{' '}
              <strong>Move to a folder</strong>.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function FolderedList({ tree, ...list }: ListProps & { readonly tree: ProfileFolderNode }): JSX.Element {
  return (
    <div class="groups">
      {tree.folders.map((folder) => (
        <FolderSection key={folder.path} node={folder} {...list} />
      ))}
      {tree.folders.length > 0 && tree.profiles.length > 0 && <p class="section-label">Not in a folder</p>}
      {tree.profiles.length > 0 && <ul class="rows">{tree.profiles.map(list.row)}</ul>}
    </div>
  );
}

interface FolderDialogProps<Kind extends FolderDialog['kind']> {
  readonly profiles: Profiles;
  readonly dialog: Extract<FolderDialog, { kind: Kind }>;
  /** With the folder the focus goes to; undefined where the browser puts it back itself. */
  readonly onClose: (landed: string | undefined) => void;
}

function FolderNameDialog({
  profiles,
  dialog: asked,
  onClose,
}: FolderDialogProps<'new-folder' | 'rename-folder'>): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const dialog = useModal();
  const renaming = asked.kind === 'rename-folder' ? asked.folder : undefined;
  const library = asked.kind === 'new-folder' ? asked.library : undefined;
  const listings = asked.kind === 'new-folder' ? asked.listings : [];
  const [name, setName] = useState(renaming?.name ?? '');
  const [putIn, setPutIn] = useState(true);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const landed = useRef(renaming?.path);
  const [saving, save] = usePendingAction();
  const { nouns } = nounsOf(library);
  const submit = async (): Promise<void> => {
    const trimmed = name.trim();
    const onMade = (): void => {
      confirm(renaming === undefined ? 'Folder created.' : 'Folder renamed.');
    };
    const failure = await (renaming === undefined
      ? profiles.createFolder(library, trimmed, putIn ? listings : [], onMade)
      : profiles.renameFolder(renaming.path, trimmed, onMade));
    setProblem(failure);
    if (failure === undefined) {
      const container = renaming === undefined ? libraryFolder(library) : parentFolder(renaming.path);
      const named = [container, trimmed].filter((part) => part !== '').join('/');
      // A folder that GitHub is still to get isn't on the page yet.
      landed.current = profiles.foldersIn(asked.kind === 'rename-folder' ? libraryOf(named) : library).includes(named)
        ? named
        : (renaming?.path ?? named);
      dialog.current?.close();
    }
  };
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="folder-name-heading"
      onCancel={(event) => {
        // Escape would hide why a change under way failed.
        if (saving) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        onClose(landed.current);
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'save') {
            event.preventDefault();
            run(save(submit));
          }
        }}
      >
        <h2 id="folder-name-heading">
          {renaming === undefined ? 'New folder' : `Rename ${shownFolder(renaming.path)}`}
        </h2>
        <div class="form-field">
          <label for="folder-name">Name</label>
          <input
            id="folder-name"
            class="field"
            value={name}
            autoComplete="off"
            aria-invalid={problem !== undefined}
            aria-describedby={problem === undefined ? 'folder-name-help' : 'folder-name-problem'}
            onInput={(event) => {
              setName(event.currentTarget.value);
              setProblem(undefined);
            }}
          />
          {problem !== undefined ? (
            <p id="folder-name-problem" class="problem small" role="alert">
              {problem}
            </p>
          ) : (
            <p id="folder-name-help" class="muted small">
              {renaming === undefined
                ? 'For a folder inside another, give both, such as apps/desktop.'
                : 'Everything in it stays in it, and whatever uses it keeps working.'}
            </p>
          )}
        </div>
        {listings.length > 0 && (
          <label class="check">
            <input
              type="checkbox"
              checked={putIn}
              onChange={(event) => {
                setPutIn(event.currentTarget.checked);
              }}
            />
            {listings.length === 1
              ? `Put ${listings[0]?.name ?? ''} in it`
              : `Put the ${listings.length} selected ${nouns} in it`}
          </label>
        )}
        <div class="form-actions">
          <CancelButton dialog={dialog} disabled={saving} />
          <PendingButton
            pending={saving}
            class="button button-primary"
            type="submit"
            value="save"
            disabled={profiles.profileWorkUnderWay.value}
          >
            {renaming === undefined ? 'Create folder' : 'Rename folder'}
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}

function ReorderFolderDialog({
  profiles,
  dialog: { folder, library },
  onClose,
}: FolderDialogProps<'reorder-folder'>): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const { byName, chosen } = profiles.orderIn(folder.path);
  const itemOf = (listing: ProfileListing): ReorderItem => ({ key: listing.file, name: listing.name });
  return (
    <ReorderDialog
      folderName={shownFolder(folder.path)}
      byName={byName.map(itemOf)}
      chosen={chosen?.map(itemOf)}
      note={
        library === undefined
          ? 'This is only how the list shows. The order that profiles apply in is set where they are assigned, and stays as it is.'
          : 'This is only how the list shows. Nothing that uses these changes.'
      }
      disabled={profiles.profileWorkUnderWay.value}
      onSave={async (files) => {
        return profiles.reorder(
          folder.path,
          files
            ?.map((file) => byName.find((listing) => listing.file === file))
            .filter((listing) => listing !== undefined),
          () => {
            confirm('Order saved.');
          },
        );
      }}
      onClose={() => {
        onClose(folder.path);
      }}
    />
  );
}

function DeleteFolderDialog({
  profiles,
  dialog: { folder, library },
  onClose,
}: FolderDialogProps<'delete-folder'>): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const dialog = useModal();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const landed = useRef(folder.path);
  const [deleting, deleteIt] = usePendingAction();
  const parent = parentFolder(folder.path);
  const place = shownFolder(parent);
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="delete-folder-heading"
      onCancel={(event) => {
        // Escape would hide why a delete under way failed.
        if (deleting) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        onClose(landed.current);
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'delete') {
            event.preventDefault();
            run(
              deleteIt(async () => {
                const failure = await profiles.deleteFolder(folder.path, () => {
                  confirm('Folder deleted.');
                });
                setProblem(failure);
                if (failure === undefined) {
                  landed.current = parent;
                  dialog.current?.close();
                }
              }),
            );
          }
        }}
      >
        <h2 id="delete-folder-heading">Delete {shownFolder(folder.path)}?</h2>
        <p>
          {folder.empty
            ? 'Nothing is in it.'
            : `Only the folder is deleted. Its ${nounsOf(library).nouns}${folder.folders.length > 0 ? ' and the folders in it' : ''} stay, ${place === '' ? 'outside any folder' : `in ${place}`}, and whatever uses them keeps working.`}
        </p>
        {problem !== undefined && (
          <p class="notice notice-problem" role="alert">
            {problem}
          </p>
        )}
        <div class="form-actions">
          {/* Cancel takes the focus, so Enter doesn't delete. */}
          <CancelButton dialog={dialog} disabled={deleting} autofocus />
          <PendingButton
            pending={deleting}
            class="button button-danger"
            type="submit"
            value="delete"
            disabled={profiles.profileWorkUnderWay.value}
          >
            Delete folder
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}

interface FolderDialogsProps {
  readonly profiles: Profiles;
  readonly dialog: FolderDialog;
  readonly focusFolder: FocusFolder;
  readonly onClose: () => void;
}

export function FolderDialogs({ profiles, dialog, focusFolder, onClose }: FolderDialogsProps): JSX.Element {
  const close = (landed: string | undefined): void => {
    onClose();
    if (landed !== undefined) {
      // The menu that opened the dialog closed before it, so the browser can't put the focus back in it.
      focusFolder(landed, dialog.kind === 'new-folder' ? 'toggle' : 'menu');
    }
  };
  return dialog.kind === 'delete-folder' ? (
    <DeleteFolderDialog profiles={profiles} dialog={dialog} onClose={close} />
  ) : dialog.kind === 'reorder-folder' ? (
    <ReorderFolderDialog profiles={profiles} dialog={dialog} onClose={close} />
  ) : (
    <FolderNameDialog profiles={profiles} dialog={dialog} onClose={close} />
  );
}

const unchosen = '\u0000unchosen';
const newFolderChoice = '\u0000new';

interface SelectedProps {
  readonly library: DefinitionKind | undefined;
  readonly profiles: Profiles;
  readonly selection: readonly ProfileListing[];
  readonly onNewFolder: () => void;
  readonly onDelete: () => void;
  readonly onMoved: (folder: string) => void;
  readonly onDeselectAll: () => void;
}

export function SelectedPanel({
  library,
  profiles,
  selection,
  onNewFolder,
  onDelete,
  onMoved,
  onDeselectAll,
}: SelectedProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const [moving, move] = usePendingAction();
  const busy = profiles.profileWorkUnderWay.value;
  const { noun, nouns } = nounsOf(library);
  const noFolder = libraryFolder(library);
  const folders = profiles.foldersIn(library);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  // A folder renamed or deleted is no longer a choice.
  const target =
    picked === newFolderChoice || picked === noFolder || (picked !== undefined && folders.includes(picked))
      ? picked
      : undefined;
  const [problem, setProblem] = useState<string | undefined>(undefined);
  return (
    <aside class="panel" aria-label={`Selected ${nouns}`}>
      <h2>{selection.length === 1 ? `1 ${noun} selected` : `${selection.length} ${nouns} selected`}</h2>
      <ul class="muted small selected-names">
        {selection.map((listing) => (
          <li key={listing.file} class="mono">
            {profiles.shownPathOf(listing)}
          </li>
        ))}
      </ul>
      <form
        class="panel-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (target === newFolderChoice) {
            onNewFolder();
          } else if (target !== undefined) {
            run(
              move(async () => {
                const failure = await profiles.move(selection, target, () => {
                  confirm(movedMessage(library));
                });
                setProblem(failure);
                if (failure === undefined) {
                  onMoved(target);
                }
              }),
            );
          }
        }}
      >
        <label for="move-folder">Move to a folder</label>
        <div class="move-row">
          <select
            id="move-folder"
            class="field"
            value={target ?? unchosen}
            aria-describedby={problem === undefined ? undefined : 'move-problem'}
            onChange={(event) => {
              setPicked(event.currentTarget.value);
              setProblem(undefined);
            }}
          >
            {target === undefined && (
              <option value={unchosen} disabled>
                Choose a folder
              </option>
            )}
            <option value={noFolder}>No folder</option>
            {folders.map((folder) => (
              <option key={folder} value={folder}>
                {shownFolder(folder)}
              </option>
            ))}
            <option value={newFolderChoice}>New folder…</option>
          </select>
          <PendingButton pending={moving} class="button" type="submit" disabled={target === undefined || busy}>
            {target === newFolderChoice ? 'New folder' : 'Move'}
          </PendingButton>
        </div>
        {problem !== undefined && (
          <p id="move-problem" class="problem small" role="alert">
            {problem}
          </p>
        )}
        <p class="muted small">Whatever uses them keeps working after a move.</p>
      </form>
      <div class="panel-actions">
        <button class="button button-quiet" type="button" onClick={onDeselectAll}>
          Deselect all
        </button>
        <button class="button button-quiet" type="button" disabled={busy} onClick={onDelete}>
          Delete
        </button>
      </div>
    </aside>
  );
}
