import { type InstallationMissingPermissions, permissionsInProse, type RefusedInstallation } from '@repotted/core';
import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ChangeOnce } from '../apply/change-once.js';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { ComparedProfile } from '../../app/apply/comparison.js';
import type { AddressedRepository } from '../../app/navigation/addressed-repository.js';
import type { Notifications } from '../../app/notifications.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { changedInView } from '../../app/repositories/profile-reviews.js';
import {
  type FolderGroup,
  type Repositories,
  type Repository,
  whoCanCheckTheInstallation,
  whyLeftOut,
} from '../../app/repositories/repositories.js';
import { type RepositoryProfiles, shownProfileName } from '../../app/repositories/repository-profiles.js';
import {
  archivedFilters,
  archivedLabels,
  type FilterChip,
  pushedLabel,
  sortOrderLabels,
  sortOrders,
  visibilityFilters,
  visibilityLabels,
} from '../../app/repositories/sort-and-filters.js';
import type { VariablesOnGitHub } from '../../app/repositories/variables-on-github.js';
import { DocsLink } from '../layout/docs-link.js';
import { FolderHeading, type FolderOrderDrag, FolderSection, useFolderOrderDrag } from '../layout/folder-order.js';
import { FolderMenu, FolderPicker, FolderSelectButton, FolderToggle, newFolderChoice } from '../layout/folder-parts.js';
import { type FolderedDrag, FolderedRow, useFolderedDrag } from '../layout/foldered-drag.js';
import { FormDialog } from '../layout/form-dialog.js';
import { loadingTexts } from '../layout/loading-lines.js';
import { Loading, LoadingLine, LoadingList } from '../layout/loading.js';
import { useMenuPanelKeptOnPage } from '../layout/menu-placement.js';
import { isFocusLost, useNotifications } from '../layout/notifications.js';
import { usePhone } from '../layout/phone.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { ReorderDialog, type ReorderItem } from '../layout/reorder-dialog.js';
import { run } from '../layout/run.js';
import { useDismissibleMenu, useModal } from '../layout/shell.js';
import { focusRowOfClosedPanel, SidePanel } from '../layout/side-panel.js';
import { useComputedFrom } from '../layout/use-computed-from.js';
import { FolderProfilesDialog, FolderProfileTags } from './folder-profiles.js';
import {
  ChangedProfilesNotice,
  EditProfilesDialog,
  PanelApply,
  PanelProfiles,
  RowProfileTags,
} from './repository-profiles.js';
import { PanelSecrets } from './repository-secrets.js';
import { AddVariableToSelected, EditVariablesDialog, PanelVariables } from './repository-variables.js';

function OwnerFilter({ repositories }: { readonly repositories: Repositories }): JSX.Element {
  const menu = useDismissibleMenu();
  useMenuPanelKeptOnPage(menu);
  const owners = repositories.owners.value;
  return (
    <details class="menu" ref={menu}>
      <summary class="button button-quiet">{repositories.ownersLabel.value}</summary>
      <div class="menu-panel">
        <fieldset class="owner-choices">
          <legend>Show repositories owned by</legend>
          {owners.map((owner) => (
            <label key={owner.owner}>
              <input
                type="checkbox"
                checked={owner.shown}
                onChange={(event) => {
                  repositories.setOwnerShown(owner.owner, event.currentTarget.checked);
                }}
              />
              <span class="owner-name">{owner.owner}</span>
              {owner.personal && <span class="pill">You</span>}
              <span class="muted count">{owner.count}</span>
            </label>
          ))}
        </fieldset>
        <div class="menu-actions">
          {owners.some((owner) => owner.personal) && (
            <button
              class="button button-quiet"
              type="button"
              onClick={() => {
                repositories.showOnlyPersonal();
              }}
            >
              Only personal
            </button>
          )}
          <button
            class="button button-quiet"
            type="button"
            disabled={!repositories.ownersFiltered.value}
            onClick={() => {
              repositories.showAllOwners();
            }}
          >
            Show all
          </button>
        </div>
      </div>
    </details>
  );
}

