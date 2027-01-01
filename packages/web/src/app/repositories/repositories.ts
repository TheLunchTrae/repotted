import { computed, signal } from '@preact/signals';
import {
  type GitHub,
  GitHubError,
  type InstallationMissingPermissions,
  listRepositories,
  type OwnerType,
  parseRepo,
  sameName,
} from '@repotted/core';

import { isSignedOut, type User } from '../account/account.js';
import { byPosition, type FolderDrop, inChosenOrder, orderAfterDrop, reorderedAround } from '../chosen-order.js';
import { messageOf } from '../failure.js';
import {
  byFolderName,
  type Folder,
  folderByLowerCaseRepository,
  foldersIn,
  hiddenOwnersKey,
  hiddenRepositoriesKey,
  namesIn,
  repositoryFoldersKey,
  shownArchivedRepositoriesKey,
} from '../preferences/preference-changes.js';
import type { Preferences } from '../preferences/preferences.js';
import type { SharedPreferences } from '../preferences/shared-preferences.js';
import { until } from '../until.js';
import { withMembers } from '../with-members.js';
import { type IsVariable, isVariablePath, joinedParts, partsOf, withAssigned } from './assigned-variables.js';
import { isSameList } from './saved-assignments.js';
import {
  type ArchivedFilter,
  filterChips,
  filterCount,
  filtersIn,
  filtersToSave,
  type ListFilters,
  noFilters,
  passesFilters,
  sorted,
  type SortOrder,
  sortOrderIn,
  type VisibilityFilter,
} from './sort-and-filters.js';

type RepositoryList = Awaited<ReturnType<typeof listRepositories>>;
export type Repository = RepositoryList['repositories'][number];

export function whyLeftOut(owners: string): string {
  return `GitHub won't list the repositories of ${owners}, so they're left out.`;
}

export function whoCanCheckTheInstallation(owner: string): string {
  return `An owner of ${owner} can check the Repotted App's installation.`;
}

export interface OwnerChoice {
  readonly owner: string;
  readonly personal: boolean;
  readonly count: number;
  readonly shown: boolean;
}

export interface OwnerGroup {
  readonly owner: string;
  readonly personal: boolean;
  readonly repositories: readonly Repository[];
}

export interface FolderGroup {
  readonly name: string;
  readonly open: boolean;
  /** As in the owners' groups, and while searching, those that match. */
  readonly repositories: readonly Repository[];
  readonly holdsNoListedRepository: boolean;
}

export interface RepositoriesListed {
  readonly inView: readonly Pick<Repository, 'full_name' | 'archived'>[];
  readonly hidden: readonly Pick<Repository, 'full_name'>[];
}

export type MoveTarget =
  | { readonly kind: 'folder'; readonly name: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'new' };

export interface RefreshWait {
  /** False for the pause after a refresh. */
  readonly rateLimited: boolean;
  readonly until: Date;
}

/** So repeated presses of Refresh don't spend the account's GitHub requests. */
export const refreshPause = 15_000;
/** For a rate limit GitHub gives no time for, or a time already past, as GitHub advises for a secondary limit. */
const rateLimitPause = 60_000;

export interface TopicChoice {
  readonly topic: string;
  /** Of the repositories the other filters leave, those with the topic. */
  readonly count: number;
  readonly chosen: boolean;
}

/** Each part left undefined stays as it is saved. */
export interface FolderProfilesEdit {
  readonly profiles?: readonly string[] | undefined;
  readonly variables?: readonly string[] | undefined;
  readonly applyProfilesOnMove?: boolean | undefined;
}

export interface FolderMoveOptions {
  readonly deselect?: boolean;
}

const closedFoldersKey = 'closed-repository-folders';
const sortOrderKey = 'repository-sort-order';
const filtersKey = 'repository-filters';

function ownerOf(repository: Repository): string {
  return repository.full_name.split('/')[0] ?? repository.full_name;
}

function nameWithoutOwner(fullName: string): string {
  return fullName.slice(fullName.indexOf('/') + 1);
}

/**
 * The repositories go to the end of the named folder, unless they are in it,
 * or out of every folder with none named. A named folder that is missing, say
 * deleted elsewhere meanwhile, is made again, so the repositories aren't lost.
 */
function withMoved(folders: readonly Folder[], repositories: readonly string[], name: string | undefined): Folder[] {
  const moving = new Set(repositories.map((repository) => repository.toLowerCase()));
  if (name !== undefined && !folders.some((folder) => sameName(folder.name, name))) {
    return [...withMoved(folders, repositories, undefined), { name, repositories: [...repositories] }];
  }
  return folders.map((folder) => {
    if (name === undefined || !sameName(folder.name, name)) {
      return { ...folder, repositories: folder.repositories.filter((filed) => !moving.has(filed.toLowerCase())) };
    }
    const entering = repositories.filter(
      (repository) => !folder.repositories.some((filed) => sameName(filed, repository)),
    );
    return { ...folder, repositories: [...folder.repositories, ...entering] };
  });
}

function withProfilesOf(folder: Folder, other: Folder, isVariable: IsVariable): Folder {
  const profiles = withAssigned(folder.profiles ?? [], other.profiles ?? [], isVariable);
  return {
    ...folder,
    ...(profiles.length > 0 ? { profiles } : {}),
    ...(other.applyProfilesOnMove === true ? { applyProfilesOnMove: true } : {}),
  };
}

