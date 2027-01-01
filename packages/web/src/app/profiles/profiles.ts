import { batch, computed, signal } from '@preact/signals';
import {
  type BundledChoice,
  captureProfile,
  captureDefinition,
  checkActionPatterns,
  commitProfileChanges,
  type CompanionFile,
  type ConfigChange,
  configCommitMessage,
  type DefinitionKind,
  parseProfile,
  withRewrittenReferences,
  declaredReferences,
  findActions,
  findGitHubApp,
  type GitHub,
  keepOnNextSync,
  listProfiles,
  assertOwnSettings,
  editOwnSettings,
  type OwnerType,
  type OwnSettings,
  parseRepo,
  profileDisplayName,
  previewOwnSettings,
  type ProfileImport,
  profilesChangedSinceSync,
  readInstallationSettingsUrl,
  readProfileForEditing,
  readProfileImport,
  ProfileError,
  repositoryOfOwnSettingsPath,
  resolveOwnSettings,
  sameName,
  resolveProfilesTogether,
  stringifyProfile,
  syncFolder,
  type SyncOptions,
  type UnsyncedProfile,
  hiddenCharacterIn,
  visibleText,
} from '@repotted/core';
import * as z from 'zod/mini';

import { mkdir, readFile, rm, stat, writeFile } from '../../engine/files.js';
import { basename, dirname, join, relative, resolve } from '../../engine/path.js';
import { isSignedOut } from '../account/account.js';
import { type FolderDrop, inChosenOrder, orderAfterDrop, reorderedAround } from '../chosen-order.js';
import { failureMessage, messageOf, succeeds } from '../failure.js';
import type { Preferences } from '../preferences/preferences.js';
import { ActionPatternChecks } from '../profile-editor/action-pattern-checks.js';
import { ActionSearch } from '../profile-editor/action-search.js';
import { GitHubAppLookup } from '../profile-editor/bypass-actors.js';
import type { SaveMode } from '../profile-editor/entry-edits.js';
import type { ResolvedProfile } from '../profile-editor/own-drafts.js';
import { type EditorStore, type OwnerChoice, ProfileEditor, profileStore } from '../profile-editor/profile-editor.js';
import {
  asVariableName,
  problemOfValueLikeSecret,
  variableNameProblem,
  variablesLikeSecretsAmong,
  variablesSetIn,
} from '../profile-editor/variables.js';
import { SerialQueue } from '../storage/serial-queue.js';
import { withMembers } from '../with-members.js';
import { BackgroundChanges, type ChangeOfPlaces, type ChangingFolder } from './background-changes.js';
import { BackgroundWork, type BackgroundWorkItem, ChangedSinceAsked } from './background-work.js';
import { markConfigRepository, normalFolder, unmarkConfigRepository } from './config-marker.js';
import { definitionTypes, libraryFolder } from './definition-types.js';
import {
  type LocalFolder,
  type LocalFolders,
  replaceWorkingCopy,
  syncLocalFolder,
  unsyncedFiles,
} from './local-folder.js';
import { pageTurns } from './page-turns.js';
import { profilePaths, renameHiddenOwnSettings, writeFileMakingFolder } from './profile-files.js';
import {
  byFolderPath,
  folderAfterMove,
  folderChange,
  type FolderMove,
  folderOrderChange,
  type FolderPositions,
  foldersOfLibrary,
  foldersWithFiles,
  folderOnPage,
  isDeletion,
  isInFolder,
  isAmongLibraries,
  isOwnSettingsFolder,
  libraryOf,
  moveChange,
  nounsOf,
  nounWithArticle,
  parentFolder,
  type SavedFolder,
  shownFolder,
  withFoldersOver,
} from './profile-folders.js';
import {
  type ImportedDefinition,
  placeBundledDefinitions,
  saveStagedImport,
  stageProfileImport,
  type StagedImport,
  variablesBesideEditor,
} from './profile-import.js';
import { profileNameProblem } from './profile-name.js';
import {
  type ChangeToPlaces,
  everyFolderIn,
  foldersEmptied,
  pathInPlaces,
  type Places,
  placesAfter,
  placesWithout,
} from './profile-places.js';
import { rulesetTypeOf, type RulesetType } from './ruleset-types.js';
import { saveReusableDefinitions } from './save-reusable-definitions.js';
import { type UncapturedSettings, uncapturedSettings } from './uncaptured-settings.js';

export type ProfileListing = Awaited<ReturnType<typeof listProfiles>>[number];

export type ProfilesSource =
  | { readonly kind: 'browser' }
  | { readonly kind: 'folder'; readonly name: string }
  | { readonly kind: 'repository'; readonly repository: string; readonly path: string };

export type SyncState =
  | { readonly status: 'none' }
  | { readonly status: 'syncing' }
  | { readonly status: 'synced'; readonly pulled: number; readonly pushed: number }
  | {
      readonly status: 'failed';
      readonly message: string;
      /** Only when every other file did sync. */
      readonly syncedOtherFiles?: { readonly pulled: number; readonly pushed: number };
    };

function broughtNothingIn(sync: SyncState): boolean {
  const synced = sync.status === 'failed' ? sync.syncedOtherFiles : sync.status === 'synced' ? sync : undefined;
  return synced?.pulled === 0;
}

function syncEnded(pulled: number, pushed: number, refused: readonly { readonly reason: string }[]): SyncState {
  return refused.length === 0
    ? { status: 'synced', pulled, pushed }
    : {
        status: 'failed',
        message: refused.map(({ reason }) => reason).join('. '),
        syncedOtherFiles: { pulled, pushed },
      };
}

export type NewProfileStart =
  | { readonly kind: 'empty' }
  | { readonly kind: 'repository'; readonly repository: string }
  | { readonly kind: 'duplicate'; readonly source: ProfileListing };

export interface NewProfile {
  readonly name: string;
  readonly definitionKind?: DefinitionKind;
  readonly targetName?: string;
  /**
   * For a variable: what a new one holds, and whether the user said that a
   * value that looks like a secret isn't one. The answer is for that value
   * alone, so a capture names the one it was refused for.
   */
  readonly variable?: { readonly value: string; readonly saidNotToBeSecret: boolean };
  /** From the profiles folder; '' for the profiles folder itself. */
  readonly folder: string;
  readonly start: NewProfileStart;
  /** A capture takes the repository's owner type. */
  readonly ownerType: OwnerType | undefined;
}

/** A repository being read for a new profile or definition. */
interface Capture {
  readonly repository: string;
  readonly profile: Omit<NewProfile, 'start'>;
  /** Its file is there, so it is too late to stop it. */
  readonly isMade: boolean;
  /** The variable's value, when the capture failed because it looks like a secret. It is only to be asked about, never shown. */
  readonly valueLikeSecret?: string;
}

interface AskedCreate {
  readonly profile: NewProfile;
  readonly signal: AbortSignal | undefined;
  readonly onWritten: (() => void) | undefined;
  readonly onValueLikeSecret: ((value: string) => void) | undefined;
}