function FilterChoices<Choice extends string>({
  legend,
  name,
  choices,
  labels,
  value,
  onChange,
}: {
  readonly legend: string;
  readonly name: string;
  readonly choices: readonly Choice[];
  readonly labels: Readonly<Record<Choice, string>>;
  readonly value: Choice;
  readonly onChange: (choice: Choice) => void;
}): JSX.Element {
  return (
    <fieldset class="filter-choices">
      <legend>{legend}</legend>
      <div class="segments">
        {choices.map((choice) => (
          <label key={choice}>
            <input
              type="radio"
              name={name}
              checked={value === choice}
              onChange={() => {
                onChange(choice);
              }}
            />
            <span>{labels[choice]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FilterMenu({ repositories }: { readonly repositories: Repositories }): JSX.Element {
  const menu = useDismissibleMenu();
  useMenuPanelKeptOnPage(menu);
  const filters = repositories.filters.value;
  const topics = repositories.topicChoices.value;
  const count = repositories.filterCount.value;
  return (
    <details class="menu" ref={menu}>
      <summary class="button button-quiet" aria-label={count > 0 ? `Filter, ${count} on` : 'Filter'}>
        Filter
        {count > 0 && (
          <span class="pill filter-count" aria-hidden="true">
            {count}
          </span>
        )}
      </summary>
      <div class="menu-panel filter-panel">
        <FilterChoices
          legend="Visibility"
          name="filter-visibility"
          choices={visibilityFilters}
          labels={visibilityLabels}
          value={filters.visibility}
          onChange={(visibility) => {
            repositories.setVisibilityFilter(visibility);
          }}
        />
        <FilterChoices
          legend="Archived"
          name="filter-archived"
          choices={archivedFilters}
          labels={archivedLabels}
          value={filters.archived}
          onChange={(archived) => {
            repositories.setArchivedFilter(archived);
          }}
        />
        <fieldset class="owner-choices filter-topics">
          <legend>Has any of these topics</legend>
          {topics.length === 0 && <p class="muted small filter-none">No repository here has topics.</p>}
          {topics.map((choice) => (
            <label key={choice.topic}>
              <input
                type="checkbox"
                checked={choice.chosen}
                onChange={(event) => {
                  repositories.setTopicChosen(choice.topic, event.currentTarget.checked);
                }}
              />
              <span class="owner-name">{choice.topic}</span>
              <span class="muted count">{choice.count}</span>
            </label>
          ))}
        </fieldset>
        <div class="menu-actions">
          <button
            class="button button-quiet"
            type="button"
            disabled={count === 0}
            onClick={() => {
              repositories.clearFilters();
              requestAnimationFrame(() => {
                menu.current?.querySelector<HTMLElement>('.menu-panel input:checked')?.focus();
              });
            }}
          >
            Clear filters
          </button>
        </div>
      </div>
    </details>
  );
}

function SortMenu({ repositories }: { readonly repositories: Repositories }): JSX.Element {
  const menu = useDismissibleMenu();
  useMenuPanelKeptOnPage(menu);
  const order = repositories.sortOrder.value;
  return (
    <details class="menu" ref={menu}>
      <summary class="button button-quiet">
        Sort: <span class="sort-order">{sortOrderLabels[order]}</span>
      </summary>
      <div class="menu-panel">
        <fieldset class="owner-choices">
          <legend>Sort repositories by</legend>
          {sortOrders.map((choice) => (
            <label key={choice}>
              <input
                type="radio"
                name="sort-order"
                checked={order === choice}
                onChange={() => {
                  repositories.setSortOrder(choice);
                }}
              />
              <span class="owner-name">{sortOrderLabels[choice]}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </details>
  );
}

function removeChip(repositories: Repositories, chip: FilterChip): void {
  switch (chip.kind) {
    case 'visibility':
      repositories.setVisibilityFilter('any');
      return;
    case 'archived':
      repositories.setArchivedFilter('any');
      return;
    case 'topic':
      repositories.setTopicChosen(chip.topic, false);
  }
}

function chipRemovalLabel(chip: FilterChip): string {
  return chip.kind === 'topic'
    ? `Remove the topic filter ${chip.topic}`
    : `Remove the ${chip.label.toLowerCase()} filter`;
}

/** Removing a chip takes it away, so the focus moves to the chip now in its place, the one before it, or the search. */
function FilterChips({
  repositories,
  search,
}: {
  readonly repositories: Repositories;
  readonly search: RefObject<HTMLInputElement | null>;
}): JSX.Element | null {
  const chips = repositories.filterChips.value;
  const list = useRef<HTMLDivElement>(null);
  if (chips.length === 0) {
    return null;
  }
  const focusAfterRemoving = (index: number): void => {
    requestAnimationFrame(() => {
      const left = list.current?.querySelectorAll<HTMLElement>('.filter-chip');
      (left?.[Math.min(index, left.length - 1)] ?? search.current)?.focus();
    });
  };
  return (
    <div class="filter-chips" ref={list} role="group" aria-label="Filters on">
      {chips.map((chip, index) => (
        <button
          key={chip.kind === 'topic' ? `topic:${chip.topic}` : chip.kind}
          class="pill filter-chip"
          type="button"
          aria-label={chipRemovalLabel(chip)}
          onClick={() => {
            removeChip(repositories, chip);
            focusAfterRemoving(index);
          }}
        >
          {chip.label}
          <span aria-hidden="true">×</span>
        </button>
      ))}
      <button
        class="button button-quiet button-small"
        type="button"
        onClick={() => {
          repositories.clearFilters();
          requestAnimationFrame(() => {
            search.current?.focus();
          });
        }}
      >
        Clear filters
      </button>
    </div>
  );
}

type FolderDialog =
  | {
      readonly kind: 'new';
      readonly repositories: readonly Repository[];
      readonly isTheSelection: boolean;
    }
  | { readonly kind: 'rename'; readonly name: string }
  | { readonly kind: 'reorder'; readonly name: string }
  /** With the folder it was asked from. */
  | { readonly kind: 'reorder-folders'; readonly name: string }
  | { readonly kind: 'profiles'; readonly name: string }
  | { readonly kind: 'delete'; readonly name: string };

const noFolderChoice = '';

export function RepositoriesProblems({ repositories }: { readonly repositories: Repositories }): JSX.Element {
  const error = repositories.error.value;
  const preferencesError = repositories.preferences.error.value;
  return (
    <>
      {error !== undefined && <ProblemNotice>Couldn't read your repositories: {error}</ProblemNotice>}
      <ProblemNotice>{preferencesError}</ProblemNotice>
    </>
  );
}

function MissingPermissionsNotice({
  installation,
}: {
  readonly installation: InstallationMissingPermissions;
}): JSX.Element {
  const { owner, permissions, settings_url: settingsUrl } = installation;
  const them = permissions.length === 1 ? 'it' : 'them';
  return (
    <div class="notice notice-drift" role="status">
      <p>
        <strong>
          The Repotted App on {owner} doesn't have the {permissionsInProse(permissions)} yet.
        </strong>{' '}
        Until an owner of {owner} accepts {them}, Repotted can't read or change what needs {them} on its repositories,
        and turns those settings off while you edit an apply.
      </p>
      {settingsUrl !== null && (
        <p class="notice-actions">
          <a class="button button-small" href={settingsUrl} target="_blank" rel="noreferrer">
            Review on GitHub
          </a>
        </p>
      )}
    </div>
  );
}

function RefusedInstallationNotice({ installation }: { readonly installation: RefusedInstallation }): JSX.Element {
  const { owner, reason, settings_url: settingsUrl } = installation;
  return (
    <div class="notice notice-drift" role="status">
      <p>
        <strong>{whyLeftOut(owner)}</strong> {whoCanCheckTheInstallation(owner)} GitHub's reason: {reason}
      </p>
      <p class="notice-actions">
        <a class="button button-small" href={settingsUrl} target="_blank" rel="noreferrer">
          Review on GitHub
        </a>
      </p>
    </div>
  );
}

interface FolderNameProps {
  readonly repositories: Repositories;
  readonly dialog: Extract<FolderDialog, { kind: 'new' | 'rename' }>;
  readonly onClose: (folderToFocus: string | undefined) => void;
}

function FolderNameDialog({ repositories, dialog: asked, onClose }: FolderNameProps): JSX.Element {
  const dialog = useModal();
  const renaming = asked.kind === 'rename' ? asked.name : undefined;
  const [name, setName] = useState(renaming ?? '');
  const [putIn, setPutIn] = useState(true);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const moving = asked.kind === 'new' ? asked.repositories : [];
  const fromSelected = asked.kind === 'new' && asked.isTheSelection && moving.length > 0;
  // The folder's name once renamed, since the menu that opened the dialog goes with its old name, or once
  // made with the selected repositories in it, since the selection's panel goes when they are deselected.
  const landed = useRef<string | undefined>(undefined);
  return (
    <FormDialog
      dialog={dialog}
      heading={renaming === undefined ? 'New folder' : `Rename ${renaming}`}
      submitLabel={renaming === undefined ? 'Create folder' : 'Rename folder'}
      onSubmit={(event) => {
        const refused =
          renaming === undefined
            ? repositories.createFolder(name, putIn ? moving : [], { deselect: fromSelected })
            : repositories.renameFolder(renaming, name);
        if (refused !== undefined) {
          event.preventDefault();
          setProblem(refused);
        } else if (renaming !== undefined || (putIn && fromSelected)) {
          landed.current = name.trim();
        }
      }}
      onClose={() => {
        onClose(landed.current ?? renaming);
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
          aria-describedby={problem === undefined ? undefined : 'folder-name-problem'}
          onInput={(event) => {
            setName(event.currentTarget.value);
            setProblem(undefined);
          }}
        />
        {problem !== undefined && (
          <p id="folder-name-problem" class="problem small" role="alert">
            {problem}
          </p>
        )}
      </div>
      {moving.length > 0 && (
        <label class="check">
          <input
            type="checkbox"
            checked={putIn}
            onChange={(event) => {
              setPutIn(event.currentTarget.checked);
            }}
          />
          <span>
            {moving.length === 1 ? (
              <>
                Put <span class="mono">{moving[0]?.full_name}</span> in it
              </>
            ) : (
              `Put the ${moving.length} selected repositories in it`
            )}
          </span>
        </label>
      )}
    </FormDialog>
  );
}

function DeleteFolderDialog({
  repositories,
  name,
  onClose,
}: {
  readonly repositories: Repositories;
  readonly name: string;
  readonly onClose: (folderToFocus: string | undefined) => void;
}): JSX.Element {
  const dialog = useModal();
  const folderToFocus = useRef<string | undefined>(name);
  return (
    <FormDialog
      dialog={dialog}
      heading={`Delete ${name}?`}
      startsOn="cancel"
      submitLabel="Delete folder"
      isDestructive
      onSubmit={() => {
        repositories.deleteFolder(name);
        folderToFocus.current = undefined;
      }}
      onClose={() => {
        onClose(folderToFocus.current);
      }}
    >
      <p>Its repositories go back to their owners in the list. Nothing changes on GitHub.</p>
    </FormDialog>
  );
}

function ReorderFolderDialog({
  repositories,
  name,
  onClose,
}: {
  readonly repositories: Repositories;
  readonly name: string;
  readonly onClose: (folderToFocus: string | undefined) => void;
}): JSX.Element {
  const notifications = useNotifications();
  const { byName, chosen } = repositories.orderIn(name);
  const itemOf = ({ full_name: fullName }: Repository): ReorderItem => ({ key: fullName, name: fullName });
  return (
    <ReorderDialog
      whatIsReordered={name}
      byName={byName.map(itemOf)}
      chosen={chosen?.map(itemOf)}
      note="This order shows while the list is sorted by name from A to Z. The order that profiles apply in stays as it is."
      onSave={(names) => {
        const saving = repositories.reorderFolder(
          name,
          names
            ?.map((fullName) => byName.find((repository) => repository.full_name === fullName))
            .filter((repository) => repository !== undefined),
        );
        run(
          saving.then((saved) => {
            if (saved) {
              notifications?.show({
                message: 'Order saved.',
                ...(repositories.sortOrder.value === 'name-ascending'
                  ? {}
                  : { detail: 'It shows once the list is sorted by name from A to Z.' }),
              });
            }
          }),
        );
        return undefined;
      }}
      onClose={() => {
        onClose(name);
      }}
    />
  );
}

function ReorderFoldersDialog({
  repositories,
  openedFrom,
  onClose,
}: {
  readonly repositories: Repositories;
  readonly openedFrom: string;
  readonly onClose: (folderToFocus: string | undefined) => void;
}): JSX.Element {
  const notifications = useNotifications();
  const { byName, chosen } = repositories.folderOrder.value;
  const itemOf = (name: string): ReorderItem => ({ key: name, name });
  return (
    <ReorderDialog
      whatIsReordered="folders"
      byName={byName.map(itemOf)}
      chosen={chosen?.map(itemOf)}
      note="This is only how the list shows. What is in the folders stays as it is."
      onSave={(names) => {
        run(
          repositories.reorderFolders(names).then((saved) => {
            if (saved) {
              notifications?.show({ message: 'Folder order saved.' });
            }
          }),
        );
        return undefined;
      }}
      onClose={() => {
        onClose(openedFrom);
      }}
    />
  );
}

const folderMenuDialogs = [
  { kind: 'profiles', label: 'Profiles and variables' },
  { kind: 'rename', label: 'Rename' },
  { kind: 'reorder', label: 'Reorder' },
  { kind: 'reorder-folders', label: 'Reorder folders' },
  { kind: 'delete', label: 'Delete folder' },
] as const;

/** Undefined while no row can be dragged. */
function useRepositoryDrag(repositories: Repositories): FolderedDrag | undefined {
  const rules = useMemo(
    () => ({
      keyOf: (repository: Repository) => repository.full_name,
      draggedWith: (fullName: string) => {
        const repository = repositories.inView(fullName);
        return repository === undefined ? [] : repositories.draggedWith(repository);
      },
      dropOnFolder: (folder: string, dragged: readonly Repository[]) => repositories.dropOnFolder(folder, dragged),
      orderAfterDrop: (folder: string, dragged: readonly Repository[], rowsAbove: number) =>
        repositories.orderAfterDrop(folder, dragged, rowsAbove),
      onMove: (dragged: readonly Repository[], folder: string) => {
        repositories.moveToFolder(dragged, folder, { deselect: true });
      },
      onReorder: (folder: string, order: readonly Repository[]) => {
        run(repositories.reorderFolder(folder, order));
      },
    }),
    [repositories],
  );
  return useFolderedDrag(rules, repositories.folderNames.value.length > 0);
}

function useRepositoryFolderDrag(repositories: Repositories): FolderOrderDrag {
  return useFolderOrderDrag({
    orderAround: () => repositories.folderNames.value,
    onReorder: (_folder, order) => {
      run(repositories.reorderFolders(order));
    },
  });
}

interface RowProps {
  readonly repository: Repository;
  readonly repositories: Repositories;
  readonly assignments: RepositoryProfiles;
  readonly phone: boolean;
  readonly withOwner: boolean;
  readonly drag: FolderedDrag | undefined;
}

function RepositoryRow({ repository, repositories, assignments, phone, withOwner, drag }: RowProps): JSX.Element {
  const opened = useComputedFrom(
    () => repositories.opened.value?.full_name === repository.full_name,
    [repositories, repository],
  );
  const selected = useComputedFrom(() => repositories.isSelected(repository), [repositories, repository]);
  const [owner = '', name = repository.full_name] = repository.full_name.split('/');
  const hidden = useComputedFrom(() => repositories.isHidden(repository), [repositories, repository]);
  const order = repositories.sortOrder.value;
  const byPush = order === 'pushed-newest' || order === 'pushed-oldest';
  const gitHubLinkLabel = `Open ${repository.full_name} on GitHub in a new tab`;
  return (
    <FolderedRow rowKey={repository.full_name} name={repository.full_name} drag={drag} dimmed={hidden}>
      <input
        class="select-box"
        type="checkbox"
        aria-label={`Select ${repository.full_name}`}
        checked={selected}
        onChange={(event) => {
          repositories.select(repository, event.currentTarget.checked);
        }}
      />
      <button
        class="row"
        type="button"
        data-repository={repository.full_name}
        aria-pressed={opened}
        onClick={() => {
          repositories.open(opened ? undefined : repository);
        }}
      >
        <span class="row-name">
          <span class="mono">{name}</span>
          {withOwner && <span class="row-owner muted small">{owner}</span>}
          {byPush && (
            <span
              class="row-pushed muted small"
              title={repository.pushed_at === null ? undefined : new Date(repository.pushed_at).toLocaleString()}
            >
              {pushedLabel(repository.pushed_at, repositories.listReadAt.value)}
            </span>
          )}
        </span>
        <RowProfileTags repository={repository} assignments={assignments} phone={phone} />
        {repository.archived && <span class="pill pill-drift">Archived</span>}
        {hidden && <span class="pill">Hidden</span>}
        <span class="muted small">{repository.private ? 'Private' : 'Public'}</span>
      </button>
      <a
        class="row-github-link"
        href={`https://github.com/${repository.full_name}`}
        target="_blank"
        rel="noreferrer"
        title={gitHubLinkLabel}
        aria-label={gitHubLinkLabel}
        draggable={drag?.byWholeRow === true ? false : undefined}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 5h5v5M19 5l-8 8M10 6H6.5A1.5 1.5 0 0 0 5 7.5v10A1.5 1.5 0 0 0 6.5 19h10a1.5 1.5 0 0 0 1.5-1.5V14" />
        </svg>
      </a>
    </FolderedRow>
  );
}

function ListedFolder({
  folder,
  repositories,
  profiles,
  assignments,
  phone,
  drag,
  folderDrag,
  onDialog,
}: {
  readonly folder: FolderGroup;
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly phone: boolean;
  readonly drag: FolderedDrag | undefined;
  readonly folderDrag: FolderOrderDrag;
  readonly onDialog: (dialog: FolderDialog) => void;
}): JSX.Element {
  const searching = repositories.search.value.trim() !== '';
  const count = folder.repositories.length;
  const everyShownRepositorySelected = useComputedFrom(
    () =>
      folder.repositories.length > 0 && folder.repositories.every((repository) => repositories.isSelected(repository)),
    [repositories, folder],
  );
  const select =
    folder.open && count > 0
      ? (): void => {
          repositories.selectEach(folder.repositories, !everyShownRepositorySelected);
        }
      : undefined;
  const canBeReordered = repositories.folderNames.value.length > 1;
  return (
    <FolderSection folder={folder.name} label={folder.name} rowDrag={drag} folderDrag={folderDrag}>
      <FolderHeading folder={folder.name} name={folder.name} drag={canBeReordered ? folderDrag : undefined}>
        <h2 class="folder-title">
          <FolderToggle
            name={folder.name}
            count={count}
            open={folder.open}
            disabled={searching}
            onToggle={() => {
              repositories.setFolderOpen(folder.name, !folder.open);
            }}
          />
        </h2>
        <FolderProfileTags
          name={folder.name}
          repositories={repositories}
          profiles={profiles}
          assignments={assignments}
          phone={phone}
          onEdit={() => {
            onDialog({ kind: 'profiles', name: folder.name });
          }}
        />
        {!phone && select !== undefined && (
          <FolderSelectButton name={folder.name} everySelected={everyShownRepositorySelected} onSelect={select} />
        )}
        <FolderMenu
          name={folder.name}
          phone={phone}
          actions={folderMenuDialogs
            .filter(
              ({ kind }) =>
                (kind !== 'reorder' || repositories.orderIn(folder.name).byName.length > 1) &&
                (kind !== 'reorder-folders' || canBeReordered),
            )
            .map(({ kind, label }) => ({
              label,
              onPick: () => {
                onDialog({ kind, name: folder.name });
              },
            }))}
          everySelected={everyShownRepositorySelected}
          onSelect={select}
        />
      </FolderHeading>
      {folder.open &&
        (folder.holdsNoListedRepository ? (
          <p class="empty-folder">
            Nothing in this folder yet.{' '}
            {drag === undefined ? 'Select repositories' : 'Drag repositories here, or select them'}, then pick this
            folder under <strong>Move to a folder</strong>.
          </p>
        ) : (
          <ul class="rows repository-rows">
            {folder.repositories.map((repository) => (
              <RepositoryRow
                key={repository.full_name}
                repository={repository}
                repositories={repositories}
                assignments={assignments}
                phone={phone}
                withOwner
                drag={drag}
              />
            ))}
          </ul>
        ))}
    </FolderSection>
  );
}

interface ProfileFormProps {
  readonly profiles: Profiles;
  readonly id: string;
  readonly label: string;
  readonly onSubmit: (profile: ComparedProfile) => void;
  /** What follows the picker, for the profile picked. */
  readonly children: (profile: ComparedProfile) => ComponentChildren;
}

/** Picks one of the profiles that can be read, or says to make one first. */
function ProfileForm({ profiles, id, label, onSubmit, children }: ProfileFormProps): JSX.Element {
  // An apply puts the repository's own settings over the profile, and only the list after the sync tells of them all.
  const listings = profiles.listed.value
    ? profiles.listings.value.filter(
        (listing) => listing.problem === null && listing.kind !== 'repository' && listing.kind !== 'variable',
      )
    : [];
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const listing = listings.find((listed) => listed.file === picked) ?? listings[0];
  const nameOf = (listed: (typeof listings)[number]): string => shownProfileName(profiles.pathOf(listed));
  // The profile goes by its path in the list, which tells two of one name apart.
  const profile =
    listing === undefined ? undefined : { file: listing.file, name: nameOf(listing), folder: profiles.folder.value };
  return (
    <form
      class="panel-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (profile !== undefined) {
          onSubmit(profile);
        }
      }}
    >
      {profile === undefined ? (
        <>
          <strong>{label}</strong>
          <p class="muted small">
            {profiles.listed.value
              ? 'Make a profile first, on the Profiles page.'
              : profiles.listingError.value === undefined
                ? 'Your profiles are still being read.'
                : "Your profiles couldn't be read."}
          </p>
        </>
      ) : (
        <>
          <label class="field-label" for={id}>
            {label}
          </label>
          <select
            id={id}
            class="field"
            value={profile.file}
            onChange={(event) => {
              setPicked(event.currentTarget.value);
            }}
          >
            {listings.map((listed) => (
              <option key={listed.file} value={listed.file}>
                {nameOf(listed)}
              </option>
            ))}
          </select>
          {children(profile)}
        </>
      )}
    </form>
  );
}

/** What the page asks the app to start, for one repository or for the selected ones. */
interface StartHandlers {
  readonly onCapture: (repository: string) => void;
  readonly onCompare: (repository: string, profile: ComparedProfile) => void;
  /** With `once`, starts an apply that changes settings without a profile. */
  readonly onApply: (repository: string, profile: ComparedProfile | 'once') => void;
  /** Starts an apply that changes what the file sets, once; says why when it can't. */
  readonly onApplyImport: (repository: string, fileName: string, text: string) => Promise<string | undefined>;
  readonly onApplyProfiles: (repository: string, files: readonly string[]) => void;
  /** With `once`, starts a batch that changes settings without a profile. */
  readonly onBatch: (repositories: readonly string[], profile: ComparedProfile | 'once') => void;
  /** Starts a batch that changes what the file sets, once; says why when it can't. */
  readonly onBatchImport: (
    repositories: readonly string[],
    fileName: string,
    text: string,
  ) => Promise<string | undefined>;
  readonly onReviewProfiles: (repositories: readonly string[]) => void;
  /** `tab` is the part of them to open, as `secrets`. */
  readonly onEditOwnSettings: (repository: string, tab?: string) => void;
  /** Opens the form for a new shared variable with what a repository has on GitHub. */
  readonly onMakeShared: (variable: { readonly name: string; readonly value: string }) => void;
}

interface PanelProps {
  readonly repository: Repository;
  readonly repositories: Repositories;
  readonly onDialog: (dialog: FolderDialog) => void;
  readonly profiles: Profiles;
  readonly handlers: Pick<
    StartHandlers,
    'onCapture' | 'onCompare' | 'onApply' | 'onApplyImport' | 'onApplyProfiles' | 'onEditOwnSettings' | 'onMakeShared'
  >;
  readonly assignments: RepositoryProfiles;
  readonly variablesOnGitHub: VariablesOnGitHub;
  /** Goes back to the list, given when the panel is a screen of its own, as on a phone. */
  readonly onBack?: (() => void) | undefined;
  readonly onClose: () => void;
}

function RepositoryPanel({
  repository,
  repositories,
  onDialog,
  profiles,
  handlers,
  assignments,
  variablesOnGitHub,
  onBack,
  onClose,
}: PanelProps): JSX.Element {
  const [editing, setEditing] = useState<'profiles' | 'variables' | undefined>(undefined);
  const editOwnSettings = (): void => {
    handlers.onEditOwnSettings(repository.full_name);
  };
  const usesProfiles =
    assignments.partsOf(assignments.profilesOf(repository.full_name)).profiles.length > 0 ||
    assignments.authoritativeOf(repository.full_name).length > 0;
  const [owner, name] = repository.full_name.split('/');
  const hidden = repositories.isHidden(repository);
  const back = useRef<HTMLButtonElement>(null);
  const screen = onBack !== undefined;
  // A screen of its own takes the focus to the way back, since the row that opened it is gone. One opened by a
  // link as the page loads leaves the focus at the start of the page, before the navigation.
  useLayoutEffect(() => {
    if (screen && navigator.userActivation.hasBeenActive) {
      back.current?.focus({ preventScroll: true });
    }
  }, [screen, repository.full_name]);
  return (
    <SidePanel label={repository.full_name} closeLabel="Close the panel" onClose={onClose}>
      {onBack !== undefined && (
        <button ref={back} class="panel-back" type="button" aria-label="Back to repositories" onClick={onBack}>
          Repositories
        </button>
      )}
      <p class="muted small">{owner}</p>
      <h2 class="mono">{name}</h2>
      <p class="pills">
        <span class="pill">{repository.private ? 'Private' : 'Public'}</span>
        {repository.archived && <span class="pill pill-drift">Archived</span>}
        {hidden && <span class="pill">Hidden</span>}
      </p>
      <div class="panel-form">
        <label class="field-label" for="repository-folder">
          Folder
        </label>
        <FolderPicker
          id="repository-folder"
          folders={repositories.folderNames.value}
          noFolder={noFolderChoice}
          value={repositories.folderOf(repository) ?? noFolderChoice}
          onChange={(value) => {
            if (value === newFolderChoice) {
              onDialog({ kind: 'new', repositories: [repository], isTheSelection: false });
            } else {
              repositories.moveToFolder([repository], value === noFolderChoice ? undefined : value);
            }
          }}
        />
      </div>
      <PanelProfiles
        repository={repository}
        assignments={assignments}
        onEdit={() => {
          setEditing('profiles');
        }}
        onEditOwnSettings={editOwnSettings}
      />
      <PanelVariables
        repository={repository}
        repositories={repositories}
        profiles={profiles}
        assignments={assignments}
        onGitHub={variablesOnGitHub}
        onEdit={() => {
          setEditing('variables');
        }}
        onMakeShared={handlers.onMakeShared}
      />
      <PanelSecrets
        repository={repository}
        repositories={repositories}
        profiles={profiles}
        assignments={assignments}
        onEditOwnSettings={() => {
          handlers.onEditOwnSettings(repository.full_name, 'secrets');
        }}
      />
      <PanelApply repository={repository} assignments={assignments} onApplyProfiles={handlers.onApplyProfiles} />
      {editing === 'profiles' && (
        <EditProfilesDialog
          repository={repository}
          assignments={assignments}
          profiles={profiles}
          onSave={(list, authoritative) => {
            repositories.withoutHidingArchived(() => {
              assignments.setProfiles(repository.full_name, list, authoritative);
            });
          }}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
      {editing === 'variables' && (
        <EditVariablesDialog
          repository={repository}
          repositories={repositories}
          assignments={assignments}
          profiles={profiles}
          onEditOwnSettings={editOwnSettings}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
      <a class="button" href={`https://github.com/${repository.full_name}`} target="_blank" rel="noreferrer">
        Open on GitHub
      </a>
      <button
        class="button"
        type="button"
        onClick={() => {
          handlers.onCapture(repository.full_name);
        }}
      >
        Capture as a new profile
      </button>
      <ChangeOnce
        onEdit={() => {
          handlers.onApply(repository.full_name, 'once');
        }}
        onImport={(fileName, text) => handlers.onApplyImport(repository.full_name, fileName, text)}
      />
      <ProfileForm
        profiles={profiles}
        id="compare-profile"
        label={usesProfiles ? 'Compare with another profile' : 'Compare with a profile'}
        onSubmit={(profile) => {
          handlers.onCompare(repository.full_name, profile);
        }}
      >
        {(profile) => (
          <>
            <div class="form-actions">
              <button class="button button-primary" type="submit">
                Compare
              </button>
              <button
                class="button"
                type="button"
                onClick={() => {
                  handlers.onApply(repository.full_name, profile);
                }}
              >
                Apply
              </button>
            </div>
            <p class="muted small">Apply opens a review first. Nothing is written until you apply.</p>
            {profiles.unsaved.value.has(profile.file) && (
              <p class="muted small">It compares the profile as saved, without your unsaved changes.</p>
            )}
          </>
        )}
      </ProfileForm>
      <button
        class="button button-quiet"
        type="button"
        onClick={() => {
          if (hidden) {
            repositories.unhide([repository]);
          } else {
            repositories.hide([repository]);
          }
        }}
      >
        {hidden ? 'Show in list' : 'Hide from list'}
      </button>
    </SidePanel>
  );
}

function useSlashKeyToFocusSearch(): RefObject<HTMLInputElement | null> {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent): void => {
      const typing = event.target instanceof HTMLElement && event.target.matches('input, textarea, select');
      // Without a search on the page, the key stays the browser's.
      // Nor while the search is out of view, as behind a repository's details on a phone.
      const shown = input.current !== null && input.current.getClientRects().length > 0;
      if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && shown) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener('keydown', focus);
    return () => {
      document.removeEventListener('keydown', focus);
    };
  }, []);
  return input;
}

/**
 * Keeps the opened repository and the page's address together, as `AddressedRepository`
 * says. Returns whether a phone is arriving at the list, with no repository
 * named, which drops the repository kept open from before before the page paints.
 */
function useAddressedRepository(address: AddressedRepository, repositories: Repositories, phone: boolean): boolean {
  const named = address.named;
  const name = repositories.openedName;
  const shown = repositories.opened.value?.full_name;
  const listed = repositories.list.value !== undefined;
  const arrived = useRef(false);
  // Before the page paints, so a phone arriving at the list doesn't show a kept repository's screen first.
  useLayoutEffect(() => {
    if (arrived.current) {
      address.follow(phone);
    } else {
      arrived.current = true;
      address.arrive(phone);
    }
    // The screen's width is read as the address changes; a change of width alone moves no address.
  }, [address, named]);
  useLayoutEffect(() => {
    address.update(phone);
  }, [address, phone, name, shown, listed]);
  return phone && !arrived.current && named === undefined;
}

/**
 * On a phone, a repository's details open at their top, and the list comes
 * back from them where it was left, with the focus on the row that opened them, or on the page's heading
 * when that row is out of view.
 */
function useListReturn(
  details: boolean,
  phone: boolean,
  name: string | undefined,
): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement>(null);
  const scrolled = useRef(0);
  const closed = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (details) {
      closed.current = name;
      scrollTo(0, 0);
      return undefined;
    }
    if (closed.current !== undefined) {
      const row = document.querySelector<HTMLElement>(`button.row[data-repository="${CSS.escape(closed.current)}"]`);
      // Only focus that went with the details moves; one left elsewhere, as on the link that came here, stays.
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (phone && row !== null) {
        const y = scrolled.current;
        scrollTo(0, y);
        // Again once a back has run its course, since the browser puts back the scroll it kept for the entry,
        // which it took after the details had opened.
        requestAnimationFrame(() => {
          scrollTo(0, y);
        });
        if (lost) {
          row.focus({ preventScroll: true });
        }
      } else if (phone) {
        // With the row out of the list, as after a hide or a move into a closed folder, the list stays at its
        // top, and the heading, or Undo in the hide's confirmation after it, takes the focus.
        if (lost) {
          heading.current?.focus();
        }
      } else if (lost) {
        // Details that close because the screen grew stay beside the list, which wasn't left.
        row?.focus();
      }
    }
    closed.current = undefined;
    // Kept as it changes, since opening the details takes the list out of the page and the scroll with it.
    const keep = (): void => {
      scrolled.current = scrollY;
    };
    addEventListener('scroll', keep, { passive: true });
    return () => {
      removeEventListener('scroll', keep);
    };
  }, [details, phone, name]);
  return heading;
}

interface RepositoriesProps {
  readonly repositories: Repositories;
  readonly address: AddressedRepository;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly variablesOnGitHub: VariablesOnGitHub;
  readonly handlers: StartHandlers;
}

interface SelectedProps {
  readonly repositories: Repositories;
  readonly onDialog: (dialog: FolderDialog) => void;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly handlers: Pick<StartHandlers, 'onBatch' | 'onBatchImport'>;
  readonly onMoved: (folder: string | undefined) => void;
  readonly onDeselectAll: () => void;
  readonly onClose: () => void;
}

function SelectedPanel({
  repositories,
  onDialog,
  profiles,
  assignments,
  handlers,
  onMoved,
  onDeselectAll,
  onClose,
}: SelectedProps): JSX.Element {
  const selected = repositories.selected.value;
  const hidden = selected.filter((repository) => repositories.isHidden(repository));
  const target = repositories.moveTarget.value;
  return (
    <SidePanel label="Selected repositories" closeLabel="Deselect all and close" onClose={onClose}>
      <h2>{selected.length === 1 ? '1 repository selected' : `${selected.length} repositories selected`}</h2>
      <ul class="muted small selected-names">
        {selected.map((repository) => (
          <li key={repository.full_name} class="mono">
            {repository.full_name}
          </li>
        ))}
      </ul>
      <form
        class="panel-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (target === undefined) {
            return;
          }
          if (target.kind === 'new') {
            onDialog({ kind: 'new', repositories: selected, isTheSelection: true });
          } else {
            const folder = target.kind === 'folder' ? target.name : undefined;
            repositories.moveToFolder(selected, folder, { deselect: true });
            onMoved(folder);
          }
        }}
      >
        <label class="field-label" for="move-folder">
          Move to a folder
        </label>
        <div class="move-row">
          <FolderPicker
            id="move-folder"
            folders={repositories.folderNames.value}
            noFolder={noFolderChoice}
            value={
              target === undefined
                ? undefined
                : target.kind === 'folder'
                  ? target.name
                  : target.kind === 'new'
                    ? newFolderChoice
                    : noFolderChoice
            }
            onChange={(value) => {
              repositories.pickMoveTarget(
                value === newFolderChoice
                  ? { kind: 'new' }
                  : value === noFolderChoice
                    ? { kind: 'none' }
                    : { kind: 'folder', name: value },
              );
            }}
          />
          <button class="button" type="submit" disabled={target === undefined}>
            {target?.kind === 'new' ? 'New folder' : 'Move'}
          </button>
        </div>
      </form>
      <AddVariableToSelected
        selected={selected}
        repositories={repositories}
        assignments={assignments}
        profiles={profiles}
      />
      <ProfileForm
        profiles={profiles}
        id="batch-profile"
        label="Apply a profile to them"
        onSubmit={(profile) => {
          handlers.onBatch(
            selected.map((repository) => repository.full_name),
            profile,
          );
        }}
      >
        {() => (
          <>
            <button class="button button-primary" type="submit">
              Review apply
            </button>
            <p class="muted small">Each repository is reviewed first. Nothing is written until you apply.</p>
          </>
        )}
      </ProfileForm>
      <ChangeOnce
        onEdit={() => {
          handlers.onBatch(
            selected.map((repository) => repository.full_name),
            'once',
          );
        }}
        onImport={(fileName, text) =>
          handlers.onBatchImport(
            selected.map((repository) => repository.full_name),
            fileName,
            text,
          )
        }
      />
      <div class="panel-actions">
        <button class="button button-quiet" type="button" onClick={onDeselectAll}>
          Deselect all
        </button>
        {hidden.length > 0 && (
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              repositories.unhide(hidden);
            }}
          >
            Show in list
          </button>
        )}
        {hidden.length < selected.length && (
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              repositories.hide(selected);
            }}
          >
            Hide from list
          </button>
        )}
      </div>
    </SidePanel>
  );
}