function inFolderOrder(repositories: readonly Repository[], folder: Folder): readonly Repository[] {
  return inChosenOrder(
    repositories,
    folder.repositories.map((filed) => filed.toLowerCase()),
    (repository) => repository.full_name.toLowerCase(),
  );
}

function lowerCaseNamesIn(value: unknown): ReadonlySet<string> {
  return new Set(namesIn(value).map((name) => name.toLowerCase()));
}

/** Undefined deletes the key. */
function kept(list: readonly string[]): readonly string[] | undefined {
  return list.length > 0 ? list : undefined;
}

interface WhatIsAssigned {
  readonly isVariable: IsVariable;
  readonly wasSetUp: (repository: string) => boolean;
}

const nothingAssigned: WhatIsAssigned = { isVariable: isVariablePath, wasSetUp: () => false };

export class Repositories {
  readonly loading = signal(false);
  readonly error = signal<string | undefined>(undefined);
  /** Undefined until the first list arrives. */
  readonly list = signal<RepositoryList | undefined>(undefined);
  /** The moment every row counts back from to say how long ago a push was. */
  readonly listReadAt = computed(() => (this.list.value === undefined ? 0 : Date.now()));
  readonly search = signal('');
  readonly preferences: SharedPreferences;
  readonly showHidden = signal(false);
  /** Undo brings them back. */
  readonly justHidden = signal<readonly string[]>([]);
  readonly moveReviewNotice = signal<string | undefined>(undefined);
  /** Of those just hidden, the ones that were selected, which Undo selects again. */
  #justDeselected: readonly string[] = [];
  /** The repository let go of when the last hide took it out of view, which Undo opens again. */
  #justClosed: string | undefined;