function folderProblem(folder: string): string | undefined {
  if (isOwnSettingsFolder(folder)) {
    return `${folder} is where Repotted keeps repositories' own settings. Choose another folder.`;
  }
  const unusable =
    hiddenCharacterIn(folder) !== undefined ||
    folder.split('/').some((part) => folder !== '' && /^\.|^$|[\\:*?"<>|]|[. ]$/u.test(part));
  return unusable ? `${visibleText(shownFolder(folder))} is not a folder a profile can go in.` : undefined;
}

/** Where a file already is, for a message: its folder as its page shows it, or its library or the profiles folder. */
function placeInWords(folder: string): string {
  const shown = shownFolder(folder);
  const library = definitionTypes.find(({ kind }) => libraryFolder(kind) === folder);
  return shown === '' ? (library?.title ?? 'the profiles folder') : shown;
}

function newVariableProblem(name: string, variable: NewProfile['variable']): string | undefined {
  return (
    variableNameProblem(asVariableName(name)) ??
    (variable === undefined || variable.value === ''
      ? 'Give the variable a value.'
      : variable.saidNotToBeSecret
        ? undefined
        : problemOfValueLikeSecret(variable.value))
  );
}

function nameInFolder(listing: ProfileListing): string {
  return basename(listing.file);
}

export interface ProfileFolderNode {
  readonly name: string;
  /** From the profiles folder, with `/` separators; '' for the profiles folder itself. */
  readonly path: string;
  /** Counts the profiles that show in it and in the folders under it. */
  readonly count: number;
  /** Whether it holds no profile and no folder, whatever a search or filter shows. */
  readonly empty: boolean;
  readonly open: boolean;
  readonly folders: readonly ProfileFolderNode[];
  readonly profiles: readonly ProfileListing[];
}

/** What a profile is assigned to by itself, rather than through a folder. */
export type ProfileAssignee = {
  readonly name: string;
  /** The profiles asked about that it uses, by path in the profiles folder. */
  readonly profiles: readonly string[];
} & ({ readonly kind: 'repository' } | { readonly kind: 'folder'; readonly repositoryCount: number });

/** Profiles and folders under new paths, for what names them to follow. */
export interface ProfilesMove {
  /** By path in the profiles folder, where each moved file goes. */
  readonly files: ReadonlyMap<string, string>;
  readonly folder?: FolderMove | undefined;
  /** Folders to keep though no file may be in them. */
  readonly savedFolders: readonly string[];
  /** A folder given an order, or its order taken away. */
  readonly ordered?: SavedFolder | undefined;
  readonly positions?: FolderPositions | undefined;
}

/** The settings kept beside the profiles that name them, or their folders, by path. */
export interface ProfileUse {
  savedFolders(): readonly SavedFolder[];
  /** Every repository that uses any of the files, its folder's profiles included. */
  repositoriesUsing(files: readonly string[]): readonly string[];
  assigneesOf(files: readonly string[]): readonly ProfileAssignee[];
  /** The repositories whose apply isn't finished, and names one of the files in what it checks or records. */
  repositoriesBeingApplied(files: readonly string[]): readonly string[];
  /** Changes nothing, and throws, when something other than `confirmed` uses the files. */
  unassign(
    files: readonly string[],
    confirmed: readonly ProfileAssignee[],
    emptiedFolders: readonly string[],
  ): Promise<void>;
  /** As `unassign`, in the commit that `commit` makes with the file the assignments are kept in. */
  unassignInCommit(
    files: readonly string[],
    confirmed: readonly ProfileAssignee[],
    emptiedFolders: readonly string[],
    source: ProfilesSource,
    commit: (assignments: CompanionFile) => Promise<void>,
  ): Promise<void>;
  follow(move: ProfilesMove): Promise<void>;
  /** As `follow`, in the commit that `commit` makes with the file the settings are kept in. */
  followInCommit(
    move: ProfilesMove,
    source: ProfilesSource,
    commit: (settings: CompanionFile) => Promise<void>,
  ): Promise<void>;
}

/** Where files went, by path in the profiles folder, with undefined for one that was deleted. */
type Relocation = ReadonlyMap<string, string | undefined>;

/** Where the file at `path` is after `relocations`, or undefined once it is deleted. */
export function pathAfter(path: string, relocations: readonly Relocation[]): string | undefined {
  return relocations.reduce<string | undefined>(
    (now, relocation) => (now !== undefined && relocation.has(now) ? relocation.get(now) : now),
    path,
  );
}

/** For a change that a config repository gets behind the page, with what to do once it has. */
export type OnMade = () => void;

interface ChangeWithPlan {
  readonly folder?: ChangingFolder;
  /** Those asked about by name, rather than for being in a folder. */
  readonly listings?: readonly ProfileListing[];
  readonly problem: (places: Places) => string | undefined;
  readonly plan: (places: Places) => MovePlan;
  /** What the page shows differently for it, such as a folder opened. */
  readonly showOnPage?: () => void;
}

function commitSubject(changes: readonly ConfigChange[]): string {
  return configCommitMessage(changes).split('\n', 1)[0] ?? '';
}

interface MovePlan extends ChangeToPlaces {
  /** What the commit is named after. */
  readonly changes: readonly ConfigChange[];
}

interface MovedFile {
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

/** A file that stays, with its references to moved files rewritten. */
interface RepointedFile {
  readonly file: string;
  readonly text: string;
  readonly before: string;
}

const sourceKey = 'profiles-source';
const savedSource = z.union([
  z.object({ kind: z.literal('browser') }),
  z.object({ kind: z.literal('folder'), name: z.string() }),
  z.object({ kind: z.literal('repository'), repository: z.string(), path: z.string() }),
]);

// The engine's record of what a folder and its repository last agreed on.
const syncRecord = '.repotted-sync.json';
const browserFolder = '/profiles/browser';
// The working copy of the folder on this computer, and where one is made ready before it takes that place.
const computerFolder = '/profiles/folder';
const nextComputerFolder = '/profiles/folder-next';
const unsavedFirst = 'Save or reset your unsaved changes first.';
const movedMeanwhile = 'What was to move has been moved or deleted since, so nothing was changed.';
const unsyncedFirst =
  'The folder on this computer has not received every change made here. Sync with it first, or choose the folder again.';

function stillChanging(name: string): string {
  return `${name} is still being moved or deleted. Try again once that's done.`;
}

function folderOf(source: ProfilesSource): string {
  if (source.kind === 'browser') {
    return browserFolder;
  }
  if (source.kind === 'folder') {
    return computerFolder;
  }
  // One working copy for each repository and folder in it, since a copy syncs with only one.
  return `/profiles/github/${source.repository.toLowerCase()}/@${encodeURIComponent(source.path)}`;
}

/** Outside every profiles folder, so nothing staged is listed or synced. */
const importStaging = '/imports';

/**
 * A file being imported: read, then, for a profile that carries reusable
 * definitions, waiting for `chooseImport`, then staged with an editor open
 * on it until `saveImport` adds it or `cancelImport` drops it.
 */
export interface ImportInProgress {
  /** The name of the file chosen. */
  readonly file: string;
  /** The file's name without its extension, which the import is saved as unless renamed. */
  readonly name: string;
  readonly imported: ProfileImport;
  readonly staged?: StagedImport;
  readonly editor?: ProfileEditor;
}

/** What was changed here and the config repository doesn't have. */
export interface SavesToGitHub {
  readonly repository: string;
  /** On their way there, or waiting for a sync that works. */
  readonly changes: readonly UnsyncedProfile[];
  /** Why the last sync failed, until the next one starts. */
  readonly problem: string | undefined;
  /** Changed on GitHub too, by path in the profiles folder, so the user has to choose a version. */
  readonly conflicts: readonly string[];
}

/** By its path in the profiles folder without `.yaml`, or as the repository's whose own settings it holds. */
export function shownFileName(profilePath: string): string {
  const repository = repositoryOfOwnSettingsPath(profilePath);
  return repository === undefined ? profileDisplayName(profilePath) : `${repository}'s own settings`;
}

/** With what those reference in turn. None for a file that isn't there or isn't valid YAML. */
async function referencedFiles(file: string | undefined): Promise<readonly string[]> {
  const found = new Set(file === undefined ? [] : [file]);
  for (const holder of found) {
    try {
      for (const reference of declaredReferences(await readFile(holder, 'utf8'))) {
        found.add(join(dirname(holder), reference));
      }
    } catch {
      continue;
    }
  }
  return [...found].filter((each) => each !== file);
}

/** `profilesUnder` gives the files of the profiles they apply over, as the assignments have them at each read. */
function ownSettingsStore(
  folder: string,
  repository: string,
  profilesUnder: () => readonly string[],
  ownerTypeOfRepositories: () => OwnerType | undefined,
): EditorStore {
  const own = (file: string): OwnSettings => ({ file, repository, profiles: profilesUnder() });
  const readAlone = async (file: string, text: string): Promise<ResolvedProfile> => {
    const alone = await readProfileForEditing(file, text);
    assertOwnSettings(text, repository);
    return alone;
  };
  const readText = (file: string): Promise<string | undefined> => readFile(file, 'utf8').catch(() => undefined);
  const resolve = async (file: string): Promise<ResolvedProfile> => {
    try {
      return await resolveOwnSettings(own(file));
    } catch (error) {
      const text = await readText(file);
      const alone = text === undefined ? undefined : await readAlone(file, text);
      // Its own problems can be put right in the editor. Any other is a profile's under it.
      if (alone?.problems !== undefined && alone.problems.length > 0) {
        return alone;
      }
      // Each can be read by itself and they conflict together, which a change here can settle.
      const profilesCanBeRead = await succeeds(resolveProfilesTogether(profilesUnder()));
      if (alone !== undefined && profilesCanBeRead && error instanceof ProfileError && error.problems.length > 0) {
        return { ...alone, problems: error.problems };
      }
      throw new Error(messageOf(error).replaceAll(`${folder}/`, ''), { cause: error });
    }
  };
  return {
    canHoldDrafts: false,
    ownSettingsOf: repository,
    ownerTypeOfRepositories,
    sharedDefinitions: 'link variables',
    readText,
    resolve,
    checkText: readAlone,
    preview: async (file, edits) => ({
      before: await resolve(file),
      after: await previewOwnSettings(own(file), edits),
    }),
    edit: (file, edits) => editOwnSettings(own(file), edits),
  };
}

/**
 * Changes to the folder take turns, so nothing reads it while it is being
 * changed. A sync with GitHub that runs behind other work takes a turn only
 * for the parts that touch the folder, so a change made meanwhile never
 * waits for GitHub.
 */
export class Profiles {
  readonly source = signal<ProfilesSource>({ kind: 'browser' });
  readonly sync = signal<SyncState>({ status: 'none' });
  /** The profiles that changed both here and where they sync with since the last sync, by path in the folder. */
  readonly conflicts = signal<readonly string[]>([]);
  readonly listings = signal<readonly ProfileListing[]>([]);
  readonly definitions = computed(() => this.listings.value.filter((listing) => listing.kind !== undefined));
  readonly listingError = signal<string | undefined>(undefined);
  /** Listed after the first sync. What an earlier visit left can miss own settings that were added elsewhere. */
  readonly listed = signal(false);
  /** There is a list to show and to add to, though it may be what an earlier visit left. */
  readonly hasList = signal(false);
  readonly profileWorkUnderWay = signal(false);
  readonly search = signal('');
  /** The one type of ruleset that the Rulesets page shows; undefined for every type. */
  readonly rulesetTypeShown = signal<RulesetType | undefined>(undefined);
  /** Until the next change of where profiles are kept. */
  readonly connectError = signal<string | undefined>(undefined);
  /** Whether this browser has a choice of where profiles are kept, saved now or on an earlier visit. */
  readonly chosen = signal(false);
  /** What a move of where profiles are kept left undone, such as the config repository's topic or marker; until the next move. */
  readonly markProblem = signal<string | undefined>(undefined);
  /** The browser wants the user's leave again on each visit before the folder on this computer can be used. */
  readonly needsFolderAccess = signal(false);
  /** By the file of the profile each capture made. */
  readonly settingsCaptureCouldNotRead = signal<ReadonlyMap<string, UncapturedSettings>>(new Map());
  readonly opened = signal<{ readonly file: string; readonly text: string } | undefined>(undefined);
  readonly importing = signal<ImportInProgress | undefined>(undefined);
  /** Staging or saving the import, which a cancel waits for before it removes the staging folder. */
  #importWork: Promise<string | undefined> | undefined;

  readonly #github: GitHub;
  readonly #preferences: Preferences;
  readonly #onSignedOut: () => void;
  readonly #folderTurns = new SerialQueue();
  /** Syncs, and the work that holds the folder while it syncs, run one at a time. Joined before a turn, never from inside one. */
  readonly #syncs = new SerialQueue();
  readonly #syncQueued = signal(false);
  readonly #changedSinceSync = signal<readonly UnsyncedProfile[]>([]);
  readonly #closedFolders = signal<ReadonlySet<string>>(new Set());
  readonly #selectedFile = signal<string | undefined>(undefined);
  /** One for each profile opened since profiles were last moved, so unsaved changes outlast a look at another profile. */
  readonly #editors = signal<readonly ProfileEditor[]>([]);
  readonly #firstListing = Promise.withResolvers<undefined>();
  /** The files that captures under way will make, each with its capture, so no other new profile takes their names. */
  readonly #namesHeld = signal<ReadonlyMap<string, AskedCreate>>(new Map());
  readonly #folders: LocalFolders | undefined;
  readonly #profileUse = signal<ProfileUse | undefined>(undefined);
  #moveUnderWay: Promise<unknown> | undefined;
  /** As the profiles folder has them. */
  readonly #places = computed<Places>(() => ({
    listings: this.listings.value,
    savedFolders: this.#profileUse.value?.savedFolders() ?? [],
  }));
  readonly backgroundChanges = new BackgroundChanges(this.#places);
  readonly captures = new BackgroundWork<Capture>();
  /** What this visit moved and deleted, in order. */
  readonly relocations = signal<readonly Relocation[]>([]);
  /** The files that syncs changed here, in order, of which the list shows the first `#takenInShown`. */
  #takenIn: readonly string[] = [];
  #takenInShown = 0;
  /** The folder on this computer, once the browser has let the page use it this visit. */
  #localFolder: LocalFolder | undefined;

  constructor(github: GitHub, preferences: Preferences, onSignedOut: () => void, folders?: LocalFolders) {
    this.#github = github;
    this.#preferences = preferences;
    this.#onSignedOut = onSignedOut;
    this.#folders = folders;
    const saved = savedSource.safeParse(preferences.read(sourceKey));
    if (saved.success) {
      this.source.value = saved.data;
      this.chosen.value = true;
    }
  }

  trackUse(use: ProfileUse): void {
    this.#profileUse.value = use;
  }

  readonly folder = computed(() => folderOf(this.source.value));

  /** A link the capture notice can do without: a failure to find it leaves the notice as it is. */
  async #installationSettingsUrl(owner: string): Promise<string | null> {
    try {
      return await readInstallationSettingsUrl(this.#github, owner);
    } catch (error) {
      if (isSignedOut(error)) {
        throw error;
      }
      return null;
    }
  }

  readonly editor = computed(() =>
    this.#editors.value.find(
      (editor) => editor.ownSettingsOf === undefined && editor.file === this.#selectedFile.value,
    ),
  );

  readonly unsaved = computed<ReadonlySet<string>>(
    () => new Set(this.#editors.value.filter((editor) => editor.dirty.value).map((editor) => editor.file)),
  );

  readonly selected = computed(() => this.listings.value.find((listing) => listing.file === this.#selectedFile.value));

  readonly unsavedNames = computed(() =>
    this.#editors.value
      .filter((editor) => editor.dirty.value)
      .map((editor) => shownFileName(this.#pathOfFile(editor.file))),
  );

  /**
   * Answers `unsaved` when a profile keeps its changes: one that can't be
   * saved, as with a value that isn't valid, and one with a draft, which a
   * save here would apply unseen. Answers `unsynced` when all are saved in
   * this browser but the last sync failed or left a conflict, so where the
   * profiles are kept lacks them.
   */
  async saveAll(): Promise<'saved' | 'unsaved' | 'unsynced'> {
    for (const editor of this.#editors.value.filter((item) => item.dirty.value && item.draftCount.value === 0)) {
      await editor.save((write) => this.write(write, editor.file));
    }
    if (this.unsaved.value.size > 0) {
      return 'unsaved';
    }
    await this.#syncsSoFar();
    return this.sync.value.status === 'failed' || this.conflicts.value.length > 0 ? 'unsynced' : 'saved';
  }

  async discardAll(): Promise<void> {
    for (const editor of this.#editors.value.filter((item) => item.dirty.value)) {
      await editor.resetAll();
    }
  }

  readonly tree = computed<ProfileFolderNode>(() => this.#treeOf(undefined));

  /** A library's definitions by folder; one kept outside the library's own folder is in no folder here. */
  libraryTree(kind: DefinitionKind): ProfileFolderNode {
    return this.#treeOf(kind);
  }

  #hasRulesetTypeShown(listing: ProfileListing): boolean {
    const shown = this.rulesetTypeShown.value;
    return shown === undefined || rulesetTypeOf(listing.ruleset_target) === shown;
  }

  #isShown(listing: ProfileListing): boolean {
    return listing.kind === undefined
      ? `${shownFolder(folderOnPage(listing.folder, undefined))}/${listing.name}`
          .toLowerCase()
          .includes(this.#searched())
      : listing.kind !== 'ruleset' || this.#hasRulesetTypeShown(listing);
  }

  #searched(): string {
    return this.search.value.trim().toLowerCase();
  }

  /** What was just made has to be in the list it lands on. */
  #showTypeOfRuleset(file: string): void {
    const made = this.listings.value.find((listing) => listing.file === file);
    if (made?.kind === 'ruleset' && !this.#hasRulesetTypeShown(made)) {
      this.rulesetTypeShown.value = undefined;
    }
  }

  #treeOf(kind: DefinitionKind | undefined): ProfileFolderNode {
    const words = kind === undefined ? this.#searched() : '';
    const onlyRulesetTypeShown = kind === 'ruleset' && this.rulesetTypeShown.value !== undefined;
    const listings = this.listingsOnPage(kind);
    const shown = listings.filter((listing) => this.#isShown(listing));
    const folders = this.foldersIn(kind);
    const build = (path: string): ProfileFolderNode => {
      const under = shown.filter((listing) => isInFolder(folderOnPage(listing.folder, kind), path));
      const inside = folders.filter((folder) => folder !== path && parentFolder(folder) === path);
      return {
        name: basename(path),
        path,
        count: under.length,
        empty: inside.length === 0 && !listings.some((listing) => isInFolder(folderOnPage(listing.folder, kind), path)),
        // A search opens every folder, so what it found shows.
        open: words !== '' || !this.#closedFolders.value.has(path),
        folders: inside
          .map(build)
          .filter(
            (folder) =>
              folder.count > 0 || (!onlyRulesetTypeShown && shownFolder(folder.path).toLowerCase().includes(words)),
          ),
        profiles: inChosenOrder(
          under.filter((listing) => folderOnPage(listing.folder, kind) === path),
          this.#orderOf(path, this.backgroundChanges.shownPlaces.value),
          nameInFolder,
        ),
      };
    };
    return build(libraryFolder(kind));
  }

  readonly savesToGitHub = computed<SavesToGitHub | undefined>(() => {
    const source = this.source.value;
    const conflicts = this.conflicts.value;
    const changes = this.#changedSinceSync.value.filter(({ file }) => !conflicts.includes(file));
    return source.kind !== 'repository' || (changes.length === 0 && conflicts.length === 0)
      ? undefined
      : {
          repository: source.repository,
          changes,
          problem: changes.length === 0 || this.syncUnderWay.value ? undefined : this.#whyNotSynced(),
          conflicts,
        };
  });

  readonly syncUnderWay = computed(() => this.#syncQueued.value || this.sync.value.status === 'syncing');

  #whyNotSynced(): string {
    return this.sync.value.status === 'failed' ? this.sync.value.message : 'The changes wait for the next sync.';
  }

  /** Changes made here are on their way to GitHub, and what failed before is not known to fail again. */
  readonly savingToGitHub = computed(
    () => this.syncUnderWay.value && (this.savesToGitHub.value?.changes.length ?? 0) > 0,
  );

  /** Those of a library, or the profiles with no kind, that its page has, whatever a search or filter shows. */
  listingsOnPage(kind: DefinitionKind | undefined): readonly ProfileListing[] {
    return this.backgroundChanges.shownPlaces.value.listings.filter((listing) => listing.kind === kind);
  }

  /** What is directly in the folder, whatever a search shows: by name, and in the order chosen for it, if any. */
  orderIn(folder: string): {
    readonly byName: readonly ProfileListing[];
    readonly chosen: readonly ProfileListing[] | undefined;
  } {
    const kind = libraryOf(folder);
    const places = this.backgroundChanges.shownPlaces.value;
    const byName = places.listings.filter(
      (listing) => listing.kind === kind && folderOnPage(listing.folder, kind) === folder,
    );
    const order = this.#orderOf(folder, places);
    return { byName, chosen: order.length > 0 ? inChosenOrder(byName, order, nameInFolder) : undefined };
  }

  /** The folders directly in `parent`, or `libraryFolder` for those in no other: by name, and in the order chosen for them, if any. */
  folderOrderIn(parent: string): {
    readonly byName: readonly string[];
    readonly chosen: readonly string[] | undefined;
  } {
    const places = this.backgroundChanges.shownPlaces.value;
    const folders = this.#foldersDirectlyIn(parent, places);
    const isChosen = places.savedFolders.some(({ path, position }) => position !== undefined && folders.includes(path));
    return { byName: folders.toSorted(byFolderPath), chosen: isChosen ? folders : undefined };
  }

  #foldersDirectlyIn(parent: string, places: Places): readonly string[] {
    return this.#foldersIn(libraryOf(parent), places).filter((folder) => parentFolder(folder) === parent);
  }

  /** Without the names whose files are gone. A file too broken for its page to list keeps its place. */
  #orderKept(folder: string, places: Places): readonly string[] {
    const files = new Set(places.listings.filter((listing) => listing.folder === folder).map(nameInFolder));
    return this.#orderOf(folder, places).filter((name) => files.has(name));
  }

  #orderOf(folder: string, { savedFolders }: Places): readonly string[] {
    return savedFolders.find(({ path }) => path === folder)?.order ?? [];
  }

  get foldersSupported(): boolean {
    return this.#folders?.supported ?? false;
  }

  refresh(): Promise<void> {
    return this.#syncs.run(() =>
      this.#whileWorkShows(async () => {
        await this.#folderTurns.run(() => renameHiddenOwnSettings(this.folder.value));
        const synced =
          this.source.value.kind === 'repository' && (await succeeds(stat(join(this.folder.value, syncRecord))));
        if (synced && !this.hasList.value) {
          this.sync.value = { status: 'syncing' };
          // What an earlier visit left shows while GitHub is read.
          await this.#folderTurns.run(() => this.#list());
        }
        await this.#syncBesideChanges();
        await this.#folderTurns.run(() => this.#list());
      }),
    );
  }

  /** A folder on this computer answers at once, so its sync holds the turn to the end. */
  #syncBesideChanges(): Promise<void> {
    return this.source.value.kind === 'repository'
      ? this.#sync({ inTurn: (work) => this.#folderTurns.run(work) })
      : this.#folderTurns.run(() => this.#sync({}));
  }

  /** Ends with the syncs that are under way or queued. */
  #syncsSoFar(): Promise<void> {
    return this.#syncs.run(() => Promise.resolve());
  }

  /** The sync that takes the changes made so far to GitHub, for no one to wait on. One that is still to start takes them all. */
  #syncBehind(): void {
    if (this.#syncQueued.value) {
      return;
    }
    this.#syncQueued.value = true;
    this.#syncs
      .run(async () => {
        this.#syncQueued.value = false;
        await this.#syncBesideChanges();
        const sync = this.sync.value;
        // Reading an open profile again drops its Undo and its selected entries, so only what brought something in does.
        if (!broughtNothingIn(sync) || !this.listed.value) {
          await this.#folderTurns.run(() => this.#list());
        }
      })
      // The sync and the list each say why they failed.
      .catch(() => undefined);
  }

  /** For files a change here needs, which a delete made on GitHub meanwhile would otherwise take. */
  async #keepOnNextSync(files: readonly string[]): Promise<void> {
    if (this.source.value.kind === 'repository') {
      const paths = files.map((file) => relative(this.folder.value, file));
      // A record that can't be read fails the sync, which says why.
      await keepOnNextSync(this.folder.value, paths).catch(() => undefined);
    }
  }

  /**
   * Makes a change in the folder without waiting for GitHub, and answers why
   * it couldn't. A name GitHub has meanwhile taken shows as a conflict after
   * the sync that follows. A folder on this computer is read first instead,
   * since it answers at once, and so is a repository this browser has no
   * profiles of yet, whose every name could be taken.
   */
  async #changeAndSyncBehind(
    changed: ReadonlySet<string>,
    change: () => Promise<string | undefined>,
  ): Promise<string | undefined> {
    if (this.source.value.kind === 'folder' || !this.hasList.value) {
      return this.#work(async () => {
        await this.#syncAndList();
        const problem = await change();
        await this.#syncAndList();
        return problem;
      });
    }
    return this.#folderTurns.run(async () => {
      const notShown = this.#takenIn.slice(this.#takenInShown);
      // A sync lists what it brought in only once it has ended.
      if (notShown.length > 0 || this.sync.value.status === 'syncing') {
        await this.#list({ changed: new Set(notShown) });
      }
      const refused = await change();
      if (refused === undefined && this.source.value.kind !== 'browser') {
        // Queued before the list says what GitHub lacks, so it reads as saving from the start.
        this.#syncBehind();
      }
      await this.#list({ changed });
      return refused;
    });
  }

  /**
   * `addLocal` first copies the profiles kept now beside the picked folder's
   * own, skipping names it already has. It answers why it couldn't, having
   * left where profiles are kept as it was; picking no folder is no failure.
   * It must be called from a press of a button, since the browser's picker
   * needs one.
   */
  async useFolder(addLocal: boolean): Promise<string | undefined> {
    if (this.unsaved.value.size > 0) {
      this.connectError.value = unsavedFirst;
      return unsavedFirst;
    }
    let folder: LocalFolder | undefined;
    try {
      // Asked before the turn in the queue, while the press still counts with the browser.
      folder = await this.#folders?.pick();
    } catch (error) {
      this.connectError.value = messageOf(error);
      return this.connectError.value;
    }
    if (folder === undefined) {
      return undefined;
    }
    const picked = folder;
    return this.#work(async () => {
      const unsaved = this.unsaved.value.size > 0;
      if (!unsaved && this.savesToGitHub.value !== undefined) {
        // As when moving anywhere else, the repository gets what it lacks first, when it can.
        await this.#syncAndList();
      }
      this.connectError.value = unsaved ? unsavedFirst : await this.#useFolder(picked, addLocal);
      return this.connectError.value;
    });
  }

  async #useFolder(folder: LocalFolder, addLocal: boolean): Promise<string | undefined> {
    const from = this.folder.value;
    const previous = this.source.value;
    try {
      // Made ready apart, so a folder that can't be synced leaves the profiles kept now as they are.
      await rm(nextComputerFolder, { recursive: true, force: true });
      await mkdir(nextComputerFolder, { recursive: true });
      const theirs = await folder.files();
      const taken = new Set([...theirs.keys()].map((path) => path.toLowerCase()));
      // What a folder used until now never received goes to the one picked, where a
      // profile that differs from the folder's is a conflict to settle, not a loss.
      const carried = from === computerFolder ? await unsyncedFiles(from) : new Map<string, string>();
      for (const [file, text] of carried) {
        await writeFileMakingFolder(join(nextComputerFolder, file), text);
      }
      if (addLocal) {
        for (const file of await profilePaths(from)) {
          // A name the folder has in any case is skipped, since some computers take the two for one file.
          if (!taken.has(file.toLowerCase()) && !carried.has(file)) {
            await writeFileMakingFolder(join(nextComputerFolder, file), await readFile(join(from, file)));
          }
        }
      }
      const result = await syncLocalFolder(nextComputerFolder, folder);
      const [failure] = result.failures;
      if (failure !== undefined) {
        throw new Error(failure);
      }
      await replaceWorkingCopy(nextComputerFolder, computerFolder);
      await this.#folders?.remember(folder);
      this.#localFolder = folder;
      this.needsFolderAccess.value = false;
      this.#use({ kind: 'folder', name: folder.name });
      this.sync.value = { status: 'synced', pulled: result.pulled.length, pushed: result.pushed.length };
      this.conflicts.value = result.conflicts;
      await this.#list();
      await this.#moveMark(previous);
      return undefined;
    } catch (error) {
      await rm(nextComputerFolder, { recursive: true, force: true });
      return messageOf(error);
    }
  }

  /** Must be called from a press of a button. */
  async allowFolder(): Promise<void> {
    let allowed = false;
    try {
      allowed = (await this.#folders?.allow()) ?? false;
    } catch {
      // A browser that won't ask leaves the folder as it was: not allowed.
    }
    if (allowed) {
      await this.refresh();
    } else if (this.source.value.kind === 'folder') {
      this.sync.value = {
        status: 'failed',
        message:
          "The browser didn't allow it. If it no longer asks, allow the folder in the site's settings, or choose it again in Settings",
      };
    }
  }

  /**
   * Why profiles can't move elsewhere yet: unsaved changes, or a folder on
   * this computer that lacks changes made here. A repository that can't take
   * them holds nothing back, since it may never again: its copy here keeps
   * them, and `#moveMark` says so.
   */
  async #heldBack(): Promise<string | undefined> {
    if (this.unsaved.value.size > 0) {
      return unsavedFirst;
    }
    if (
      this.source.value.kind === 'browser' ||
      (this.source.value.kind === 'repository' && this.savesToGitHub.value === undefined)
    ) {
      return undefined;
    }
    // A last sync gives the place they are kept now what it lacks, when it can. It shows here should they stay.
    await this.#syncAndList();
    if (this.source.value.kind === 'repository') {
      return undefined;
    }
    return (await unsyncedFiles(this.folder.value)).size > 0 ? unsyncedFirst : undefined;
  }

  /** Why profiles can't move elsewhere now, for a caller that first does something that can't be undone. */
  whyHeldBack(): Promise<string | undefined> {
    return this.#work(() => this.#heldBack());
  }

  /** `local` keeps this browser's versions, `remote` takes GitHub's or the folder's, of the conflicts shown now. */
  keep(prefer: 'local' | 'remote'): Promise<void> {
    const only = this.conflicts.value;
    return this.#work(async () => {
      await this.#sync({ prefer, only });
      await this.#list();
    });
  }

  /**
   * `addLocal` copies the profiles kept now into the repository, skipping
   * names it already has in any case. It answers why it couldn't, having
   * left where profiles are kept as it was. `onlyIntoEmptyUnchosenBrowser`
   * does nothing, and answers no failure, once its turn comes in a browser
   * that has chosen, such as in Settings, or that holds profiles.
   */
  connect(
    repository: string,
    path: string,
    addLocal: boolean,
    options: { readonly onlyIntoEmptyUnchosenBrowser?: boolean } = {},
  ): Promise<string | undefined> {
    return this.#work(async () => {
      if (options.onlyIntoEmptyUnchosenBrowser === true && (this.chosen.value || this.listings.value.length > 0)) {
        return undefined;
      }
      this.connectError.value = (await this.#heldBack()) ?? (await this.#connect(repository, path, addLocal));
      return this.connectError.value;
    });
  }

  async #connect(repository: string, path: string, addLocal: boolean): Promise<string | undefined> {
    let source: Extract<ProfilesSource, { kind: 'repository' }>;
    try {
      const repo = parseRepo(repository.trim());
      source = {
        kind: 'repository',
        repository: `${repo.owner}/${repo.name}`,
        path: normalFolder(path),
      };
    } catch {
      return 'Name the repository as owner/name, such as you/repotted-config.';
    }
    const target = folderOf(source);
    const from = this.folder.value;
    const previous = this.source.value;
    const hadCopy = await succeeds(stat(target));
    const copied: string[] = [];
    try {
      await renameHiddenOwnSettings(target);
      const first = await this.#syncWithRepository(target, source);
      if (addLocal && from !== target) {
        const taken = new Set((await profilePaths(target)).map((file) => file.toLowerCase()));
        for (const file of await profilePaths(from)) {
          if (!taken.has(file.toLowerCase())) {
            await writeFileMakingFolder(join(target, file), await readFile(join(from, file)));
            copied.push(file);
          }
        }
      }
      const second = copied.length === 0 ? undefined : await this.#syncWithRepository(target, source);
      this.#use(source);
      const last = second ?? first;
      this.sync.value = syncEnded(
        first.pulled.length + (second?.pulled.length ?? 0),
        first.pushed.length + (second?.pushed.length ?? 0),
        last.refused,
      );
      this.conflicts.value = last.conflicts;
      await this.#list();
      await this.#moveMark(previous);
      return undefined;
    } catch (error) {
      // A copy this try made goes whole; one from before keeps all but what this try copied in.
      if (hadCopy) {
        for (const file of copied) {
          await rm(join(target, file), { force: true });
        }
      } else {
        await rm(target, { recursive: true, force: true });
      }
      return failureMessage(error, this.#onSignedOut);
    }
  }

  /** A repository keeps every profile it has. Unsaved changes hold it back, with why in `connectError`. */
  keepInBrowser(): Promise<void> {
    return this.#work(async () => {
      if (this.source.value.kind === 'browser') {
        this.#preferences.write(sourceKey, this.source.value);
        this.chosen.value = true;
        this.connectError.value = undefined;
        return;
      }
      const heldBack = await this.#heldBack();
      if (heldBack !== undefined) {
        this.connectError.value = heldBack;
        return;
      }
      const previous = this.source.value;
      this.#use({ kind: 'browser' });
      await renameHiddenOwnSettings(this.folder.value);
      this.connectError.value = undefined;
      this.sync.value = { status: 'none' };
      this.conflicts.value = [];
      await this.#list();
      await this.#moveMark(previous);
    });
  }

  /** Takes the mark off the repository profiles left, if they left one, and puts it on the one they're in now. */
  async #moveMark(previous: ProfilesSource): Promise<void> {
    const current = this.source.value;
    const problems: string[] = [];
    if (previous.kind === 'repository' && folderOf(previous) !== this.folder.value) {
      const leftBehind = await profilesChangedSinceSync(folderOf(previous)).catch(() => []);
      if (leftBehind.length > 0) {
        problems.push(
          `${previous.repository} never received ${leftBehind.length === 1 ? '1 change' : `${leftBehind.length} changes`} made here: ${leftBehind.map(({ file }) => shownFileName(file)).join(', ')}. This browser keeps ${leftBehind.length === 1 ? 'it' : 'them'} and tries again when you use that repository again.`,
        );
      }
    }
    const sameRepository =
      previous.kind === 'repository' &&
      current.kind === 'repository' &&
      previous.repository.toLowerCase() === current.repository.toLowerCase();
    let signedOut = false;
    if (previous.kind === 'repository' && !sameRepository) {
      try {
        await unmarkConfigRepository(this.#github, previous.repository);
      } catch (error) {
        signedOut = isSignedOut(error);
        problems.push(
          `Couldn't take the repotted-config topic off ${previous.repository}, so a new browser may still offer it: ${failureMessage(error, this.#onSignedOut)}`,
        );
      }
    }
    if (current.kind === 'repository' && !signedOut) {
      try {
        if (await markConfigRepository(this.#github, current.repository, current.path)) {
          await this.#syncPastMarker();
        }
      } catch (error) {
        problems.push(
          `Couldn't mark ${current.repository} with the repotted-config topic, so a new browser won't find it by itself: ${failureMessage(error, this.#onSignedOut)}`,
        );
      }
    }
    this.markProblem.value = problems.length === 0 ? undefined : problems.join(' ');
  }

  /**
   * The folders a library's page shows, or the page of the profiles with no
   * kind, from the profiles folder; the library itself is not one.
   */
  foldersIn(kind: DefinitionKind | undefined): readonly string[] {
    return this.#foldersIn(kind, this.backgroundChanges.shownPlaces.value);
  }

  #foldersIn(kind: DefinitionKind | undefined, { listings, savedFolders }: Places): readonly string[] {
    return foldersOfLibrary(listings, savedFolders, kind);
  }

  nameProblem(name: string, folder: string, holder?: AskedCreate): string | undefined {
    const trimmed = name.trim();
    const problem = profileNameProblem(name);
    if (problem !== undefined) {
      return problem;
    }
    const isTakenBy = (listing: ProfileListing): boolean =>
      listing.folder === folder && listing.name.toLowerCase() === trimmed.toLowerCase();
    const taken = this.backgroundChanges.shownPlaces.value.listings.find(isTakenBy);
    if (taken !== undefined) {
      return `${basename(taken.file)} is already in ${placeInWords(folder)}.`;
    }
    const leaving = this.listings.value.find(isTakenBy);
    if (leaving !== undefined) {
      return stillChanging(leaving.name);
    }
    const heldBy = this.#namesHeld.value.get(this.#fileOf(trimmed, folder).toLowerCase());
    return heldBy !== undefined && heldBy !== holder ? `Another capture is making ${trimmed}.yaml.` : undefined;
  }

  #createRefused({ name, folder, definitionKind, targetName, variable, start }: NewProfile): string | undefined {
    const target = (targetName ?? '').trim();
    if (definitionKind !== undefined && start.kind !== 'duplicate' && target === '') {
      return `Give the ${nounsOf(definitionKind).noun} a ${definitionKind === 'variable' ? 'name' : 'target name'}.`;
    }
    const variableProblem =
      definitionKind === 'variable' && start.kind === 'empty' ? newVariableProblem(target, variable) : undefined;
    return variableProblem ?? this.nameProblem(name, folder) ?? this.#folderStillChanging({ into: [folder] });
  }

  /** Reads the repository and makes the profile behind the page. Answers what already refuses it. */
  capture(repository: string, profile: Omit<NewProfile, 'start'>, onMade: OnMade): string | undefined {
    const asked: NewProfile = { ...profile, start: { kind: 'repository', repository } };
    const refused = this.#createRefused(asked);
    if (refused !== undefined) {
      return refused;
    }
    // Its type isn't known until GitHub is read, and a list that changed by itself later would surprise.
    if (profile.definitionKind === 'ruleset') {
      this.rulesetTypeShown.value = undefined;
    }
    const stopped = new AbortController();
    this.captures
      .start(
        { repository, profile, isMade: false },
        {
          make: (begins) => {
            begins();
            return this.create(asked, stopped.signal, {
              opens: false,
              onWritten: () => {
                begins({ isMade: true });
              },
              onValueLikeSecret: (valueLikeSecret) => {
                begins({ valueLikeSecret });
              },
            });
          },
          onMade,
          onStop: () => {
            stopped.abort();
          },
        },
      )
      // The capture itself says why it failed.
      .catch(() => undefined);
    return undefined;
  }

  /** A capture that failed, for the new-profile form to take over with what was entered. */
  readonly captureToChange = signal<BackgroundWorkItem<Capture> | undefined>(undefined);

  changeCapture({ id }: BackgroundWorkItem<Capture>): void {
    const capture = this.captures.list.value.find((item) => item.id === id);
    if (capture?.progress.status === 'failed') {
      this.captures.dismiss(id);
      this.captureToChange.value = capture;
    }
  }

  /**
   * Never replaces a file that is there. A capture reads GitHub first,
   * outside the queue, and holds its name until it is made; a `signal`
   * aborted before it is written leaves nothing behind. It answers why it
   * couldn't.
   */
  async create(
    profile: NewProfile,
    signal?: AbortSignal,
    {
      opens = true,
      onWritten,
      onValueLikeSecret,
    }: {
      readonly opens?: boolean;
      readonly onWritten?: () => void;
      readonly onValueLikeSecret?: (value: string) => void;
    } = {},
  ): Promise<string | undefined> {
    const problem = this.#createRefused(profile);
    if (problem !== undefined) {
      return problem;
    }
    const file = this.#fileOf(profile.name.trim(), profile.folder);
    const asked: AskedCreate = { profile, signal, onWritten, onValueLikeSecret };
    const heldName = file.toLowerCase();
    const release = (): void => {
      if (this.#namesHeld.value.get(heldName) === asked) {
        this.#namesHeld.value = new Map([...this.#namesHeld.value].filter(([held]) => held !== heldName));
      }
    };
    if (profile.start.kind === 'repository') {
      this.#namesHeld.value = new Map(this.#namesHeld.value).set(heldName, asked);
      signal?.addEventListener('abort', release, { once: true });
    }
    try {
      const failure = await this.#create(file, asked);
      if (failure === undefined && opens && signal?.aborted !== true) {
        this.#showTypeOfRuleset(file);
        await this.select(this.listings.value.find((listing) => listing.file === file));
      }
      return failure;
    } finally {
      release();
    }
  }

  async #create(file: string, asked: AskedCreate): Promise<string | undefined> {
    const { profile, signal, onWritten, onValueLikeSecret } = asked;
    const definition = definitionTypes.find((item) => item.kind === profile.definitionKind);
    const targetName = profile.targetName?.trim();
    const folder = this.folder.value;
    let text: string;
    let uncaptured = uncapturedSettings([], undefined);
    if (profile.start.kind === 'repository') {
      try {
        const repository = parseRepo(profile.start.repository);
        const captured =
          profile.definitionKind === undefined
            ? await captureProfile(this.#github, repository)
            : await captureDefinition(this.#github, repository, profile.definitionKind, targetName);
        const { variable } = profile;
        const [secret] = variablesLikeSecretsAmong(
          variablesSetIn(captured.profile),
          (value) => variable?.saidNotToBeSecret === true && variable.value === value,
        ).filter(({ saidNotToBeSecret }) => !saidNotToBeSecret);
        if (secret !== undefined) {
          onValueLikeSecret?.(secret.value);
          return `${secret.name} was not saved. ${secret.problem} Choose Change if it isn't one.`;
        }
        text = stringifyProfile(captured.profile);
        uncaptured = uncapturedSettings(captured.warnings, captured.profile.owner_type);
        if (uncaptured.needsAppPermission) {
          uncaptured = {
            ...uncaptured,
            installationSettingsUrl: await this.#installationSettingsUrl(repository.owner),
          };
        }
      } catch (error) {
        return failureMessage(error, this.#onSignedOut);
      }
      if (signal?.aborted === true) {
        return undefined;
      }
    } else if (profile.start.kind === 'duplicate') {
      try {
        const source = profile.start.source.file;
        const original = await readFile(source, 'utf8');
        text = withRewrittenReferences(original, (reference) =>
          relative(dirname(file), resolve(dirname(source), reference)),
        );
      } catch (error) {
        return messageOf(error);
      }
    } else if (profile.variable !== undefined && definition?.kind === 'variable') {
      const variable = { name: asVariableName(targetName ?? ''), value: profile.variable.value };
      text = stringifyProfile({ kind: definition.kind, variables: [variable] });
    } else {
      const owner = profile.ownerType === undefined ? '' : `owner_type: ${profile.ownerType}\n`;
      text =
        definition === undefined
          ? owner
          : `kind: ${definition.kind}\n${owner}${stringifyProfile({ [definition.section]: [{ name: targetName }] })}`;
    }
    return this.#changeAndSyncBehind(new Set([file]), async () => {
      // A capture that was stopped makes nothing. A profile asked for outright is made even so.
      if (profile.start.kind === 'repository' && signal?.aborted === true) {
        return undefined;
      }
      // Where profiles are kept may have changed while this waited or GitHub was read.
      if (this.folder.value !== folder) {
        return 'Where profiles are kept changed, so the profile was not made.';
      }
      // The list is as the turns before this one left it, such as a sync that pulled a profile of that name.
      const taken = this.nameProblem(profile.name, profile.folder, asked);
      if (taken !== undefined) {
        return taken;
      }
      const unusableFolder = folderProblem(profile.folder);
      if (unusableFolder !== undefined) {
        return unusableFolder;
      }
      if (
        profile.start.kind === 'repository' &&
        shownFolder(profile.folder) !== '' &&
        !this.#foldersIn(profile.definitionKind, this.#places.value).includes(profile.folder)
      ) {
        return `The folder ${shownFolder(profile.folder)} is no longer there. Choose another.`;
      }
      try {
        const parsed = await parseProfile(text, dirname(file));
        if (profile.definitionKind !== undefined && parsed.kind !== profile.definitionKind) {
          throw new Error('That file changed since it was listed. Choose another to duplicate.');
        }
        await writeFileMakingFolder(file, text, { flag: 'wx' });
      } catch (error) {
        const exists = error instanceof Error && 'code' in error && error.code === 'EEXIST';
        return exists ? `${basename(file)} is already there.` : messageOf(error);
      }
      onWritten?.();
      await this.#keepOnNextSync([file, ...(await referencedFiles(file))]);
      const notices = new Map(this.settingsCaptureCouldNotRead.value);
      notices.delete(file);
      this.settingsCaptureCouldNotRead.value = uncaptured.count > 0 ? notices.set(file, uncaptured) : notices;
      return undefined;
    });
  }

  /** The profiles that stop loading without these definitions, counting the unsaved references of open editors. */
  dependents(...listings: readonly ProfileListing[]): readonly ProfileListing[] {
    return this.#dependentsIn(this.backgroundChanges.shownPlaces.value, listings);
  }

  #dependentsIn(places: Places, listings: readonly ProfileListing[]): readonly ProfileListing[] {
    const gone = new Set(listings.map((listing) => listing.file));
    const found = new Set(this.#editorsNaming(gone).map((editor) => editor.file));
    for (const other of places.listings) {
      if ((other.references ?? []).some((source) => gone.has(source))) {
        found.add(other.file);
      }
    }
    return places.listings.filter((other) => !gone.has(other.file) && found.has(other.file));
  }

  #editorsNaming(files: ReadonlySet<string>): readonly ProfileEditor[] {
    return this.#editors.value.filter((editor) =>
      editor.ownReferencePaths.value.some((reference) => files.has(resolve(dirname(editor.file), reference))),
    );
  }

  repositoriesUsing(definition: ProfileListing): readonly string[] {
    const uses = new Set([definition]);
    for (const listing of uses) {
      for (const dependent of this.dependents(listing)) {
        uses.add(dependent);
      }
    }
    const files = [...uses].map((listing) => listing.file);
    return this.#profileUse.value?.repositoriesUsing(files) ?? [];
  }

  assigneesOf(listings: readonly ProfileListing[]): readonly ProfileAssignee[] {
    return this.#profileUse.value?.assigneesOf(listings.map((listing) => listing.file)) ?? [];
  }

  /**
   * Deleted in one turn, so they leave in one commit. `unassignFrom` is what
   * the user agreed to take them off; anything else that uses them refuses
   * the delete. With `onMade`, a config repository gets it behind the page,
   * and only what already refuses it here is answered.
   */
  remove(
    listings: readonly ProfileListing[],
    unassignFrom: readonly ProfileAssignee[] = [],
    onMade?: OnMade,
  ): Promise<string | undefined> {
    const files = listings.map((listing) => listing.file);
    const changeNotShown = this.#watchForChangesNotShown(files);
    const make = (): Promise<string | undefined> => this.#remove(listings, unassignFrom, changeNotShown);
    if (onMade === undefined || this.source.value.kind !== 'repository') {
      const hasDefinition = listings.some((listing) => listing.kind !== undefined);
      return this.#makeWhileAsked(hasDefinition || this.source.value.kind === 'folder', make, onMade);
    }
    const refused =
      this.#stillChanging(files) ?? this.#removeRefused(listings, this.backgroundChanges.shownPlaces.value);
    if (refused !== undefined) {
      return Promise.resolve(refused);
    }
    this.#deselect(new Set(files));
    const haveGoneElsewhere = this.#watchForRelocation(files);
    this.#makeBehind(
      {
        name: commitSubject(listings.map((listing) => this.#deletionOf(listing))),
        filesAre: 'Deleting',
        effectOn: (places) => ({ files: new Set(files), after: placesWithout(places, new Set(files)) }),
      },
      async (startsWriting) => {
        if (haveGoneElsewhere()) {
          throw new ChangedSinceAsked(
            'What was to be deleted has been moved or deleted since, so nothing was changed.',
          );
        }
        startsWriting();
        return make();
      },
      onMade,
    );
    return Promise.resolve(undefined);
  }

  #deletionOf(listing: ProfileListing): ConfigChange {
    return listing.kind === 'repository'
      ? { action: 'Delete', noun: 'own settings', nouns: 'own settings', name: listing.repository ?? listing.name }
      : { ...nounsOf(listing.kind), action: 'Delete', name: this.shownPathOf(listing) };
  }

  /** Answers later whether any of the files has left its path since, so one there then isn't the one asked about. */
  #watchForRelocation(files: readonly string[]): () => boolean {
    const paths = files.map((file) => this.#pathOfFile(file));
    const seen = this.relocations.value.length;
    return () => {
      const since = this.relocations.value.slice(seen);
      return paths.some((path) => pathAfter(path, since) !== path);
    };
  }

  /** Names later those of the files that a sync has changed since the list now on the page was read. */
  #watchForChangesNotShown(files: readonly string[]): () => string | undefined {
    const shown = this.#takenInShown;
    return () => {
      const takenIn = new Set(this.#takenIn.slice(shown));
      const changed = files.filter(
        (file) => takenIn.has(file) && this.listings.value.some((listing) => listing.file === file),
      );
      return changed.length === 0 ? undefined : changed.map((file) => this.#pathOfFile(file)).join(', ');
    };
  }

  /** Holds what asked for it until it is made, as for profiles that aren't kept on GitHub. */
  async #makeWhileAsked(
    syncsFirst: boolean,
    make: () => Promise<string | undefined>,
    onMade: OnMade | undefined,
  ): Promise<string | undefined> {
    const problem = await this.#work(async () => {
      if (syncsFirst) {
        await this.#syncAndList();
      }
      const refused = await make().catch((error: unknown) => failureMessage(error, this.#onSignedOut));
      if (refused === undefined) {
        await this.#syncAndList();
      }
      return refused;
    });
    if (problem === undefined) {
      onMade?.();
    }
    return problem;
  }

  /** GitHub is read before the change takes its turn in the folder, so a save made meanwhile waits for the commit alone. */
  #makeBehind(
    change: ChangeOfPlaces,
    make: (startsWriting: () => void) => Promise<string | undefined>,
    onMade: OnMade,
  ): void {
    const askedIn = this.folder.value;
    const shownWhereAsked: ChangeOfPlaces = {
      ...change,
      effectOn: (places) =>
        this.folder.value === askedIn ? change.effectOn(places) : { files: new Set(), after: places },
    };
    this.backgroundChanges
      .start(shownWhereAsked, {
        make: (startsWriting) =>
          this.#syncs.run(async () => {
            if (this.folder.value !== askedIn) {
              return 'Your profiles are kept somewhere else now, so nothing was changed.';
            }
            await this.#syncBesideChanges();
            return this.#folderTurns.run(async () => {
              const sync = this.sync.value;
              // Reading the open profiles again drops their Undo, so only what brought something in does.
              if (!broughtNothingIn(sync) || !this.listed.value) {
                await this.#list();
              }
              try {
                return await make(() => {
                  startsWriting({ placesBefore: this.#places.value });
                });
              } finally {
                if (this.#changedSinceSync.value.length > 0) {
                  this.#syncBehind();
                }
              }
            });
          }),
        onMade,
      })
      // The change itself says why it failed.
      .catch(() => undefined);
  }

  #stillChanging(files: readonly string[]): string | undefined {
    const file = files.find((item) => this.backgroundChanges.changeTo(item) !== undefined);
    return file === undefined
      ? undefined
      : stillChanging(this.listings.value.find((listing) => listing.file === file)?.name ?? basename(file));
  }

  /**
   * `into` is where files or a new folder go, and `changed` a folder there to
   * change, if any. A folder on its way holds back nothing that `takesATurn`
   * after it, since it is there by then. Reorders don't hold each other back:
   * the last one asked for wins.
   */
  #folderStillChanging({
    changed,
    into,
    takesATurn = false,
    onlyReorders = false,
  }: {
    readonly changed?: string | undefined;
    readonly into: readonly string[];
    readonly takesATurn?: boolean;
    readonly onlyReorders?: boolean;
  }): string | undefined {
    const changes = this.backgroundChanges.underWay.value.flatMap(({ folder }) => folder ?? []);
    const made = withFoldersOver(
      changes.filter(({ is }) => is === 'Creating').map(({ path }) => path),
      '',
    );
    const there = everyFolderIn(this.#places.value);
    const shown = everyFolderIn(this.backgroundChanges.shownPlaces.value);
    const isNotThereYet = (path: string): boolean =>
      shown.has(path) && !there.has(path) && !(takesATurn && made.has(path));
    const leaving = changes.filter(({ is }) => is === 'Renaming' || is === 'Deleting').map(({ path }) => path);
    const changing =
      leaving.find((path) => into.some((place) => isInFolder(place, path))) ??
      into.flatMap((place) => [...withFoldersOver([place], libraryFolder(libraryOf(place)))]).find(isNotThereYet) ??
      changes
        .filter(({ is }) => !(is === 'Creating' && takesATurn) && !(is === 'Reordering' && onlyReorders))
        .flatMap(({ path, renamedTo }) => (renamedTo === undefined ? [path] : [path, renamedTo]))
        .find((path) => changed !== undefined && (isInFolder(changed, path) || isInFolder(path, changed)));
    return changing === undefined
      ? undefined
      : `The folder ${shownFolder(changing)} is still being changed. Try again once that's done.`;
  }

  #removeRefused(listings: readonly ProfileListing[], places: Places): string | undefined {
    const definitions = listings.some((listing) => listing.kind !== undefined) ? listings : [];
    for (const listing of definitions) {
      const current = places.listings.find((item) => item.file === listing.file);
      if (current !== undefined && current.kind !== listing.kind) {
        return 'This definition changed. Refresh before deleting it.';
      }
      if (this.unsaved.value.has(listing.file)) {
        return unsavedFirst;
      }
    }
    const ownSettingsNotSavedYet = this.#editorsNaming(new Set(listings.map((listing) => listing.file)))
      .filter((editor) => !places.listings.some((listing) => listing.file === editor.file))
      .flatMap(({ ownSettingsOf }) => (ownSettingsOf === undefined ? [] : [`${ownSettingsOf}'s own settings`]));
    const dependent = [
      ...this.#dependentsIn(places, listings).map((listing) => listing.name),
      ...ownSettingsNotSavedYet,
    ];
    return dependent.length === 0 ? undefined : `Remove the references in ${dependent.join(', ')} first.`;
  }

  /** Throws `ChangedSinceAsked` for what trying again can't get past. */
  async #remove(
    listings: readonly ProfileListing[],
    unassignFrom: readonly ProfileAssignee[],
    changeNotShown: () => string | undefined,
  ): Promise<string | undefined> {
    // Profiles may be kept in another place since the user asked. One a sync already took off the list
    // is still taken off what it is assigned to.
    const files = listings
      .map((listing) => listing.file)
      .filter((file) => !relative(this.folder.value, file).startsWith('..'));
    if (files.length === 0) {
      return undefined;
    }
    const refuseChangeNotShown = (): void => {
      const changed = changeNotShown();
      if (changed !== undefined) {
        const place = this.source.value.kind === 'folder' ? 'in the folder' : 'on GitHub';
        throw new ChangedSinceAsked(
          `${changed} changed ${place}, so nothing was deleted. Look at what changed, then delete again.`,
        );
      }
    };
    refuseChangeNotShown();
    const refused = this.#removeRefused(listings, this.#places.value);
    if (refused !== undefined) {
      return refused;
    }
    try {
      await this.#unassignAndDelete(files, unassignFrom);
    } catch (error) {
      const failure = failureMessage(error, this.#onSignedOut);
      if (!isSignedOut(error)) {
        // What changed elsewhere and refused the delete shows before the user is asked again.
        await this.#syncAndList();
        refuseChangeNotShown();
      }
      if (error instanceof ChangedSinceAsked) {
        throw error;
      }
      return failure;
    }
    const going = new Set(files);
    // Their unsaved changes go with them.
    this.#editors.value = this.#editors.value.filter((editor) => !going.has(editor.file));
    this.settingsCaptureCouldNotRead.value = new Map(
      [...this.settingsCaptureCouldNotRead.value].filter(([file]) => !going.has(file)),
    );
    this.#deselect(going);
    await this.#list({
      changed: going,
      relocation: new Map(files.map((file) => [this.#pathOfFile(file), undefined])),
    });
    return undefined;
  }

  /**
   * In a config repository, one commit does both before the files go here.
   * Elsewhere the assignments go first. So no failure leaves an assignment
   * to a profile that is gone.
   */
  async #unassignAndDelete(files: readonly string[], confirmed: readonly ProfileAssignee[]): Promise<void> {
    const source = this.source.value;
    const listings = this.listings.value;
    const emptied = foldersEmptied(
      listings,
      listings.filter((listing) => !files.includes(listing.file)),
    );
    if (source.kind === 'repository') {
      const folder = this.folder.value;
      const deleted = new Map(files.map((file) => [relative(folder, file), null]));
      // One that GitHub no longer has is off the list, and only its assignments go.
      const changes = listings
        .filter((listing) => files.includes(listing.file))
        .map((listing) => this.#deletionOf(listing));
      const commit = (assignments?: CompanionFile): Promise<void> =>
        commitProfileChanges(this.#github, folder, { files: deleted, changes, companion: assignments });
      await (this.#profileUse.value?.unassignInCommit(files, confirmed, emptied, source, commit) ?? commit());
      return;
    }
    await this.#profileUse.value?.unassign(files, confirmed, emptied);
    for (const file of files) {
      await rm(file, { force: true });
    }
  }

  /**
   * Into `folder`, from the profiles folder, or `libraryFolder` for none.
   * Answers why they couldn't move. With `onMade`, a config repository gets
   * this, and each change of a folder below, behind the page.
   */
  move(listings: readonly ProfileListing[], folder: string, onMade?: OnMade): Promise<string | undefined> {
    const named = folder.trim();
    return this.#moveProfiles(
      {
        listings,
        problem: (places) => this.#folderProblem(named, places),
        plan: (places) => this.#planMoveInto(listings, named, places),
        showOnPage: () => {
          this.#showMovedInto(listings, named);
        },
      },
      onMade,
    );
  }

  /**
   * Makes a folder, with the listings in it, if any. `name` may name one
   * inside another, as `apps/desktop`. Answers why it couldn't.
   */
  createFolder(
    kind: DefinitionKind | undefined,
    name: string,
    listings: readonly ProfileListing[] = [],
    onMade?: OnMade,
  ): Promise<string | undefined> {
    const trimmed = name.trim();
    const folder = kind === undefined ? trimmed : `${libraryFolder(kind)}/${trimmed}`;
    return this.#moveProfiles(
      {
        folder: { path: folder, is: 'Creating' },
        listings,
        problem: (places) => this.#newFolderProblem({ kind, name: trimmed, folder }, places),
        plan: (places) => {
          const plan = this.#planMoveInto(listings, folder, places);
          return { ...plan, newFolder: folder, changes: [folderChange('Create', folder), ...plan.changes] };
        },
        showOnPage: () => {
          this.#showMovedInto(listings, folder);
        },
      },
      onMade,
    );
  }

  #planMoveInto(asked: readonly ProfileListing[], folder: string, { listings }: Places): MovePlan {
    const files = new Set(asked.map((listing) => listing.file));
    const moving = listings.filter((listing) => files.has(listing.file) && listing.folder !== folder);
    return {
      folderOfFile: new Map(moving.map((listing) => [listing.file, folder])),
      changes: moving.map((listing) => moveChange(listing, folder)),
    };
  }

  /** Those already there are deselected with the rest, and the folder they went to opens, so they stay in view. */
  #showMovedInto(listings: readonly ProfileListing[], folder: string): void {
    const alreadyThere = this.backgroundChanges.shownPlaces.value.listings.filter((listing) =>
      isInFolder(listing.folder, folder),
    );
    if (
      libraryOf(folder) === 'ruleset' &&
      ![...listings, ...alreadyThere].some((listing) => this.#hasRulesetTypeShown(listing))
    ) {
      this.rulesetTypeShown.value = undefined;
    }
    this.#deselect(new Set(listings.map((listing) => listing.file)));
    this.#closedFolders.value = new Set([...this.#closedFolders.value].filter((path) => !isInFolder(folder, path)));
  }

  /** Moves every file its page shows in the folder and its subfolders. Answers why it couldn't. */
  async renameFolder(path: string, name: string, onMade?: OnMade): Promise<string | undefined> {
    const trimmed = name.trim();
    const parent = parentFolder(path);
    const renamed = parent === '' ? trimmed : `${parent}/${trimmed}`;
    if (renamed === path) {
      onMade?.();
      return undefined;
    }
    const problem = (places: Places): string | undefined => {
      if (trimmed.includes('/')) {
        return 'A folder name cannot hold /.';
      }
      if (renamed.toLowerCase() === path.toLowerCase()) {
        return `${trimmed} differs from ${basename(path)} only in case, which some computers take for the same folder. Give it another name.`;
      }
      return this.#newFolderProblem({ kind: libraryOf(path), name: trimmed, folder: renamed, renaming: path }, places);
    };
    return this.#moveFolder({ from: path, to: renamed }, folderChange('Rename', path, renamed), problem, onMade);
  }

  /** What it holds goes to the folder over it, or to no folder. Answers why it couldn't. */
  deleteFolder(path: string, onMade?: OnMade): Promise<string | undefined> {
    return this.#moveFolder(
      { from: path, to: parentFolder(path) },
      folderChange('Delete', path),
      () => undefined,
      onMade,
    );
  }

  /**
   * Lists what is directly in the folder in the order of `listings`, or by
   * name again with none. One that arrives later follows them. Only the
   * list changes, never the order that profiles apply in. Answers why it couldn't.
   */
  reorder(
    folder: string,
    listings: readonly ProfileListing[] | undefined,
    onMade?: OnMade,
  ): Promise<string | undefined> {
    return this.#moveProfiles(
      {
        folder: { path: folder, is: 'Reordering' },
        problem: (places) =>
          this.#foldersIn(libraryOf(folder), places).includes(folder)
            ? undefined
            : `${shownFolder(folder)} is no longer there.`,
        plan: (places) => ({
          folderOfFile: new Map(),
          ordered: {
            path: folder,
            order:
              listings === undefined
                ? undefined
                : reorderedAround(this.#orderKept(folder, places), listings.map(nameInFolder)),
          },
          changes: [folderChange('Reorder', folder)],
        }),
      },
      onMade,
    );
  }

  /**
   * Lists the folders directly in `parent`, or `libraryFolder` for those in
   * no other, in the order of `folders`, or by name again with none. One
   * that is made later follows them. Answers why it couldn't.
   */
  reorderFolders(parent: string, folders: readonly string[] | undefined, onMade?: OnMade): Promise<string | undefined> {
    const library = libraryOf(parent);
    return this.#moveProfiles(
      {
        problem: (places) => {
          const isGone =
            parent !== libraryFolder(library) && !this.#foldersIn(library, places).includes(parent)
              ? parent
              : folders?.find((folder) => !this.#foldersDirectlyIn(parent, places).includes(folder));
          return isGone === undefined ? undefined : `${shownFolder(isGone)} is no longer there.`;
        },
        plan: (places) => {
          const there = this.#foldersDirectlyIn(parent, places);
          const order = folders === undefined ? [] : reorderedAround(there, folders);
          const withFiles = foldersWithFiles(places.listings, library);
          return {
            folderOfFile: new Map(),
            positions: new Map(
              there.map((folder) => [folder, folders === undefined ? undefined : order.indexOf(folder) + 1]),
            ),
            foldersToSave: folders === undefined ? [] : there.filter((folder) => withFiles.has(folder)),
            changes: [
              folderOrderChange(
                `${nounsOf(library).noun} folders`,
                order.map((folder) => basename(folder)),
                shownFolder(parent),
              ),
            ],
          };
        },
      },
      onMade,
    );
  }

  /** With one that is selected go all of them, those out of view included, as with a move from the panel. */
  draggedWith(kind: DefinitionKind | undefined, file: string): readonly ProfileListing[] {
    const onPage = this.listingsOnPage(kind).filter((listing) => this.#canBeSelected(listing));
    const dragged = onPage.filter((listing) => listing.file === file);
    return dragged.some((listing) => this.isInBatch(listing))
      ? onPage.filter((listing) => this.isInBatch(listing))
      : dragged;
  }

  /**
   * What dropping them on the folder does, or on `libraryFolder` for none,
   * where they have no order of their own.
   */
  dropOnFolder(folder: string, dragged: readonly ProfileListing[]): FolderDrop | undefined {
    const kind = libraryOf(folder);
    const isNoFolder = folder === libraryFolder(kind);
    if (
      dragged.length === 0 ||
      this.profileWorkUnderWay.value ||
      !(isNoFolder || this.foldersIn(kind).includes(folder))
    ) {
      return undefined;
    }
    if (dragged.some((listing) => folderOnPage(listing.folder, kind) !== folder)) {
      return 'move';
    }
    return isNoFolder ? undefined : 'reorder';
  }

  /** What `reorder` takes once they are dropped after the first `rowsAbove` that show in the folder, if that changes what shows. */
  orderAfterDrop(
    folder: string,
    dropped: readonly ProfileListing[],
    rowsAbove: number,
  ): readonly ProfileListing[] | undefined {
    const { byName, chosen } = this.orderIn(folder);
    const order = chosen ?? byName;
    return orderAfterDrop({
      order,
      shown: order.filter((listing) => this.#isShown(listing)),
      dropping: new Set(dropped),
      rowsAbove,
    });
  }

  #moveFolder(
    folder: FolderMove,
    change: ConfigChange,
    problem: (places: Places) => string | undefined,
    onMade: OnMade | undefined,
  ): Promise<string | undefined> {
    const kind = libraryOf(folder.from);
    return this.#moveProfiles(
      {
        folder: {
          path: folder.from,
          ...(isDeletion(folder) ? { is: 'Deleting' } : { is: 'Renaming', renamedTo: folder.to }),
        },
        problem: (places) => {
          const folders = this.#foldersIn(kind, places);
          return folders.includes(folder.from)
            ? (problem(places) ??
                folders
                  .filter((path) => path !== folder.from && isInFolder(path, folder.from))
                  .map((path) => this.#folderProblem(folderAfterMove(path, folder), places, folder.from))
                  .find((found) => found !== undefined))
            : `${shownFolder(folder.from)} is no longer there.`;
        },
        plan: ({ listings }) => ({
          folderOfFile: new Map(
            listings
              // One too broken to have a kind is said to be in the way rather than left behind.
              .filter(
                (listing) =>
                  isInFolder(folderOnPage(listing.folder, kind), folder.from) &&
                  (listing.kind === kind || (listing.kind === undefined && listing.problem !== null)),
              )
              .map((listing) => [listing.file, folderAfterMove(listing.folder, folder)]),
          ),
          folder,
          changes: [change],
        }),
        showOnPage: () => {
          const closed = [...this.#closedFolders.value];
          const deleted = isDeletion(folder);
          const closedInIt = closed.filter(
            (path) => isInFolder(path, folder.from) && !(deleted && path === folder.from),
          );
          // Those under the old name stay, for the folder to come back closed should GitHub refuse the rename.
          const closedElsewhere = closed.filter((path) => !isInFolder(path, deleted ? folder.from : folder.to));
          this.#closedFolders.value = new Set([
            ...closedElsewhere,
            ...closedInIt.map((path) => folderAfterMove(path, folder)),
          ]);
        },
      },
      onMade,
    );
  }

  #newFolderProblem(
    {
      kind,
      name,
      folder,
      renaming,
    }: {
      readonly kind: DefinitionKind | undefined;
      readonly name: string;
      readonly folder: string;
      readonly renaming?: string;
    },
    places: Places,
  ): string | undefined {
    if (name === '') {
      return 'Give the folder a name.';
    }
    if (kind === undefined && isAmongLibraries(folder)) {
      return 'Repotted keeps reusable items in definitions. Give the folder another name.';
    }
    if (this.#foldersIn(kind, places).includes(folder)) {
      return `There is already a folder named ${shownFolder(folder)}.`;
    }
    return this.#folderProblem(folder, places, renaming) ?? this.#profileInTheWay(folder, places);
  }

  /** A file such as `apps.yaml` and a folder of that very name can't both be there. */
  #profileInTheWay(folder: string, { listings }: Places): string | undefined {
    const listed = new Set(listings.map((listing) => pathInPlaces(listing).toLowerCase()));
    const inTheWay = [...withFoldersOver([folder], '')].find((over) => listed.has(over.toLowerCase()));
    return inTheWay === undefined ? undefined : `${shownFolder(inTheWay)} is a profile, so it can't be a folder.`;
  }

  /**
   * Why profiles can't go in `folder`. A folder there is already whose name
   * matches it, or a folder over it, in another case, is one reason, leaving
   * out `renaming` and the folders in it: some computers take the two for
   * one folder.
   */
  #folderProblem(folder: string, places: Places, renaming?: string): string | undefined {
    const everyFolders = everyFolderIn(places);
    const parts = folder === '' ? [] : folder.split('/');
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const over = parts.slice(0, depth).join('/');
      const other = [...everyFolders].find(
        (existing) =>
          existing !== over &&
          existing.toLowerCase() === over.toLowerCase() &&
          (renaming === undefined || !isInFolder(existing, renaming)),
      );
      if (other !== undefined) {
        return `There is already a folder named ${shownFolder(other)}.`;
      }
    }
    return folderProblem(folder);
  }

  async #moveProfiles(change: ChangeWithPlan, onMade: OnMade | undefined): Promise<string | undefined> {
    if (onMade === undefined || this.source.value.kind !== 'repository') {
      return this.#makeWhileAsked(
        true,
        async () => {
          const refused = await this.#moveAsPlanned(change);
          if (refused === undefined) {
            change.showOnPage?.();
          }
          return refused;
        },
        onMade,
      );
    }
    const places = this.backgroundChanges.shownPlaces.value;
    const plan = change.plan(places);
    const moves = this.#movesIn(plan, places);
    const asked = (change.listings ?? []).map((listing) => listing.file);
    const isNewFolder = change.folder?.is === 'Creating';
    const problem =
      this.#stillChanging(asked) ??
      this.#folderStillChanging({
        changed: isNewFolder ? undefined : change.folder?.path,
        into: [...plan.folderOfFile.values(), ...(plan.newFolder === undefined ? [] : [plan.newFolder])],
        takesATurn: true,
        onlyReorders: change.folder?.is === 'Reordering',
      }) ??
      change.problem(places) ??
      this.#movesRefused(moves, places) ??
      this.#applyInTheWay(moves);
    if (problem !== undefined) {
      return problem;
    }
    change.showOnPage?.();
    if (this.#movesNothing(plan, moves)) {
      onMade();
      return undefined;
    }
    this.#deselect(new Set(moves.keys()));
    const haveGoneElsewhere = this.#watchForRelocation(asked.filter((file) => moves.has(file)));
    const toLeaveFirst = [...change.plan(this.#places.value).folderOfFile.keys()].filter(
      (file) => !plan.folderOfFile.has(file),
    );
    const relocationsSeen = this.relocations.value.length;
    this.#makeBehind(
      {
        name: commitSubject(plan.changes),
        filesAre: 'Moving',
        folder: change.folder,
        effectOn: (before) => {
          const planned = change.plan(before);
          return { files: new Set(this.#movesIn(planned, before).keys()), after: placesAfter(before, planned) };
        },
      },
      async (startsWriting) => {
        if (haveGoneElsewhere()) {
          throw new ChangedSinceAsked(movedMeanwhile);
        }
        const planned = change.plan(this.#places.value).folderOfFile;
        const relocatedSince = this.relocations.value.slice(relocationsSeen);
        const stayed = this.listings.value.find(
          (listing) =>
            toLeaveFirst.includes(listing.file) &&
            planned.has(listing.file) &&
            !relocatedSince.some((relocation) => relocation.has(this.pathOf(listing))),
        );
        if (stayed !== undefined) {
          return `${stayed.name} was to leave ${placeInWords(stayed.folder)} first and is still there, so nothing was changed. Try again once it has left, or dismiss this and ask again to take it along.`;
        }
        return this.#moveAsPlanned(change, startsWriting);
      },
      onMade,
    );
    return undefined;
  }

  /** From the file of each to the file it becomes, which is the same for one that a change on its way takes elsewhere first. */
  #movesIn({ folderOfFile }: MovePlan, { listings }: Places): ReadonlyMap<string, string> {
    const placeOf = new Map(listings.map((listing) => [listing.file, listing.folder]));
    return new Map(
      [...folderOfFile]
        .filter(([file, folder]) => placeOf.has(file) && placeOf.get(file) !== folder)
        .map(([file, folder]) => [file, join(this.folder.value, folder, basename(file))]),
    );
  }

  #movesNothing({ folder, newFolder, ordered, positions }: MovePlan, moves: ReadonlyMap<string, string>): boolean {
    return moves.size === 0 && [folder, newFolder, ordered, positions].every((change) => change === undefined);
  }

  #movesRefused(moves: ReadonlyMap<string, string>, places: Places): string | undefined {
    const listed = new Map(places.listings.map((listing) => [listing.file, listing]));
    const ownSettings = [...moves.keys()]
      .map((from) => listed.get(from)?.repository)
      .find((name) => name !== undefined);
    if (ownSettings !== undefined) {
      return `The own settings of ${ownSettings} have to stay where they are.`;
    }
    for (const from of moves.keys()) {
      const listing = listed.get(from);
      if (listing?.problem !== null) {
        return `${listing?.name ?? basename(from)} doesn't load, so it can't be moved. Fix it first.`;
      }
      if (this.unsaved.value.has(from)) {
        return `Save or reset the changes to ${listing.name} first.`;
      }
    }
    const staying = new Set<string>();
    const leaving = new Set<string>();
    for (const listing of places.listings) {
      const path = pathInPlaces(listing);
      if (moves.has(listing.file)) {
        leaving.add(path);
      } else {
        staying.add(path.toLowerCase());
      }
    }
    const arriving = new Set<string>();
    for (const [from, to] of moves) {
      const place = this.#folderOf(to);
      const refused = folderProblem(place) ?? this.#profileInTheWay(place, places);
      if (refused !== undefined) {
        return refused;
      }
      const path = this.#pathOfFile(to);
      const key = path.toLowerCase();
      if (leaving.has(path)) {
        return `${basename(to)} is in ${shownFolder(place)} and in ${shownFolder(listed.get(from)?.folder ?? '')}. Move or rename one of them first.`;
      }
      if (staying.has(key) || arriving.has(key)) {
        return `${basename(to)} is already in ${placeInWords(place)}.`;
      }
      arriving.add(key);
    }
    return undefined;
  }

  #applyInTheWay(moves: ReadonlyMap<string, string>): string | undefined {
    const beingApplied = this.#profileUse.value?.repositoriesBeingApplied([...moves.keys()]) ?? [];
    return beingApplied.length === 0
      ? undefined
      : `An apply of ${beingApplied.join(', ')} isn't finished and uses what would move. Finish, discard or dismiss it first.`;
  }

  /**
   * Moves the files named in the plan, from their file to where they go,
   * and points everything that names a moved file at its new place, so
   * nothing stops loading and nothing is unassigned. The plan is made in the
   * turn, from the list as the turns before this one left it. In a config
   * repository, one commit makes the whole move before the files move here.
   * Elsewhere, a write that fails takes back those before it. So nothing is
   * half moved.
   */
  async #moveAsPlanned(
    { problem, plan: planNow }: ChangeWithPlan,
    startsWriting?: () => void,
  ): Promise<string | undefined> {
    const places = this.#places.value;
    const refused = problem(places);
    if (refused !== undefined) {
      return refused;
    }
    const listed = new Map(places.listings.map((listing) => [listing.file, listing]));
    const plan = planNow(places);
    const { folder, newFolder, ordered, positions, foldersToSave = [], changes } = plan;
    const moves = this.#movesIn(plan, places);
    if (this.#movesNothing(plan, moves)) {
      if (startsWriting !== undefined) {
        throw new ChangedSinceAsked(movedMeanwhile);
      }
      return undefined;
    }
    const cannotMove = this.#movesRefused(moves, places);
    if (cannotMove !== undefined) {
      return cannotMove;
    }
    startsWriting?.();
    const moved: MovedFile[] = [];
    const repointed: RepointedFile[] = [];
    // With no file to move, every reference is as it should be, however it is written.
    for (const from of moves.size === 0 ? [] : listed.keys()) {
      const to = moves.get(from) ?? from;
      const before = await readFile(from, 'utf8');
      const text = withRewrittenReferences(before, (reference) => {
        const target = resolve(dirname(from), reference);
        const movedTo = moves.get(target);
        return to === from && movedTo === undefined ? reference : relative(dirname(to), movedTo ?? target);
      });
      if (to !== from) {
        moved.push({ from, to, text });
      } else if (text !== before) {
        // Its corrected text holds the old references, which nothing rewrites.
        if (this.#editors.value.some((editor) => editor.file === from && editor.repair.value?.dirty.value === true)) {
          const { name, repository } = listed.get(from) ?? { name: basename(from) };
          return `Save or reset the changes to ${repository === undefined ? name : `${repository}'s own settings`} first.`;
        }
        repointed.push({ file: from, text, before });
      }
    }
    const move: ProfilesMove = {
      files: new Map([...moves].map(([from, to]) => [this.#pathOfFile(from), this.#pathOfFile(to)])),
      folder,
      ordered,
      positions,
      savedFolders: [
        ...(newFolder === undefined ? [] : [newFolder]),
        ...foldersToSave,
        ...foldersEmptied(
          [...listed.values()],
          [...listed.values()].map(({ kind, file }) => ({ kind, folder: this.#folderOf(moves.get(file) ?? file) })),
          folder,
        ),
      ],
    };
    const applyInTheWay = this.#applyInTheWay(moves);
    if (applyInTheWay !== undefined) {
      return applyInTheWay;
    }
    const moving =
      this.source.value.kind === 'repository'
        ? this.#moveInCommit(move, moved, repointed, changes)
        : this.#moveHere(move, moved, repointed);
    this.#moveUnderWay = moving;
    const failure = await moving.finally(() => {
      this.#moveUnderWay = undefined;
    });
    if (failure !== undefined) {
      return failure;
    }
    const rewritten = new Set([...moves.keys(), ...repointed.map((write) => write.file)]);
    this.#editors.value = this.#editors.value.filter(
      (editor) =>
        editor.ownSettingsOf !== undefined ||
        !rewritten.has(editor.file) ||
        (editor.dirty.value && !moves.has(editor.file)),
    );
    this.settingsCaptureCouldNotRead.value = new Map(
      [...this.settingsCaptureCouldNotRead.value].map(([file, uncaptured]) => [moves.get(file) ?? file, uncaptured]),
    );
    const open = this.#selectedFile.value;
    this.#selectedFile.value = open === undefined ? undefined : (moves.get(open) ?? open);
    this.#deselect(new Set(moves.keys()));
    // Before the sync, so no repository shows a profile it uses as missing meanwhile.
    await this.#list({
      changed: new Set([...rewritten, ...moves.values()]),
      relocation: new Map([...moves].map(([from, to]) => [this.#pathOfFile(from), this.#pathOfFile(to)])),
    });
    for (const editor of this.#editors.value) {
      await editor.followMovedFiles(
        moves,
        repointed.find((write) => write.file === editor.file),
      );
    }
    if (open !== undefined && rewritten.has(open)) {
      await this.select(this.selected.value);
    }
    return undefined;
  }

  /** Resolves once no profile is being moved, so what is read of the assignments next names files that are there. */
  async moveFinished(): Promise<void> {
    await this.#moveUnderWay?.catch(() => undefined);
  }

  #pathOfFile(file: string): string {
    return relative(this.folder.value, file);
  }

  #folderOf(file: string): string {
    return relative(this.folder.value, dirname(file));
  }

  /** The files at their new places first, then what names them, and the old files last. */
  async #moveHere(
    move: ProfilesMove,
    moved: readonly MovedFile[],
    repointed: readonly RepointedFile[],
  ): Promise<string | undefined> {
    const takeBacks: (() => Promise<void>)[] = [];
    let writing: string | undefined;
    try {
      for (const { to, text } of moved) {
        writing = to;
        await writeFileMakingFolder(to, text, { flag: 'wx' });
        takeBacks.push(() => rm(to, { force: true }));
      }
      for (const { file, text, before } of repointed) {
        writing = file;
        await writeFile(file, text);
        takeBacks.push(() => writeFile(file, before));
      }
      writing = undefined;
      await this.#profileUse.value?.follow(move);
    } catch (error) {
      for (const takeBack of takeBacks.toReversed()) {
        await takeBack().catch(() => undefined);
      }
      await this.#list();
      return writing !== undefined && error instanceof Error && 'code' in error && error.code === 'EEXIST'
        ? this.#takenProblem(writing)
        : `Couldn't move the profiles, so nothing moved: ${messageOf(error)}`;
    }
    for (const { from } of moved) {
      try {
        await rm(from, { force: true });
      } catch (error) {
        await this.#syncAndList();
        return `The profiles are at the new place, but ${this.#pathOfFile(from)} couldn't be removed from the old one: ${messageOf(error)}`;
      }
    }
    return undefined;
  }

  /**
   * The commit comes first, so a tab closed partway leaves the next sync to
   * bring the move in, rather than files at both places to push.
   */
  async #moveInCommit(
    move: ProfilesMove,
    moved: readonly MovedFile[],
    repointed: readonly RepointedFile[],
    changes: readonly ConfigChange[],
  ): Promise<string | undefined> {
    for (const { to } of moved) {
      if (await succeeds(stat(to))) {
        return this.#takenProblem(to);
      }
    }
    const files = new Map<string, string | null>();
    for (const { from, to, text } of moved) {
      files.set(this.#pathOfFile(from), null);
      files.set(this.#pathOfFile(to), text);
    }
    for (const { file, text } of repointed) {
      files.set(this.#pathOfFile(file), text);
    }
    const commit = (companion?: CompanionFile): Promise<void> =>
      commitProfileChanges(this.#github, this.folder.value, { files, changes, companion });
    try {
      await (this.#profileUse.value?.followInCommit(move, this.source.value, commit) ?? commit());
    } catch (error) {
      const failure = failureMessage(error, this.#onSignedOut);
      if (!isSignedOut(error)) {
        // What changed on GitHub and refused the move shows before the user tries again.
        await this.#syncAndList();
      }
      return failure;
    }
    return undefined;
  }

  #takenProblem(file: string): string {
    return `${basename(file)} is already in ${placeInWords(this.#folderOf(file))}.`;
  }

  /** For a batch action; which profile is open is `selected`. */
  readonly #selectedForBatch = signal<ReadonlySet<string>>(new Set());

  readonly batch = computed(() => this.listings.value.filter((listing) => this.isInBatch(listing)));

  isInBatch(listing: ProfileListing): boolean {
    return this.#selectedForBatch.value.has(listing.file) && this.#canBeSelected(listing);
  }

  #canBeSelected({ file }: ProfileListing): boolean {
    return this.backgroundChanges.changeTo(file) === undefined;
  }

  everySelected(listings: readonly ProfileListing[]): boolean {
    const selectable = listings.filter((listing) => this.#canBeSelected(listing));
    return selectable.length > 0 && selectable.every((listing) => this.isInBatch(listing));
  }

  selectForBatch(listings: readonly ProfileListing[], selected: boolean): void {
    const files = listings.filter((listing) => this.#canBeSelected(listing)).map((listing) => listing.file);
    this.#selectedForBatch.value = withMembers(this.#selectedForBatch.value, files, selected);
  }

  #deselect(files: ReadonlySet<string>): void {
    this.#selectedForBatch.value = new Set([...this.#selectedForBatch.value].filter((file) => !files.has(file)));
  }

  #githubChecks(): ConstructorParameters<typeof ProfileEditor>[1] {
    return {
      patterns: new ActionPatternChecks((patterns) => this.#asking(checkActionPatterns(this.#github, patterns))),
      search: new ActionSearch((words) => this.#asking(findActions(this.#github, words))),
      appLookup: new GitHubAppLookup((slug) => this.#asking(findGitHubApp(this.#github, slug))),
    };
  }

  /**
   * Reads a file into a library: `library` is the kind of definition it
   * takes, or undefined for profiles. A profile that carries reusable
   * definitions waits for `chooseImport`; anything else opens at once.
   */
  async startImport(fileName: string, text: string, library?: DefinitionKind): Promise<string | undefined> {
    let imported: ProfileImport;
    try {
      imported = readProfileImport(text);
    } catch (error) {
      return messageOf(error);
    }
    if (imported.kind !== library) {
      return library === undefined
        ? 'This is a reusable definition. Import it from its own page.'
        : `Import ${nounWithArticle(library)} here.`;
    }
    this.importing.value = {
      file: basename(fileName),
      name: basename(fileName).replace(/\.(ya?ml|json)$/iu, ''),
      imported,
    };
    return imported.bundled.length > 0 ? undefined : this.chooseImport('inside');
  }

  #importDestination(folder: string, { imported, name }: ImportInProgress): string {
    const library = definitionTypes.find((item) => item.kind === imported.kind);
    return join(folder, libraryFolder(library?.kind), `${name}.yaml`);
  }

  /** Where the carried definitions would go if saved as reusable, as the choice shows them. */
  async importedDefinitions(names?: Readonly<Record<string, string>>): Promise<readonly ImportedDefinition[]> {
    const importing = this.importing.value;
    return importing === undefined
      ? []
      : placeBundledDefinitions(
          this.folder.value,
          dirname(this.#importDestination(this.folder.value, importing)),
          importing.imported,
          names,
        );
  }

  /**
   * Stages the import and opens its editor; `names` renames carried
   * definitions by their reference. Staging takes a turn of the queue, so
   * the definitions are placed against the folder as the syncs before it
   * left it. A cancel meanwhile leaves no import.
   */
  chooseImport(choice: BundledChoice, names?: Readonly<Record<string, string>>): Promise<string | undefined> {
    return this.#importTask(async () => {
      const importing = this.importing.value;
      if (importing === undefined) {
        return 'Choose a file to import.';
      }
      let staged: StagedImport;
      try {
        staged = await this.#folderTurns.run(() => {
          const folder = this.folder.value;
          return stageProfileImport({
            folder,
            staging: importStaging,
            destination: this.#importDestination(folder, importing),
            imported: importing.imported,
            choice,
            ...(names === undefined ? {} : { names }),
          });
        });
      } catch (error) {
        return messageOf(error);
      }
      // The editor saves to the staged file only; adding it to the profiles folder waits for saveImport.
      const editor = new ProfileEditor(staged.file, this.#githubChecks(), {
        ...profileStore,
        fileBeingAdded: { variablesBeside: await variablesBesideEditor(staged) },
      });
      editor.patterns?.runOnlyWhile(() => {
        const current = this.importing.peek();
        return current === importing || current?.editor === editor;
      });
      await editor.load();
      if (this.importing.value !== importing) {
        return 'The import was cancelled.';
      }
      this.importing.value = { ...importing, staged, editor };
      return undefined;
    });
  }

  /**
   * Saves the editor's changes, so they apply or as a draft, then adds the
   * import under `name` in `folder`, with the definitions it saves as
   * reusable. Save applies the file's drafts with the changes, as an
   * editor's Save does, and Save as draft keeps them all as drafts. A second
   * save while one runs is the same save.
   */
  saveImport(name: string, folder: string, mode: SaveMode = 'applies'): Promise<string | undefined> {
    return this.#importWork ?? this.#importTask(() => this.#saveImport(name, folder, mode));
  }

  async #saveImport(name: string, folder: string, mode: SaveMode): Promise<string | undefined> {
    const importing = this.importing.value;
    if (importing?.staged === undefined || importing.editor === undefined) {
      return 'Choose a file to import.';
    }
    const { staged, editor } = importing;
    if (mode === 'applies' ? editor.canSave.value : editor.dirty.value) {
      await editor.save((work) => work(), mode);
      const unsaved = editor.saveError.peek();
      if (unsaved !== undefined || editor.dirty.peek()) {
        return unsaved ?? "The changes can't be saved as they stand.";
      }
    }
    if (editor.loadError.value !== undefined) {
      return editor.loadError.value;
    }
    if (!(mode === 'applies' ? editor.canSaveNewFile.value : editor.canSaveNewFileAsDraft.value)) {
      return mode === 'applies' && editor.canSaveNewFileAsDraft.value
        ? 'Fix the problems shown, or save it as a draft.'
        : 'Fix the problems shown.';
    }
    const folderChanging = this.#folderStillChanging({ into: [folder] });
    if (folderChanging !== undefined) {
      return folderChanging;
    }
    const failed = await this.#changeAndSyncBehind(new Set(), async () => {
      // A turn before this one may have brought in a profile of that name, or left the profiles kept elsewhere.
      const refused =
        this.importing.peek() !== importing
          ? 'The import was cancelled.'
          : this.folder.value === staged.folder
            ? (this.nameProblem(name, folder) ?? folderProblem(folder))
            : 'Where profiles are kept changed, so the import was not added.';
      if (refused !== undefined) {
        return refused;
      }
      try {
        await this.#keepOnNextSync(await saveStagedImport(staged, this.#fileOf(name.trim(), folder)));
        return undefined;
      } catch (error) {
        return messageOf(error);
      }
    });
    if (failed === undefined) {
      this.#showTypeOfRuleset(this.#fileOf(name.trim(), folder));
      if (this.importing.value === importing) {
        this.importing.value = undefined;
      }
    }
    return failed;
  }

  async #importTask(work: () => Promise<string | undefined>): Promise<string | undefined> {
    const running = work();
    this.#importWork = running;
    try {
      return await running;
    } finally {
      if (this.#importWork === running) {
        this.#importWork = undefined;
      }
    }
  }

  /** The import's file as its editor last saved it. */
  async importedText(): Promise<string | undefined> {
    const file = this.importing.value?.staged?.file;
    return file === undefined ? undefined : readFile(file, 'utf8');
  }

  /** Once what is staging or saving it ends, so a save that is writing finishes or takes back what it wrote. */
  async cancelImport(): Promise<void> {
    this.importing.value = undefined;
    await this.#importWork;
    // A file chosen meanwhile is staged there now.
    if (this.importing.peek() === undefined) {
      await rm(importStaging, { recursive: true, force: true });
    }
  }

  async select(listing: ProfileListing | undefined): Promise<void> {
    this.#selectedFile.value = listing?.file;
    this.opened.value = undefined;
    if (listing === undefined) {
      return;
    }
    const openedBefore = this.editor.value;
    if (openedBefore === undefined) {
      const editor = new ProfileEditor(listing.file, this.#githubChecks(), {
        ...profileStore,
        sharedDefinitions: 'link every kind',
        saveReusable: (file, edits, definitions) =>
          saveReusableDefinitions(this.folder.value, file, edits, definitions),
      });
      editor.patterns?.runOnlyWhile(() => this.editor.peek() === editor);
      this.#editors.value = [...this.#editors.value, editor];
      await editor.load();
    } else {
      openedBefore.patterns?.startRunPutOff();
    }
    const text = await readFile(listing.file, 'utf8').catch(() => undefined);
    // Another profile may have been chosen while this one was read.
    if (text !== undefined && this.#selectedFile.value === listing.file) {
      this.opened.value = { file: listing.file, text };
    }
  }

  /** Once the profiles are listed after the first sync, or couldn't be. */
  get firstListing(): Promise<unknown> {
    return this.#firstListing.promise;
  }

  ownSettingsEditor(repository: string): ProfileEditor | undefined {
    return this.#editors.value.find(
      ({ ownSettingsOf }) => ownSettingsOf !== undefined && sameName(ownSettingsOf, repository),
    );
  }

  /** The file need not exist yet: the first save makes it. */
  async openOwnSettings(
    repository: string,
    file: string,
    profilesUnder: () => readonly string[],
    ownerType: () => OwnerType | undefined = () => undefined,
  ): Promise<void> {
    const open = this.ownSettingsEditor(repository);
    if (open?.file === file) {
      await open.load();
      return;
    }
    const editor = new ProfileEditor(
      file,
      this.#githubChecks(),
      ownSettingsStore(this.folder.value, repository, profilesUnder, ownerType),
    );
    editor.patterns?.runOnlyWhile(() => this.#editors.peek().includes(editor));
    this.#editors.value = [...this.#editors.value.filter((other) => other !== open), editor];
    await editor.load();
  }

  async saveOwnSettings(repository: string): Promise<void> {
    const editor = this.ownSettingsEditor(repository);
    await editor?.save((write) => this.write(write, editor.file));
  }

  /** Takes away everything the repository's own settings set, unsaved changes too. Answers why it couldn't. */
  async removeOwnSettings(repository: string, file: string): Promise<string | undefined> {
    try {
      await this.write(() => rm(file, { force: true }), file);
    } catch (error) {
      return messageOf(error);
    }
    await this.ownSettingsEditor(repository)?.resetAll();
    return undefined;
  }

  /** `beforeWriting` runs right before the save, in its turn, so nothing changes the folder between them. */
  async save(mode: SaveMode = 'applies', beforeWriting?: () => Promise<void>): Promise<void> {
    const editor = this.editor.value;
    await editor?.save(
      (write) =>
        this.write(async () => {
          await beforeWriting?.();
          await write();
        }, editor.file),
      mode,
    );
  }

  /**
   * Gives a write to `file`, from its editor or from outside it, its turn in
   * the folder, after which the list and the editors are read again. GitHub
   * gets it behind the page, where the sync joins it with what changed there
   * meanwhile. A folder on this computer is synced with first instead, since
   * it answers at once, and so is a repository no sync has ended for yet,
   * whose own settings may be missing here.
   */
  async write(work: () => Promise<void>, file?: string): Promise<void> {
    if (this.source.value.kind === 'folder' || !this.listed.value) {
      await this.#work(async () => {
        await this.#sync({});
        await work();
        await this.#syncAndList();
      });
      return;
    }
    await this.#folderTurns.run(async () => {
      const before = await referencedFiles(file);
      await work();
      if (this.source.value.kind !== 'browser') {
        const added = (await referencedFiles(file)).filter((path) => !before.includes(path));
        await this.#keepOnNextSync(added);
        this.#syncBehind();
      }
      await this.#list();
    });
  }

  /** In a turn of the queue, so no sync or save changes the folder while it is read. */
  async readFolderWithoutSyncing<Result>(
    work: (folder: string, source: ProfilesSource) => Promise<Result>,
  ): Promise<Result> {
    return this.#folderTurns.run(() => work(this.folder.value, this.source.value));
  }

  async changeOwnerType(type: OwnerChoice): Promise<void> {
    await this.editor.value?.changeOwnerType((write) => this.write(write), type);
  }

  async discardDraft(): Promise<void> {
    await this.editor.value?.discardDraft((write) => this.write(write));
  }

  /** A sign-in GitHub refuses on an editor's request goes to the sign-in page, as anywhere. */
  async #asking<Answer>(asked: Promise<Answer>): Promise<Answer> {
    try {
      return await asked;
    } catch (error) {
      if (isSignedOut(error)) {
        this.#onSignedOut();
      }
      throw error;
    }
  }

  toggleFolder(path: string): void {
    const closed = new Set(this.#closedFolders.value);
    if (!closed.delete(path)) {
      closed.add(path);
    }
    this.#closedFolders.value = closed;
  }

  pathOf(listing: ProfileListing): string {
    return this.#pathOfFile(listing.file);
  }

  /** Its path without its extension, as its page lists it: a definition's is from its library. */
  shownPathOf(listing: ProfileListing): string {
    const name = pathInPlaces(listing).replace(/\.ya?ml$/iu, '');
    const library = listing.kind === 'repository' ? '' : libraryFolder(listing.kind);
    return library !== '' && isInFolder(listing.folder, library) ? name.slice(library.length + 1) : name;
  }

  #fileOf(name: string, folder: string): string {
    return join(this.folder.value, folder, `${name}.yaml`);
  }

  #use(source: ProfilesSource): void {
    if (source.kind !== 'folder') {
      this.#localFolder = undefined;
      this.needsFolderAccess.value = false;
      if (this.source.value.kind === 'folder') {
        // A folder the browser can't forget is only a handle left behind, which the next folder picked replaces.
        this.#folders?.forget().catch(() => undefined);
      }
    }
    this.listed.value = false;
    this.hasList.value = false;
    this.backgroundChanges.dismissFailed();
    this.relocations.value = [];
    this.#changedSinceSync.value = [];
    this.source.value = source;
    this.#preferences.write(sourceKey, source);
    this.chosen.value = true;
    this.markProblem.value = undefined;
    this.#closedFolders.value = new Set();
    this.#selectedForBatch.value = new Set();
    this.#editors.value = [];
    this.settingsCaptureCouldNotRead.value = new Map();
    this.#selectedFile.value = undefined;
    this.opened.value = undefined;
    this.importing.value = undefined;
  }

  /** Holds the folder until `work` ends, any sync in it included. */
  async #work<Result>(work: () => Promise<Result>): Promise<Result> {
    return this.#syncs.run(() => this.#whileWorkShows(() => this.#folderTurns.run(work)));
  }

  async #whileWorkShows<Result>(work: () => Promise<Result>): Promise<Result> {
    this.profileWorkUnderWay.value = true;
    try {
      return await work();
    } finally {
      this.profileWorkUnderWay.value = false;
    }
  }

  /** The marker's commit moves the default branch on, so the copy here syncs to it again, adding to what was synced. */
  async #syncPastMarker(): Promise<void> {
    const before = this.sync.value;
    await this.#sync({});
    const after = this.sync.value;
    if (before.status === 'synced' && after.status === 'synced') {
      this.sync.value = {
        status: 'synced',
        pulled: before.pulled + after.pulled,
        pushed: before.pushed + after.pushed,
      };
    }
    if (!broughtNothingIn(after)) {
      await this.#list();
    }
  }

  async #syncAndList(): Promise<void> {
    await this.#sync({});
    await this.#list();
  }

  /** The repository is named each time, so a working copy the browser lost starts over as a first sync. */
  #syncWithRepository(
    folder: string,
    { repository, path }: Extract<ProfilesSource, { kind: 'repository' }>,
    options: Pick<SyncOptions, 'prefer' | 'only' | 'inTurn' | 'onTakenIn'> = {},
  ): ReturnType<typeof syncFolder> {
    return syncFolder(this.#github, folder, {
      repository,
      path,
      joinsChanges: true,
      ...options,
      onTakenIn: (file) => {
        this.#takenIn = [...this.#takenIn, join(folder, file)];
        options.onTakenIn?.(file);
      },
    });
  }

  async #sync(options: Pick<SyncOptions, 'prefer' | 'only' | 'inTurn'>): Promise<void> {
    const source = this.source.value;
    if (source.kind === 'folder') {
      await this.#syncFolder(options);
      return;
    }
    if (source.kind !== 'repository') {
      return;
    }
    this.sync.value = { status: 'syncing' };
    let ended: SyncState;
    let conflicts = this.conflicts.value;
    try {
      const folder = this.folder.value;
      const result = await this.#syncWithRepository(folder, source, {
        onTakenIn: (file) => {
          conflicts = conflicts.filter((conflict) => conflict !== file);
        },
        ...options,
      });
      ended = syncEnded(result.pulled.length, result.pushed.length, result.refused);
      conflicts = result.conflicts;
    } catch (error) {
      ended = { status: 'failed', message: failureMessage(error, this.#onSignedOut) };
    }
    const show = async (): Promise<void> => {
      const changed = await this.#readChangesSinceSync();
      batch(() => {
        this.sync.value = ended;
        this.conflicts.value = conflicts;
        this.#changedSinceSync.value = changed;
      });
    };
    await (options.inTurn === undefined ? show() : options.inTurn(show));
  }

  async #syncFolder(options: Pick<SyncOptions, 'prefer' | 'only'>): Promise<void> {
    this.sync.value = { status: 'syncing' };
    try {
      if (this.#localFolder === undefined) {
        const saved = await this.#folders?.saved();
        if (saved === undefined) {
          throw new Error('This browser no longer has the folder. Choose it again in Settings.');
        }
        this.needsFolderAccess.value = !saved.allowed;
        if (!saved.allowed) {
          this.sync.value = { status: 'failed', message: 'The browser asks before Repotted uses the folder again' };
          return;
        }
        this.#localFolder = saved.folder;
      }
      const folder = this.folder.value;
      const result = await syncLocalFolder(folder, this.#localFolder, options);
      this.#takenIn = [...this.#takenIn, ...result.pulled.map((file) => join(folder, file))];
      this.conflicts.value = result.conflicts;
      const [failure] = result.failures;
      if (failure !== undefined) {
        const more = result.failures.length - 1;
        throw new Error(more === 0 ? failure : `${failure}, and ${more} more ${more === 1 ? 'profile' : 'profiles'}`);
      }
      this.needsFolderAccess.value = false;
      this.sync.value = { status: 'synced', pulled: result.pulled.length, pushed: result.pushed.length };
    } catch (error) {
      // The browser may have taken its leave back, as it does when the tab was away for long,
      // so the folder is asked for afresh next time, and the user for their leave if it went.
      this.#localFolder = undefined;
      const saved = await this.#folders?.saved().catch(() => undefined);
      this.needsFolderAccess.value = saved !== undefined && !saved.allowed;
      this.sync.value = { status: 'failed', message: messageOf(error) };
    }
  }

  async #readChangesSinceSync(): Promise<readonly UnsyncedProfile[]> {
    return this.source.value.kind === 'repository'
      ? // A record that can't be read fails the sync, which says why.
        profilesChangedSinceSync(this.folder.value).catch(() => [])
      : [];
  }

  /** `changed` are the files that changed, where that is known, so the editors of others keep their Undo. */
  async #list({
    changed,
    relocation = new Map(),
  }: { readonly changed?: ReadonlySet<string>; readonly relocation?: Relocation } = {}): Promise<void> {
    try {
      await mkdir(this.folder.value, { recursive: true });
      const takenIn = this.#takenIn.length;
      // Once there is a list, a turn would let other work find it behind the change it is read again for.
      const listings = await listProfiles(this.folder.value, this.hasList.value ? undefined : pageTurns());
      this.#takenInShown = takenIn;
      batch(() => {
        this.listings.value = listings;
        if (relocation.size > 0) {
          this.relocations.value = [...this.relocations.value, relocation];
        }
      });
      this.listingError.value = undefined;
      this.hasList.value = true;
      this.listed.value ||= this.sync.value.status !== 'syncing';
    } catch (error) {
      this.listingError.value = messageOf(error);
    }
    this.#changedSinceSync.value = await this.#readChangesSinceSync();
    if (this.sync.value.status !== 'syncing') {
      this.#firstListing.resolve(undefined);
    }
    // Each editor reads its profile again, since a sync may have changed it or a definition it references,
    // and lays its unsaved changes over what it finds. An editor whose profile is gone goes too.
    const listed = new Set(this.listings.value.map((listing) => listing.file));
    this.#editors.value = this.#editors.value.filter(
      (editor) => editor.ownSettingsOf !== undefined || listed.has(editor.file),
    );
    await Promise.all(
      this.#editors.value
        .filter(
          (editor) =>
            changed === undefined ||
            editor.hasProblem.value ||
            [editor.file, ...editor.sourceFiles.value].some((file) => changed.has(file)),
        )
        .map((editor) => editor.load()),
    );
    // The open profile may have changed in the sync, or gone.
    const open = this.selected.value;
    if (open === undefined) {
      this.#selectedFile.value = undefined;
      this.opened.value = undefined;
    } else {
      const text = await readFile(open.file, 'utf8').catch(() => undefined);
      this.opened.value = text === undefined ? undefined : { file: open.file, text };
    }
  }
}
