import type { DefinitionKind } from '@repotted/core';
import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';

import { libraryFolder } from '../../app/profiles/definition-types.js';
import { folderOnPage, nounsOf, parentFolder, shownFolder } from '../../app/profiles/profile-folders.js';
import type { ProfileFolderNode, ProfileListing, Profiles } from '../../app/profiles/profiles.js';
import { basename } from '../../engine/path.js';
import { FolderHeading, type FolderOrderDrag, FolderSection, useFolderOrderDrag } from '../layout/folder-order.js';
import { FolderMenu, FolderPicker, FolderSelectButton, FolderToggle, newFolderChoice } from '../layout/folder-parts.js';
import { type FolderedDrag, FolderedRow, useFolderedDrag, useTakesDrop } from '../layout/foldered-drag.js';
import { FormDialog } from '../layout/form-dialog.js';
import { useNotifications, useProfileConfirmation } from '../layout/notifications.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { usePhone } from '../layout/phone.js';
import { ReorderDialog, type ReorderItem } from '../layout/reorder-dialog.js';
import { run } from '../layout/run.js';
import { useModal } from '../layout/shell.js';
import { focusRowOfClosedPanel, SidePanel } from '../layout/side-panel.js';
import { useComputedFrom } from '../layout/use-computed-from.js';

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
      readonly kind: 'reorder-folders';
      readonly library: DefinitionKind | undefined;
      /** One of them. */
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
  readonly row: (listing: ProfileListing, drag: FolderedDrag | undefined) => JSX.Element;
}

interface NodeProps extends ListProps {
  readonly node: ProfileFolderNode;
  readonly drag: FolderedDrag | undefined;
}

interface ListedFolderProps extends NodeProps {
  readonly folderDrag: FolderOrderDrag | undefined;
}

/** Waits for a drop to be made, and says why when it can't be. */
function useRefusalNotice(): (made: Promise<string | undefined>, refused: string) => Promise<void> {
  const notifications = useNotifications();
  return async (made, refused) => {
    const problem = await made;
    if (problem !== undefined) {
      notifications?.show({ message: refused, detail: problem });
    }
  };
}

function useListingDrag(
  library: DefinitionKind | undefined,
  profiles: Profiles,
  hasFolders: boolean,
): FolderedDrag | undefined {
  const notifications = useNotifications();
  const confirm = useProfileConfirmation(profiles);
  const tellRefusal = useRefusalNotice();
  const rules = useMemo(
    () => ({
      keyOf: (listing: ProfileListing) => listing.file,
      draggedWith: (file: string) => profiles.draggedWith(library, file),
      dropOnFolder: (folder: string, dragged: readonly ProfileListing[]) => profiles.dropOnFolder(folder, dragged),
      orderAfterDrop: (folder: string, dragged: readonly ProfileListing[], rowsAbove: number) =>
        profiles.orderAfterDrop(folder, dragged, rowsAbove),
      onMove: (dragged: readonly ProfileListing[], folder: string) => {
        const moved = profiles.move(dragged, folder, () => {
          confirm(movedMessage(library));
        });
        run(tellRefusal(moved, 'Nothing was moved.'));
      },
      onReorder: (folder: string, order: readonly ProfileListing[]) => {
        const reordered = profiles.reorder(folder, order, () => {
          confirm('Order saved.');
        });
        run(tellRefusal(reordered, 'The order is as it was.'));
      },
    }),
    [library, profiles, notifications],
  );
  return useFolderedDrag(rules, hasFolders);
}

export function ListingRow({
  listing,
  profiles,
  drag,
  children,
}: {
  readonly listing: ProfileListing;
  readonly profiles: Profiles;
  readonly drag: FolderedDrag | undefined;
  readonly children: ComponentChildren;
}): JSX.Element {
  const changing = profiles.backgroundChanges.changeTo(listing.file) !== undefined;
  return (
    <FolderedRow
      rowKey={listing.file}
      name={listing.name}
      drag={drag}
      staysWhereItIs={changing || profiles.profileWorkUnderWay.value}
    >
      <input
        class="select-box"
        type="checkbox"
        aria-label={`Select ${profiles.shownPathOf(listing)}`}
        checked={profiles.isInBatch(listing)}
        disabled={changing}
        onChange={(event) => {
          profiles.selectForBatch([listing], event.currentTarget.checked);
        }}
      />
      {children}
    </FolderedRow>
  );
}