/** Confirms a hide on whatever page is open, so leaving the list doesn't take its Undo away. */
export function useHideConfirmation(repositories: Repositories, notifications: Notifications): void {
  const justHidden = repositories.justHidden.value;
  useEffect(() => {
    const [first] = justHidden;
    if (first === undefined) {
      return undefined;
    }
    const isOne = justHidden.length === 1;
    return notifications.offerUndo({
      message: isOne
        ? `${first} is hidden from the list.`
        : `${justHidden.length} repositories are hidden from the list.`,
      detail: `Show hidden still finds ${isOne ? 'it' : 'them'}.`,
      // While hidden repositories show, one hidden from its details keeps them open, with the button that was pressed.
      takesFocus: !repositories.showHidden.peek() || isFocusLost(),
      undo: () => {
        repositories.undoHide();
      },
      onClosed: () => {
        repositories.forgetHide();
      },
      // On a phone, the details of an open repository cover the list.
      focusAfterwards: () =>
        [
          ...document.querySelectorAll<HTMLElement>(`button.row[data-repository="${CSS.escape(first)}"], .panel-back`),
        ].find((element) => element.getClientRects().length > 0),
    });
  }, [repositories, notifications, justHidden]);
}

function noMatch(search: string, filtering: boolean): string {
  if (!filtering) {
    return `No repository matches "${search}".`;
  }
  return search === ''
    ? 'No repository matches these filters.'
    : `No repository matches "${search}" and these filters.`;
}