  readonly #github: GitHub;
  readonly #user: User;
  readonly #browser: Preferences;
  readonly #onSignedOut: () => void;
  /** Says why when no review can start now. */
  readonly #onReviewProfiles: (repositories: readonly string[]) => string | undefined;
  readonly #assigned: WhatIsAssigned;
  readonly #hiddenOwners = computed(() => namesIn(this.preferences.read(hiddenOwnersKey)));
  /** In the order chosen for them, if any, with those made since after them, by name. */
  readonly #folders = computed<readonly Folder[]>(() =>
    foldersIn(this.preferences.read(repositoryFoldersKey)).toSorted(byPosition),
  );
  readonly #folderByLowerCaseRepository = computed(() => folderByLowerCaseRepository(this.#folders.value));
  readonly #archived = computed(() => (this.list.value?.repositories ?? []).filter(({ archived }) => archived));
  /** In lower case, those the user hid and every archived one that nothing saved gives a reason to list. */
  readonly #hiddenNames = computed<ReadonlySet<string>>(() => {
    const shownArchived = lowerCaseNamesIn(this.preferences.read(shownArchivedRepositoriesKey));
    const hiddenByDefault = this.#archived.value
      .filter(
        (repository) =>
          !shownArchived.has(repository.full_name.toLowerCase()) &&
          this.folderOf(repository) === undefined &&
          !this.#assigned.wasSetUp(repository.full_name),
      )
      .map((repository) => repository.full_name.toLowerCase());
    return new Set([...lowerCaseNamesIn(this.preferences.read(hiddenRepositoriesKey)), ...hiddenByDefault]);
  });
  /** Kept in this browser alone, so opening or closing a folder commits nothing. */
  readonly #closedFolders = signal<readonly string[]>([]);
  /** Kept in this browser alone, as how the list is viewed rather than how it is organized. */
  readonly sortOrder = signal<SortOrder>('name-ascending');
  readonly filters = signal<ListFilters>(noFilters);
  /** The folder last picked to move the selected repositories to, or made from the selected panel. */
  readonly #moveTarget = signal<MoveTarget | undefined>(undefined);
  readonly #openedName = signal<string | undefined>(undefined);
  readonly #selectedNames = signal<ReadonlySet<string>>(new Set());
  readonly #refreshWait = signal<RefreshWait | undefined>(undefined);
  readonly #timeCountdownLastRead = signal(Date.now());
  #clock: ReturnType<typeof setTimeout> | undefined;

  constructor(
    github: GitHub,
    user: User,
    preferences: SharedPreferences,
    browser: Preferences,
    onSignedOut: () => void,
    onReviewProfiles: (repositories: readonly string[]) => string | undefined = () => undefined,
    assigned: WhatIsAssigned = nothingAssigned,
  ) {
    this.#github = github;
    this.#user = user;
    this.preferences = preferences;
    this.#browser = browser;
    this.#closedFolders.value = namesIn(browser.read(closedFoldersKey));
    this.sortOrder.value = sortOrderIn(browser.read(sortOrderKey));
    this.filters.value = filtersIn(browser.read(filtersKey));
    this.#onSignedOut = onSignedOut;
    this.#onReviewProfiles = onReviewProfiles;
    this.#assigned = assigned;
  }

  /** Tells a variable from a profile in a folder's list. */
  get isVariable(): IsVariable {
    return this.#assigned.isVariable;
  }

  isHidden(repository: Repository): boolean {
    return this.#hiddenNames.value.has(repository.full_name.toLowerCase());
  }

  /** Its full name, when the list has it and GitHub shows it to everyone. */
  publicRepositoryNamed(fullName: string): string | undefined {
    return this.list.value?.repositories.find((listed) => sameName(listed.full_name, fullName) && !listed.private)
      ?.full_name;
  }

  /** Undefined while the list isn't read, and for a repository it doesn't have that the user doesn't own. */
  ownerTypeOf(fullName: string): OwnerType | undefined {
    const listed = this.list.value?.repositories.find(({ full_name: name }) => sameName(name, fullName));
    return listed?.owner_type ?? (sameName(parseRepo(fullName).owner, this.#user.login) ? 'user' : undefined);
  }

  /** What the installation on the repository's owner lacks, whether or not the owner is hidden. */
  missingPermissionsOf(repository: Repository): InstallationMissingPermissions | undefined {
    return this.list.value?.missing_permissions.find(({ owner }) => sameName(owner, ownerOf(repository)));
  }

  /** Without its owner, unless another listed repository has the same name or the list isn't read yet. */
  shortNameOf(fullName: string): string {
    const { repositories: listed } = this.list.value ?? {};
    const name = nameWithoutOwner(fullName);
    return listed === undefined ||
      listed.some(({ full_name: other }) => sameName(nameWithoutOwner(other), name) && !sameName(other, fullName))
      ? fullName
      : name;
  }

  readonly installationsMissingPermissions = computed(() =>
    (this.list.value?.missing_permissions ?? []).filter(
      (installation) => !this.#hiddenOwners.value.some((name) => sameName(name, installation.owner)),
    ),
  );

  readonly refusedInstallations = computed(() =>
    (this.list.value?.refused_installations ?? []).filter(
      (installation) => !this.#hiddenOwners.value.some((name) => sameName(name, installation.owner)),
    ),
  );

  /** Each owner with a listed repository, and each whose repositories GitHub won't list, which then counts none. */
  readonly owners = computed<readonly OwnerChoice[]>(() => {
    const counts = new Map<string, number>();
    const count = (owner: string, repositories: number): void => {
      const known = [...counts.keys()].find((name) => sameName(name, owner)) ?? owner;
      counts.set(known, (counts.get(known) ?? 0) + repositories);
    };
    for (const repository of this.list.value?.repositories ?? []) {
      count(ownerOf(repository), 1);
    }
    for (const installation of this.list.value?.refused_installations ?? []) {
      count(installation.owner, 0);
    }
    return [...counts]
      .map(([owner, count]) => ({
        owner,
        personal: sameName(owner, this.#user.login),
        count,
        shown: !this.#hiddenOwners.value.some((name) => sameName(name, owner)),
      }))
      .sort((left, right) =>
        left.personal === right.personal
          ? left.owner.localeCompare(right.owner, undefined, { sensitivity: 'base' })
          : left.personal
            ? -1
            : 1,
      );
  });

  readonly #ownersRepositories = computed<readonly Repository[]>(() => {
    const shown = this.owners.value.filter((owner) => owner.shown);
    return (this.list.value?.repositories ?? []).filter((repository) =>
      shown.some((owner) => sameName(owner.owner, ownerOf(repository))),
    );
  });

  readonly hiddenCount = computed(
    () => this.#ownersRepositories.value.filter((repository) => this.isHidden(repository)).length,
  );

  readonly repositoriesBeforeSearch = computed<readonly Repository[]>(() =>
    this.#ownersRepositories.value.filter((repository) => this.showHidden.value || !this.isHidden(repository)),
  );

  /** Once the first list is read, what of it is in view whatever a search or filter shows, and what is hidden. Undefined when it can't be read. */
  async onceListed(): Promise<RepositoriesListed | undefined> {
    await until(() => this.list.value !== undefined || !this.loading.value);
    const inView = this.repositoriesBeforeSearch.peek();
    const list = this.list.peek();
    return list === undefined
      ? undefined
      : { inView, hidden: list.repositories.filter((repository) => !inView.includes(repository)) };
  }

  readonly #inEachFolderBeforeSearch = computed(() =>
    Map.groupBy(this.repositoriesBeforeSearch.value, (repository) => this.folderOf(repository)),
  );

  readonly filterCount = computed(() => filterCount(this.filters.value));
  readonly filtering = computed(() => this.filterCount.value > 0);
  readonly filterChips = computed(() => filterChips(this.filters.value));

  readonly #filteredRepositories = computed<readonly Repository[]>(() =>
    this.repositoriesBeforeSearch.value.filter((repository) => passesFilters(repository, this.filters.value)),
  );

  /**
   * Every topic of the repositories in view, with any chosen topic no
   * repository has now, so it can still be unchosen.
   */
  readonly topicChoices = computed<readonly TopicChoice[]>(() => {
    const filters = this.filters.value;
    const listed = this.repositoriesBeforeSearch.value;
    const topics = new Set([...listed.flatMap((repository) => repository.topics), ...filters.topics]);
    const others = listed.filter((repository) => passesFilters(repository, filters, 'topics'));
    return [...topics]
      .toSorted((left, right) => left.localeCompare(right))
      .map((topic) => ({
        topic,
        count: others.filter((repository) => repository.topics.includes(topic)).length,
        chosen: filters.topics.includes(topic),
      }));
  });

  readonly folderNames = computed<readonly string[]>(() => this.#folders.value.map((folder) => folder.name));

  /**
   * A folder whose name holds the search shows all of its repositories, and
   * one with a repository that matches shows those, open while the search
   * lasts. A folder whose repositories are all out of view, of hidden owners
   * or hidden themselves, doesn't show, as they wouldn't in their owners'
   * groups; an empty one does, so it can be filled, unless a search that
   * doesn't name it or a filter is on. Filters narrow a folder as they do the
   * owners' groups, and its repositories follow the sort order.
   */
  readonly folders = computed<readonly FolderGroup[]>(() => {
    const words = this.search.value.trim().toLowerCase();
    const foldersHoldingListed = new Set(
      (this.list.value?.repositories ?? []).map((repository) => this.folderOf(repository)),
    );
    const filtering = this.filtering.value;
    return this.#folders.value.flatMap((folder) => {
      const empty = !foldersHoldingListed.has(folder.name);
      const inView = (this.#inEachFolderBeforeSearch.value.get(folder.name) ?? []).filter((repository) =>
        passesFilters(repository, this.filters.value),
      );
      const named = words === '' || folder.name.toLowerCase().includes(words);
      const matching = named
        ? inView
        : inView.filter((repository) => repository.full_name.toLowerCase().includes(words));
      if (matching.length === 0 && !(empty && named && !filtering)) {
        return [];
      }
      return [
        {
          name: folder.name,
          open: words !== '' || !this.#closedFolders.value.some((name) => sameName(name, folder.name)),
          repositories: this.#inFolderOrder(folder, matching),
          holdsNoListedRepository: empty,
        },
      ];
    });
  });

  /** The order chosen for the folder stands in for the default sort; any other sort is a look at the list, and covers it. */
  #inFolderOrder(folder: Folder, repositories: readonly Repository[]): readonly Repository[] {
    return folder.ordered === true && this.sortOrder.value === 'name-ascending'
      ? inFolderOrder(repositories, folder)
      : sorted(repositories, this.sortOrder.value);
  }

  /** What is in the folder, whatever a search, a filter or the sort shows: by name, and in the order chosen for it, if any. */
  orderIn(name: string): {
    readonly byName: readonly Repository[];
    readonly chosen: readonly Repository[] | undefined;
  } {
    const folder = this.folder(name);
    const byName = sorted(
      folder === undefined ? [] : (this.#inEachFolderBeforeSearch.value.get(folder.name) ?? []),
      'name-ascending',
    );
    return { byName, chosen: folder?.ordered === true ? inFolderOrder(byName, folder) : undefined };
  }

  folderOf(repository: Pick<Repository, 'full_name'>): string | undefined {
    return this.#folderByLowerCaseRepository.value.get(repository.full_name.toLowerCase())?.folder.name;
  }

  readonly groups = computed<readonly OwnerGroup[]>(() => {
    const words = this.search.value.trim().toLowerCase();
    const repositories = sorted(
      this.#filteredRepositories.value.filter(
        (repository) => this.folderOf(repository) === undefined && repository.full_name.toLowerCase().includes(words),
      ),
      this.sortOrder.value,
    );
    return this.owners.value
      .filter((owner) => owner.shown)
      .map((owner) => ({
        owner: owner.owner,
        personal: owner.personal,
        repositories: repositories.filter((repository) => sameName(ownerOf(repository), owner.owner)),
      }))
      .filter((group) => group.repositories.length > 0);
  });

  /** A search or filters with no match name how many hidden repositories match. */
  readonly hiddenMatches = computed(() => {
    if (this.showHidden.value) {
      return 0;
    }
    const words = this.search.value.trim().toLowerCase();
    return this.#ownersRepositories.value.filter(
      (repository) =>
        this.isHidden(repository) &&
        passesFilters(repository, this.filters.value) &&
        (repository.full_name.toLowerCase().includes(words) ||
          (this.folderOf(repository)?.toLowerCase().includes(words) ?? false)),
    ).length;
  });

  readonly everyRepositoryHidden = computed(
    () => this.hiddenCount.value > 0 && this.repositoriesBeforeSearch.value.length === 0,
  );

  /** A search, a hide, or a closed folder that takes the opened repository out of view clears this. */
  readonly opened = computed<Repository | undefined>(() => {
    const name = this.#openedName.value;
    return name === undefined ? undefined : this.inView(name);
  });

  readonly #inView = computed<readonly Repository[]>(() =>
    [...this.folders.value.filter((folder) => folder.open), ...this.groups.value].flatMap(
      (group) => group.repositories,
    ),
  );

  inView(name: string): Repository | undefined {
    return this.#inView.value.find((repository) => sameName(repository.full_name, name));
  }

  /**
   * A repository a search or a hidden owner takes out of view stays selected,
   * since selecting across searches is how several are found; hiding a
   * repository deselects it.
   */
  readonly selected = computed<readonly Repository[]>(() =>
    (this.list.value?.repositories ?? []).filter((repository) => this.#selectedNames.value.has(repository.full_name)),
  );

  readonly ownersFiltered = computed(() => this.owners.value.some((owner) => !owner.shown));
  readonly everyOwnerHidden = computed(() => {
    const withRepositories = this.owners.value.filter((owner) => owner.count > 0);
    return withRepositories.length > 0 && withRepositories.every((owner) => !owner.shown);
  });

  /** For a page that offers the listed repositories and has none to offer. */
  readonly whyNoneListed = computed(() => {
    const refused = (this.list.value?.refused_installations ?? []).map((installation) => installation.owner);
    if (this.error.value !== undefined) {
      return `Couldn't read your repositories (${this.error.value}). Refresh at the top of the page to try again.`;
    }
    if (this.list.value === undefined) {
      return 'Reading your repositories…';
    }
    return refused.length > 0
      ? `${whyLeftOut(new Intl.ListFormat('en').format(refused))} ${whoCanCheckTheInstallation(refused.length === 1 ? refused.join('') : 'each')}`
      : 'No repositories are listed. Add the Repotted App to one first.';
  });

  readonly ownersLabel = computed(() => {
    const shown = this.owners.value.filter((owner) => owner.shown);
    const [only] = shown;
    if (shown.length === this.owners.value.length) {
      return 'All owners';
    }
    if (only === undefined) {
      return 'No owners';
    }
    return shown.length > 1 ? `${shown.length} owners` : only.personal ? 'Personal' : only.owner;
  });

  readonly countLabel = computed(() => {
    const total = this.list.value?.repositories.length ?? 0;
    const shown = this.#filteredRepositories.value.length;
    return shown === total ? `All ${total}` : `${shown} of ${total}`;
  });

  readonly secondsUntilRefreshCanRun = computed(() => {
    const until = this.#refreshWait.value?.until.getTime() ?? 0;
    return Math.max(0, Math.ceil((until - this.#timeCountdownLastRead.value) / 1000));
  });

  readonly refreshWait = computed(() =>
    this.secondsUntilRefreshCanRun.value > 0 ? this.#refreshWait.value : undefined,
  );

  setSortOrder(order: SortOrder): void {
    this.sortOrder.value = order;
    this.#browser.write(sortOrderKey, order === 'name-ascending' ? undefined : order);
  }

  setVisibilityFilter(visibility: VisibilityFilter): void {
    this.#setFilters({ ...this.filters.value, visibility });
  }

  setArchivedFilter(archived: ArchivedFilter): void {
    this.#setFilters({ ...this.filters.value, archived });
  }

  setTopicChosen(topic: string, chosen: boolean): void {
    const others = this.filters.value.topics.filter((kept) => kept !== topic);
    this.#setFilters({ ...this.filters.value, topics: chosen ? [...others, topic] : others });
  }

  clearFilters(): void {
    this.#setFilters(noFilters);
  }

  #setFilters(filters: ListFilters): void {
    this.filters.value = filters;
    this.#browser.write(filtersKey, filtersToSave(filters));
  }

  /** Unlike `refresh`, with no pause after it. */
  async load(): Promise<void> {
    await this.#read();
  }

  async refresh(): Promise<void> {
    if (this.loading.value || this.refreshWait.value !== undefined) {
      return;
    }
    await this.#read();
    this.#waitUntil(Date.now() + refreshPause, false);
  }

  /**
   * The hidden owners and repositories are read again with the list, so the
   * list shows once both are known. A failure keeps the list already shown.
   */
  async #read(): Promise<void> {
    if (this.loading.value) {
      return;
    }
    this.loading.value = true;
    this.error.value = undefined;
    try {
      const [list] = await Promise.all([listRepositories(this.#github), this.preferences.reload()]);
      this.list.value = list;
      // A selected repository the account no longer lists drops out, so it isn't selected again if it returns.
      const listed = new Set(list.repositories.map((repository) => repository.full_name));
      const kept = [...this.#selectedNames.value].filter((name) => listed.has(name));
      if (kept.length !== this.#selectedNames.value.size) {
        this.#setSelected(new Set(kept));
      }
    } catch (error) {
      if (isSignedOut(error)) {
        this.#onSignedOut();
      } else {
        if (error instanceof GitHubError && error.rateLimited) {
          // GitHub's reset time is by its clock; one that has already passed by this device's waits the minute.
          const retryAt = error.retryAt?.getTime() ?? 0;
          this.#waitUntil(retryAt > Date.now() ? retryAt : Date.now() + rateLimitPause, true);
        }
        this.error.value = messageOf(error);
      }
    } finally {
      this.loading.value = false;
    }
  }

  #waitUntil(until: number, rateLimited: boolean): void {
    if (until <= Date.now() || until <= (this.refreshWait.value?.until.getTime() ?? 0)) {
      return;
    }
    this.#refreshWait.value = { rateLimited, until: new Date(until) };
    this.#tick();
  }

  #tick(): void {
    clearTimeout(this.#clock);
    this.#timeCountdownLastRead.value = Date.now();
    const left = (this.#refreshWait.value?.until.getTime() ?? 0) - this.#timeCountdownLastRead.value;
    if (left <= 0) {
      this.#clock = undefined;
      return;
    }
    const toNextSecond = left % 1000;
    this.#clock = setTimeout(
      () => {
        this.#tick();
      },
      toNextSecond === 0 ? 1000 : toNextSecond,
    );
  }

  /** Kept while the repository is out of view or before the list arrives. */
  get openedName(): string | undefined {
    return this.#openedName.value;
  }

  /** Leaves the last hide's Undo in place, which then opens no other repository. */
  open(repository: Pick<Repository, 'full_name'> | undefined): void {
    this.#openedName.value = repository?.full_name;
    this.#justClosed = undefined;
  }

  /**
   * Doesn't move on from the last hide: its Undo opens the repository again
   * if the hide took it out of view.
   */
  dropOpened(): void {
    const name = this.#openedName.value;
    if (name !== undefined && this.justHidden.value.includes(name)) {
      this.#justClosed = name;
    }
    this.#openedName.value = undefined;
  }

  setShowHidden(shown: boolean): void {
    this.showHidden.value = shown;
    this.forgetHide();
  }

  /** A hidden repository stays hidden when the list no longer has it, so it is still hidden if it returns. */
  hide(repositories: readonly Repository[]): void {
    const hiding = repositories.filter((repository) => !this.isHidden(repository));
    const adding = hiding.map((repository) => repository.full_name);
    this.preferences.update(hiddenRepositoriesKey, (current) => {
      const have = lowerCaseNamesIn(current);
      return kept([...namesIn(current), ...adding.filter((name) => !have.has(name.toLowerCase()))]);
    });
    this.#forgetShownArchived(hiding);
    if (hiding.length > 0) {
      this.justHidden.value = adding;
      this.#justDeselected = repositories
        .map((repository) => repository.full_name)
        .filter((name) => this.#selectedNames.value.has(name));
      this.#justClosed = undefined;
    }
    this.selectEach(repositories, false);
  }

  unhide(repositories: readonly Pick<Repository, 'full_name'>[]): void {
    const showing = new Set(repositories.map((repository) => repository.full_name.toLowerCase()));
    this.preferences.update(hiddenRepositoriesKey, (current) =>
      kept(namesIn(current).filter((name) => !showing.has(name.toLowerCase()))),
    );
    this.#keepArchivedListed(
      this.#archived.value.filter((repository) => showing.has(repository.full_name.toLowerCase())),
    );
    this.forgetHide();
  }

  forgetHide(): void {
    this.justHidden.value = [];
    this.#justDeselected = [];
    this.#justClosed = undefined;
  }

  /** For a change that can take an archived repository out of its folder or off its profiles or variables, which alone kept it listed. */
  withoutHidingArchived<Result>(change: () => Result): Result {
    const listedBefore = this.#archived.value.filter((repository) => !this.isHidden(repository));
    const result = change();
    this.#keepArchivedListed(listedBefore);
    return result;
  }

  #keepArchivedListed(repositories: readonly Repository[]): void {
    const adding = repositories.filter((repository) => this.isHidden(repository)).map(({ full_name }) => full_name);
    if (adding.length > 0) {
      this.preferences.update(shownArchivedRepositoriesKey, (current) => {
        const have = lowerCaseNamesIn(current);
        return [...namesIn(current), ...adding.filter((name) => !have.has(name.toLowerCase()))];
      });
    }
  }

  #forgetShownArchived(repositories: readonly Repository[]): void {
    const forgetting = new Set(repositories.map((repository) => repository.full_name.toLowerCase()));
    const isForgotten = (name: string): boolean => forgetting.has(name.toLowerCase());
    if (namesIn(this.preferences.read(shownArchivedRepositoriesKey)).some(isForgotten)) {
      this.preferences.update(shownArchivedRepositoriesKey, (current) =>
        kept(namesIn(current).filter((name) => !isForgotten(name))),
      );
    }
  }

  undoHide(): void {
    const deselected = this.#justDeselected;
    const closed = this.#justClosed;
    this.unhide(this.justHidden.value.map((full_name) => ({ full_name })));
    this.#setSelected(new Set([...this.#selectedNames.value, ...deselected]));
    if (closed !== undefined) {
      this.#openedName.value = closed;
    }
  }

  select(repository: Repository, selected: boolean): void {
    this.selectEach([repository], selected);
  }

  selectEach(repositories: readonly Repository[], selected: boolean): void {
    const names = repositories.map((repository) => repository.full_name);
    this.#setSelected(withMembers(this.#selectedNames.value, names, selected));
  }

  isSelected(repository: Repository): boolean {
    return this.#selectedNames.value.has(repository.full_name);
  }

  deselectAll(): void {
    this.#setSelected(new Set());
  }

  #setSelected(names: ReadonlySet<string>): void {
    this.#selectedNames.value = names;
    if (names.size === 0) {
      this.#moveTarget.value = undefined;
    }
  }

  setOwnerShown(owner: string, shown: boolean): void {
    this.preferences.update(hiddenOwnersKey, (current) => {
      const others = namesIn(current).filter((name) => !sameName(name, owner));
      return kept(shown ? others : [...others, owner]);
    });
  }

  /** An owner that was hidden and is not in the list now stays hidden, so it is still hidden when it returns. */
  showOnlyPersonal(): void {
    const listed = this.owners.value;
    this.preferences.update(hiddenOwnersKey, (current) => {
      const absent = namesIn(current).filter((name) => !listed.some((owner) => sameName(owner.owner, name)));
      return kept([...absent, ...listed.filter((owner) => !owner.personal).map((owner) => owner.owner)]);
    });
  }

  /** Including any that was hidden and is not in the list now. */
  showAllOwners(): void {
    this.preferences.write(hiddenOwnersKey, undefined);
  }

  folderNameProblem(name: string, folderBeingRenamed?: string): string | undefined {
    const trimmed = name.trim();
    if (trimmed === '') {
      return 'Give the folder a name.';
    }
    const taken = this.#folders.value.find(
      (folder) =>
        sameName(folder.name, trimmed) &&
        (folderBeingRenamed === undefined || !sameName(folder.name, folderBeingRenamed)),
    );
    return taken === undefined ? undefined : `There's already a folder called ${taken.name}.`;
  }

  /**
   * A folder picked or made from the selected panel is followed under any
   * name it was given since. The choice goes once nothing is selected.
   */
  readonly moveTarget = computed<MoveTarget | undefined>(() => {
    const picked = this.#moveTarget.value;
    if (picked?.kind !== 'folder') {
      return picked;
    }
    const name = this.folderNames.value.find((folder) => sameName(folder, picked.name));
    return name === undefined ? undefined : { kind: 'folder', name };
  });

  pickMoveTarget(target: MoveTarget): void {
    this.#moveTarget.value = target;
  }

  folder(name: string): Folder | undefined {
    return this.#folders.value.find((folder) => sameName(folder.name, name));
  }

  /** `added` picks what to add to the folder's own list as it is when it is saved. A profile goes before the folder's variables. */
  addToFolder(name: string, added: (assigned: readonly string[]) => readonly string[]): Promise<boolean> {
    return this.#saveFolders((folders) =>
      folders.map((folder) => {
        const assigned = folder.profiles ?? [];
        const profiles = sameName(folder.name, name)
          ? withAssigned(assigned, added(assigned), this.isVariable)
          : assigned;
        return isSameList(profiles, assigned) ? folder : { ...folder, profiles };
      }),
    );
  }

  setFolderProfiles(name: string, edit: FolderProfilesEdit): Promise<boolean> {
    return this.#saveFolders((folders) =>
      folders.map((folder) => {
        if (!sameName(folder.name, name)) {
          return folder;
        }
        const { profiles: saved = [], applyProfilesOnMove: savedOnMove = false, ...keptFolder } = folder;
        const parts = partsOf(saved, this.isVariable);
        const profiles = joinedParts(saved, {
          profiles: [...new Set(edit.profiles ?? parts.profiles)],
          variables: [...new Set(edit.variables ?? parts.variables)],
        });
        const applyProfilesOnMove = edit.applyProfilesOnMove ?? savedOnMove;
        return {
          ...keptFolder,
          ...(profiles.length > 0 ? { profiles } : {}),
          ...(applyProfilesOnMove ? { applyProfilesOnMove: true } : {}),
        };
      }),
    );
  }

  reviewFolderProfiles(name: string): string | undefined {
    const members = this.folder(name)?.repositories ?? [];
    if (members.length === 0) {
      return 'Move a repository into this folder before reviewing an apply.';
    }
    const problem = this.#onReviewProfiles(members);
    return problem === undefined ? undefined : `${problem} When that finishes, review this folder again.`;
  }

  /**
   * Answers why not when the name can't be used. A folder of that name saved
   * elsewhere meanwhile takes the repositories instead.
   */
  createFolder(
    name: string,
    repositories: readonly Repository[] = [],
    { deselect = false }: FolderMoveOptions = {},
  ): string | undefined {
    const problem = this.folderNameProblem(name);
    if (problem !== undefined) {
      return problem;
    }
    const trimmed = name.trim();
    const moving = repositories.map((repository) => repository.full_name);
    this.#updateFolders((folders) => withMoved(folders, moving, trimmed));
    if (deselect) {
      this.#deselect(repositories);
    }
    // Made from the selected panel and left empty, it is where the panel moves them.
    if (deselect && this.#selectedNames.value.size > 0) {
      this.#moveTarget.value = { kind: 'folder', name: trimmed };
    }
    return undefined;
  }

  /**
   * Answers why not when the name can't be used. A folder of the new name
   * saved elsewhere meanwhile takes this folder's repositories and profiles
   * instead, after its own.
   */
  renameFolder(name: string, to: string): string | undefined {
    const problem = this.folderNameProblem(to, name);
    if (problem !== undefined) {
      return problem;
    }
    const trimmed = to.trim();
    this.#updateFolders((folders) => {
      const renamed = folders.find((folder) => sameName(folder.name, name));
      if (renamed === undefined) {
        return folders;
      }
      const into = folders.find((folder) => folder !== renamed && sameName(folder.name, trimmed));
      return into === undefined
        ? folders.map((folder) => (folder === renamed ? { ...folder, name: trimmed } : folder))
        : withMoved(
            folders
              .filter((folder) => folder !== renamed)
              .map((folder) => (folder === into ? withProfilesOf(folder, renamed, this.isVariable) : folder)),
            renamed.repositories,
            into.name,
          );
    });
    this.#updateClosed((closed) =>
      closed.some((folder) => sameName(folder, name))
        ? [...closed.filter((folder) => !sameName(folder, name)), trimmed]
        : closed,
    );
    const picked = this.#moveTarget.value;
    if (picked?.kind === 'folder' && sameName(picked.name, name)) {
      this.#moveTarget.value = { kind: 'folder', name: trimmed };
    }
    return undefined;
  }

  /**
   * Lists the folder's repositories in the order of `repositories`, or by
   * name again with none. Those of the folder it leaves out, such as hidden
   * ones, keep their places, and one that arrives later goes to the end.
   * Resolves with whether it was saved.
   */
  reorderFolder(name: string, repositories: readonly Repository[] | undefined): Promise<boolean> {
    return this.#saveFolders((folders) =>
      folders.map((folder) => {
        if (!sameName(folder.name, name)) {
          return folder;
        }
        const { ordered: _ordered, ...byName } = folder;
        if (repositories === undefined) {
          return byName;
        }
        const placed = repositories
          .map((repository) => folder.repositories.find((filed) => sameName(filed, repository.full_name)))
          .filter((filed) => filed !== undefined);
        return {
          ...byName,
          ordered: true,
          repositories: reorderedAround(folder.repositories, placed),
        };
      }),
    );
  }

  /** By name, and in the order chosen for them, if any. */
  readonly folderOrder = computed<{
    readonly byName: readonly string[];
    readonly chosen: readonly string[] | undefined;
  }>(() => ({
    byName: this.#folders.value.toSorted(byFolderName).map(({ name }) => name),
    chosen: this.#folders.value.some(({ position }) => position !== undefined) ? this.folderNames.value : undefined,
  }));

  /** Lists the folders in the order of `names`, or by name again with none. Resolves with whether it was saved. */
  reorderFolders(names: readonly string[] | undefined): Promise<boolean> {
    return this.#saveFolders((folders) => {
      const order =
        names === undefined
          ? []
          : reorderedAround(
              folders.toSorted(byPosition).map(({ name }) => name),
              names,
            );
      return folders.map(({ position: _position, ...folder }) => {
        const index = order.indexOf(folder.name);
        return index === -1 ? folder : { ...folder, position: index + 1 };
      });
    });
  }

  /** With one of the selected repositories go all of them, those out of view included, as with Move. */
  draggedWith(repository: Repository): readonly Repository[] {
    return this.isSelected(repository) ? this.selected.value : [repository];
  }

  /**
   * What dropping the repositories on the folder does. Those all in it already
   * are put in order, while the list shows the order chosen for a folder.
   */
  dropOnFolder(name: string, dragged: readonly Repository[]): FolderDrop | undefined {
    const folder = this.folder(name)?.name;
    if (folder === undefined || dragged.length === 0) {
      return undefined;
    }
    if (dragged.some((repository) => this.folderOf(repository) !== folder)) {
      return 'move';
    }
    return this.sortOrder.value === 'name-ascending' ? 'reorder' : undefined;
  }

  /**
   * The folder's whole order once the repositories are dropped after the
   * first `rowsAbove` of those a search or filter shows, or undefined when
   * that leaves what shows as it is.
   */
  orderAfterDrop(name: string, dropped: readonly Repository[], rowsAbove: number): readonly Repository[] | undefined {
    const shown = this.folders.value.find((folder) => sameName(folder.name, name))?.repositories ?? [];
    const { byName, chosen } = this.orderIn(name);
    return orderAfterDrop({ order: chosen ?? byName, shown, dropping: new Set(dropped), rowsAbove });
  }

  deleteFolder(name: string): void {
    this.withoutHidingArchived(() => {
      this.#updateFolders((folders) => folders.filter((folder) => !sameName(folder.name, name)));
    });
    this.#updateClosed((closed) => closed.filter((folder) => !sameName(folder, name)));
    const picked = this.#moveTarget.value;
    if (picked?.kind === 'folder' && sameName(picked.name, name)) {
      this.#moveTarget.value = undefined;
    }
  }

  /** `deselect` is for repositories selected to be moved, which have then gone where they were selected for. */
  moveToFolder(
    repositories: readonly Repository[],
    name: string | undefined,
    { deselect = false }: FolderMoveOptions = {},
  ): void {
    const moving = repositories.map((repository) => repository.full_name);
    const target = name === undefined ? undefined : this.folder(name);
    const entering = moving.filter(
      (repository) => target?.repositories.some((filed) => sameName(filed, repository)) !== true,
    );
    this.withoutHidingArchived(() => {
      this.#updateFolders((folders) => withMoved(folders, moving, name));
    });
    if (deselect) {
      this.#deselect(repositories);
    }
    if (target?.applyProfilesOnMove === true && (target.profiles ?? []).length > 0 && entering.length > 0) {
      const problem = this.#onReviewProfiles(entering);
      this.moveReviewNotice.value =
        problem === undefined
          ? undefined
          : `${entering.join(', ')} moved to ${target.name}. ${problem} When that finishes, open each moved repository and choose Review apply for its profiles.`;
    }
  }

  /** Undo after a hide doesn't select these again either. */
  #deselect(repositories: readonly Repository[]): void {
    this.selectEach(repositories, false);
    const gone = new Set(repositories.map((repository) => repository.full_name));
    this.#justDeselected = this.#justDeselected.filter((name) => !gone.has(name));
  }

  setFolderOpen(name: string, open: boolean): void {
    this.#updateClosed((closed) => [...closed.filter((folder) => !sameName(folder, name)), ...(open ? [] : [name])]);
  }

  /** Changes the folders as they are when saved, so folders saved elsewhere, or not yet read, are kept. */
  #updateFolders(change: (folders: readonly Folder[]) => readonly Folder[]): void {
    this.#saveFolders(change).catch(() => undefined);
  }

  #saveFolders(change: (folders: readonly Folder[]) => readonly Folder[]): Promise<boolean> {
    return this.preferences.save(repositoryFoldersKey, (current) => {
      const next = change(foldersIn(current));
      return next.length > 0 ? next.toSorted(byFolderName) : undefined;
    });
  }

  #updateClosed(change: (closed: readonly string[]) => readonly string[]): void {
    const next = change(this.#closedFolders.value);
    this.#closedFolders.value = next;
    this.#browser.write(closedFoldersKey, next.length > 0 ? next : undefined);
  }
}