function useFolderDrag(profiles: Profiles): FolderOrderDrag | undefined {
  const confirm = useProfileConfirmation(profiles);
  const tellRefusal = useRefusalNotice();
  return useFolderOrderDrag({
    orderAround: (folder) => {
      const { byName, chosen } = profiles.folderOrderIn(parentFolder(folder));
      return chosen ?? byName;
    },
    onReorder: (folder, order) => {
      const reordered = profiles.reorderFolders(parentFolder(folder), order, () => {
        confirm('Folder order saved.');
      });
      run(tellRefusal(reordered, 'The order is as it was.'));
    },
  });
}

function ListedFolder({ node, drag, folderDrag, ...list }: ListedFolderProps): JSX.Element {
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
  const { nouns } = nounsOf(library);
  const canBeReordered = profiles.folderOrderIn(parentFolder(node.path)).byName.length > 1;
  return (
    <FolderSection folder={node.path} label={name} rowDrag={drag} folderDrag={folderDrag}>
      <FolderHeading
        folder={node.path}
        name={name}
        drag={canBeReordered && !profiles.profileWorkUnderWay.value ? folderDrag : undefined}
      >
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
          <FolderSelectButton name={name} everySelected={everyShownSelected} onSelect={select} />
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
            ...(canBeReordered
              ? [
                  {
                    label: 'Reorder folders',
                    onPick: () => {
                      onDialog({ kind: 'reorder-folders', library, folder: node });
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
      </FolderHeading>
      {node.open && (
        <div class="folder-body">
          {node.folders.map((folder) => (
            <ListedFolder key={folder.path} node={folder} drag={drag} folderDrag={folderDrag} {...list} />
          ))}
          {node.profiles.length > 0 && (
            <ul class="rows profile-rows">{node.profiles.map((listing) => row(listing, drag))}</ul>
          )}
          {node.empty && (
            <p class="empty-folder">
              Nothing in this folder yet.{' '}
              {drag === undefined ? `Select ${nouns}` : `Drag ${nouns} here, or select them`}, then pick this folder
              under <strong>Move to a folder</strong>.
            </p>
          )}
        </div>
      )}
    </FolderSection>
  );
}

/** While something in a folder is dragged, it is there for the drop even with nothing in it. */
function NotInAFolder({ node, library, profiles, row, drag }: NodeProps): JSX.Element | null {
  const takesDrop = useTakesDrop(drag, node.path);
  const offered = useComputedFrom(() => {
    const dragged = drag?.draggedKeys.value;
    return (
      dragged !== undefined &&
      dragged.size > 0 &&
      profiles
        .listingsOnPage(library)
        .some((listing) => dragged.has(listing.file) && folderOnPage(listing.folder, library) !== node.path)
    );
  }, [drag, library, profiles, node.path]);
  if (node.profiles.length === 0 && !offered) {
    return null;
  }
  return (
    <div class={takesDrop ? 'no-folder folder-drop' : 'no-folder'} data-folder={node.path}>
      {node.folders.length > 0 && <p class="section-label">Not in a folder</p>}
      {node.profiles.length > 0 ? (
        <ul class="rows profile-rows">{node.profiles.map((listing) => row(listing, drag))}</ul>
      ) : (
        <p class="empty-folder">Drop {nounsOf(library).nouns} here to take them out of their folder.</p>
      )}
    </div>
  );
}

export function FolderedList({ tree, ...list }: ListProps & { readonly tree: ProfileFolderNode }): JSX.Element {
  const drag = useListingDrag(list.library, list.profiles, tree.folders.length > 0);
  const folderDrag = useFolderDrag(list.profiles);
  return (
    <div class="groups">
      {tree.folders.map((folder) => (
        <ListedFolder key={folder.path} node={folder} drag={drag} folderDrag={folderDrag} {...list} />
      ))}
      <NotInAFolder node={tree} drag={drag} {...list} />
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
      landed.current = [container, trimmed].filter((part) => part !== '').join('/');
      dialog.current?.close();
    }
  };
  return (
    <FormDialog
      dialog={dialog}
      heading={renaming === undefined ? 'New folder' : `Rename ${shownFolder(renaming.path)}`}
      submitLabel={renaming === undefined ? 'Create folder' : 'Rename folder'}
      submitDisabled={profiles.profileWorkUnderWay.value}
      pending={saving}
      onSubmit={(event) => {
        event.preventDefault();
        run(save(submit));
      }}
      onClose={() => {
        onClose(landed.current);
      }}
    >
      <div class="form-field">
        <label class="field-label" for="folder-name">
          Name
        </label>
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
    </FormDialog>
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
      whatIsReordered={shownFolder(folder.path)}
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

function ReorderFoldersDialog({
  profiles,
  dialog: { folder, library },
  onClose,
}: FolderDialogProps<'reorder-folders'>): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const parent = parentFolder(folder.path);
  const { byName, chosen } = profiles.folderOrderIn(parent);
  const itemOf = (path: string): ReorderItem => ({ key: path, name: basename(path) });
  return (
    <ReorderDialog
      whatIsReordered={parent === libraryFolder(library) ? 'folders' : `folders in ${shownFolder(parent)}`}
      byName={byName.map(itemOf)}
      chosen={chosen?.map(itemOf)}
      note="This is only how the list shows. What is in the folders stays as it is."
      disabled={profiles.profileWorkUnderWay.value}
      onSave={(paths) =>
        profiles.reorderFolders(parent, paths, () => {
          confirm('Folder order saved.');
        })
      }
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
  const hasFoldersInIt = profiles.foldersIn(library).some((path) => parentFolder(path) === folder.path);
  return (
    <FormDialog
      dialog={dialog}
      heading={`Delete ${shownFolder(folder.path)}?`}
      startsOn="cancel"
      submitLabel="Delete folder"
      isDestructive
      submitDisabled={profiles.profileWorkUnderWay.value}
      pending={deleting}
      problem={problem}
      onSubmit={(event) => {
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
      }}
      onClose={() => {
        onClose(landed.current);
      }}
    >
      <p>
        {folder.empty
          ? 'Nothing is in it.'
          : `Only the folder is deleted. Its ${nounsOf(library).nouns}${hasFoldersInIt ? ' and the folders in it' : ''} stay, ${place === '' ? 'outside any folder' : `in ${place}`}, and whatever uses them keeps working.`}
      </p>
    </FormDialog>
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
  ) : dialog.kind === 'reorder-folders' ? (
    <ReorderFoldersDialog profiles={profiles} dialog={dialog} onClose={close} />
  ) : (
    <FolderNameDialog profiles={profiles} dialog={dialog} onClose={close} />
  );
}

interface SelectedProps {
  readonly library: DefinitionKind | undefined;
  readonly profiles: Profiles;
  readonly selection: readonly ProfileListing[];
  readonly onNewFolder: () => void;
  readonly onDelete: () => void;
  readonly onMoved: (folder: string) => void;
  readonly onDeselectAll: () => void;
  readonly pageHeading: RefObject<HTMLElement | null>;
  /** What only this library offers for those selected. */
  readonly children?: ComponentChildren;
}

export function SelectedPanel({
  library,
  profiles,
  selection,
  onNewFolder,
  onDelete,
  onMoved,
  onDeselectAll,
  pageHeading,
  children,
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
    <SidePanel
      label={`Selected ${nouns}`}
      closeLabel="Deselect all and close"
      onClose={() => {
        profiles.selectForBatch(selection, false);
        focusRowOfClosedPanel(
          selection.map((listing) => listing.file),
          '.select-box',
          pageHeading,
        );
      }}
    >
      <h2>{selection.length === 1 ? `1 ${noun} selected` : `${selection.length} ${nouns} selected`}</h2>
      <ul class="muted small selected-names">
        {selection.map((listing) => (
          <li key={listing.file} class={library === 'variable' ? 'mono' : undefined}>
            {profiles.shownPathOf(listing)}
          </li>
        ))}
      </ul>
      {children}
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
        <label class="field-label" for="move-folder">
          Move to a folder
        </label>
        <div class="move-row">
          <FolderPicker
            id="move-folder"
            folders={folders}
            nameOf={shownFolder}
            noFolder={noFolder}
            value={target}
            describedBy={problem === undefined ? undefined : 'move-problem'}
            onChange={(value) => {
              setPicked(value);
              setProblem(undefined);
            }}
          />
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
    </SidePanel>
  );
}