export function RepositoriesPage({
  repositories,
  address,
  profiles,
  assignments,
  variablesOnGitHub,
  handlers,
}: RepositoriesProps): JSX.Element {
  const selected = repositories.selected.value;
  const search = useSlashKeyToFocusSearch();
  const list = repositories.list.value;
  const loading = repositories.loading.value;
  const groups = repositories.groups.value;
  const folders = repositories.folders.value;
  const opened = repositories.opened.value;
  const hiddenMatches = repositories.hiddenMatches.value;
  const [dialog, setDialog] = useState<FolderDialog | undefined>(undefined);
  const newFolderButton = useRef<HTMLButtonElement>(null);
  /**
   * Puts the focus in a folder once the page has drawn it: on its heading
   * when `on` is the toggle and it can be pressed, its profile tags or picker
   * after editing profiles, otherwise its menu, or New folder if it is gone.
   */
  const focusFolder = (name: string | undefined, on: 'toggle' | 'menu' | 'profiles'): void => {
    requestAnimationFrame(() => {
      const section = [...document.querySelectorAll<HTMLElement>('section.folder')].find(
        (found) => name !== undefined && found.getAttribute('aria-label')?.toLowerCase() === name.toLowerCase(),
      );
      const target =
        on === 'toggle'
          ? section?.querySelector<HTMLElement>('.folder-toggle:not(:disabled)')
          : on === 'profiles'
            ? section?.querySelector<HTMLElement>('.folder-profile-tags, .folder-profile-plus')
            : null;
      ((target?.getClientRects().length ?? 0) > 0
        ? target
        : (section?.querySelector<HTMLElement>('.folder-menu > summary') ?? newFolderButton.current)
      )?.focus();
    });
  };
  // The buttons that deselect go with the selection, so the focus moves to New folder.
  const deselectAll = (): void => {
    repositories.deselectAll();
    requestAnimationFrame(() => {
      newFolderButton.current?.focus();
    });
  };
  /**
   * After a rename or delete the menu that opened the dialog is gone, so the
   * focus goes to the folder's menu under its name now, or to New folder
   * once it is deleted. A new folder made with the selected repositories takes
   * the focus, since deselecting them closes the selection's panel; otherwise the
   * browser puts the focus back itself.
   */
  const closeDialog = (focus: string | undefined): void => {
    const opened = dialog?.kind;
    setDialog(undefined);
    if (opened === 'new') {
      if (focus !== undefined) {
        focusFolder(focus, 'toggle');
      }
      return;
    }
    focusFolder(focus, opened === 'profiles' ? 'profiles' : 'menu');
  };
  const fromApp = list?.source === 'installations';
  const total = list?.repositories.length ?? 0;
  const phone = usePhone();
  const drag = useRepositoryDrag(repositories);
  const folderDrag = useRepositoryFolderDrag(repositories);
  // On a phone the details are a screen of their own, which leaves any selected repositories with the list.
  const toList = useAddressedRepository(address, repositories, phone);
  const details = phone && opened !== undefined && !toList;
  const heading = useListReturn(details, phone, opened?.full_name);
  // Lets go of a repository opened before the selection too, whose panel would take the place of the closed one.
  const closeSelection = (): void => {
    repositories.open(undefined);
    repositories.deselectAll();
    focusRowOfClosedPanel(
      selected.map((repository) => repository.full_name),
      '.select-box',
      newFolderButton,
    );
  };

  return (
    <div
      class={
        details ? 'page page-details' : opened === undefined && selected.length === 0 ? 'page' : 'page page-with-panel'
      }
    >
      <section class="page-body" aria-labelledby="repositories-heading">
        <div class="page-heading">
          <div>
            <h1 id="repositories-heading" ref={heading} tabIndex={-1}>
              Repositories
            </h1>
            {list !== undefined && (
              <p class="muted">
                {fromApp
                  ? 'Repositories the Repotted App is installed on that you administer.'
                  : 'Repositories your account administers.'}
              </p>
            )}
          </div>
          {fromApp && total > 0 && (
            <div class="page-actions">
              <a class="button" href={repottedAppInstallUrl} target="_blank" rel="noreferrer">
                Add repositories
              </a>
            </div>
          )}
        </div>

        {list !== undefined && (
          <ChangedProfilesNotice
            changed={changedInView(assignments, repositories.repositoriesBeforeSearch.value)}
            assignments={assignments}
            onReviewProfiles={handlers.onReviewProfiles}
          />
        )}
        {repositories.installationsMissingPermissions.value.map((installation) => (
          <MissingPermissionsNotice key={installation.owner} installation={installation} />
        ))}
        {repositories.refusedInstallations.value.map((installation) => (
          <RefusedInstallationNotice key={installation.owner} installation={installation} />
        ))}
        <RepositoriesProblems repositories={repositories} />
        {list === undefined && loading && (
          <LoadingList>
            <LoadingLine {...loadingTexts.repositories} />
          </LoadingList>
        )}

        {list !== undefined && loading && (
          <Loading>
            <LoadingLine {...loadingTexts.repositoriesRefresh} />
          </Loading>
        )}
        {list !== undefined && total === 0 && repositories.refusedInstallations.value.length === 0 && (
          <div class="empty">
            <h2>No repositories yet</h2>
            <p>
              {fromApp
                ? 'The Repotted App is not installed on any repositories you administer yet.'
                : 'Your account administers no repositories.'}
            </p>
            {fromApp && (
              <a class="button button-primary" href={repottedAppInstallUrl} target="_blank" rel="noreferrer">
                Add repositories
              </a>
            )}
            <p>
              New to Repotted? See{' '}
              <DocsLink class="link link-in-text" href="https://docs.repotted.dev/how-it-works">
                how it works
              </DocsLink>
              .
            </p>
          </div>
        )}

        {total > 0 && (
          <>
            <div class="toolbar">
              <input
                ref={search}
                class="field"
                type="search"
                placeholder="Find a repository"
                aria-label="Find a repository"
                aria-keyshortcuts="/"
                value={repositories.search.value}
                onInput={(event) => {
                  repositories.search.value = event.currentTarget.value;
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    repositories.search.value = '';
                  }
                }}
              />
              <span class="muted" role="status">
                {repositories.countLabel.value}
              </span>
              {(repositories.owners.value.length > 1 || repositories.ownersFiltered.value) && (
                <OwnerFilter repositories={repositories} />
              )}
              <FilterMenu repositories={repositories} />
              <SortMenu repositories={repositories} />
              {(repositories.hiddenCount.value > 0 || repositories.showHidden.value) && (
                <div class="segments">
                  <label>
                    <input
                      type="checkbox"
                      checked={repositories.showHidden.value}
                      onChange={(event) => {
                        repositories.setShowHidden(event.currentTarget.checked);
                      }}
                    />
                    <span>
                      Show hidden <span class="muted count">{repositories.hiddenCount.value}</span>
                    </span>
                  </label>
                </div>
              )}
              <button
                ref={newFolderButton}
                class="button button-quiet"
                type="button"
                onClick={() => {
                  setDialog({ kind: 'new', repositories: selected, isTheSelection: true });
                }}
              >
                New folder
              </button>
              {selected.length > 0 && (
                <button class="button button-quiet" type="button" onClick={deselectAll}>
                  Deselect all
                </button>
              )}
            </div>

            <FilterChips repositories={repositories} search={search} />

            {repositories.everyOwnerHidden.value ? (
              <div class="empty">
                <h2>Every owner is hidden</h2>
                <p>Show the owners again to see their repositories.</p>
                <button
                  class="button"
                  type="button"
                  onClick={() => {
                    repositories.showAllOwners();
                  }}
                >
                  Show all
                </button>
              </div>
            ) : repositories.everyRepositoryHidden.value ? (
              <div class="empty">
                <h2>Every repository here is hidden</h2>
                <p>Show hidden repositories to find them.</p>
                <button
                  class="button"
                  type="button"
                  onClick={() => {
                    repositories.setShowHidden(true);
                  }}
                >
                  Show hidden
                </button>
              </div>
            ) : groups.length === 0 && folders.length === 0 ? (
              <div class="empty">
                <h2>No repositories found</h2>
                <p>
                  {noMatch(repositories.search.value.trim(), repositories.filtering.value)}
                  {hiddenMatches > 0 &&
                    (hiddenMatches === 1 ? ' 1 hidden repository does.' : ` ${hiddenMatches} hidden repositories do.`)}
                </p>
                {repositories.search.value.trim() !== '' && (
                  <button
                    class="button"
                    type="button"
                    onClick={() => {
                      repositories.search.value = '';
                      search.current?.focus();
                    }}
                  >
                    Clear search
                  </button>
                )}
                {repositories.filtering.value && (
                  <button
                    class="button"
                    type="button"
                    onClick={() => {
                      repositories.clearFilters();
                      requestAnimationFrame(() => {
                        search.current?.focus();
                      });
                    }}
                  >
                    Clear filters
                  </button>
                )}
                {hiddenMatches > 0 && (
                  <button
                    class="button"
                    type="button"
                    onClick={() => {
                      repositories.setShowHidden(true);
                    }}
                  >
                    Show hidden
                  </button>
                )}
              </div>
            ) : (
              <div class={loading ? 'groups groups-stale' : 'groups'}>
                {folders.map((folder) => (
                  <ListedFolder
                    key={folder.name}
                    folder={folder}
                    repositories={repositories}
                    profiles={profiles}
                    assignments={assignments}
                    phone={phone}
                    drag={drag}
                    folderDrag={folderDrag}
                    onDialog={setDialog}
                  />
                ))}
                {folders.length > 0 && groups.length > 0 && <p class="section-label">Not in a folder</p>}
                {groups.map((group) => (
                  <section key={group.owner} aria-label={group.owner}>
                    <h2 class="group-heading">
                      <span>{group.owner}</span>
                      {group.personal && <span class="pill">You</span>}
                      <span class="muted count">{group.repositories.length}</span>
                    </h2>
                    <ul class="rows repository-rows">
                      {group.repositories.map((repository) => (
                        <RepositoryRow
                          key={repository.full_name}
                          repository={repository}
                          repositories={repositories}
                          assignments={assignments}
                          phone={phone}
                          withOwner={false}
                          drag={drag}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      {selected.length > 0 && !details ? (
        <SelectedPanel
          repositories={repositories}
          onDialog={setDialog}
          profiles={profiles}
          assignments={assignments}
          handlers={handlers}
          onMoved={(folder) => {
            focusFolder(folder, 'toggle');
          }}
          onDeselectAll={deselectAll}
          onClose={closeSelection}
        />
      ) : (
        opened !== undefined && (
          <RepositoryPanel
            repository={opened}
            repositories={repositories}
            onDialog={setDialog}
            profiles={profiles}
            handlers={handlers}
            assignments={assignments}
            variablesOnGitHub={variablesOnGitHub}
            onBack={
              details
                ? () => {
                    address.close();
                  }
                : undefined
            }
            onClose={() => {
              repositories.open(undefined);
              focusRowOfClosedPanel([opened.full_name], '.row', heading);
            }}
          />
        )
      )}
      {dialog?.kind === 'profiles' ? (
        <FolderProfilesDialog
          name={dialog.name}
          repositories={repositories}
          profiles={profiles}
          assignments={assignments}
          onClose={closeDialog}
        />
      ) : dialog?.kind === 'delete' ? (
        <DeleteFolderDialog repositories={repositories} name={dialog.name} onClose={closeDialog} />
      ) : dialog?.kind === 'reorder' ? (
        <ReorderFolderDialog repositories={repositories} name={dialog.name} onClose={closeDialog} />
      ) : dialog?.kind === 'reorder-folders' ? (
        <ReorderFoldersDialog repositories={repositories} openedFrom={dialog.name} onClose={closeDialog} />
      ) : (
        dialog !== undefined && <FolderNameDialog repositories={repositories} dialog={dialog} onClose={closeDialog} />
      )}
    </div>
  );
}
