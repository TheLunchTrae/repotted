import { computed, signal } from '@preact/signals';
import {
  type AppAccess,
  type AuthoritativeSection,
  ApplyError,
  captureEverything,
  createStagedApply,
  editStagedApply,
  type GitHub,
  lockChanges,
  oneTimeEdits,
  oneTimeSettings,
  type OneTimeSettings,
  type OwnerType,
  parseRepo,
  type Plan,
  planStagedApply,
  previewStagedApply,
  readAccess,
  readProfileImport,
  repositoryOfOwnSettingsPath,
  resolveStagedApply,
  saveStagedEdits,
  secretLockReason,
  type SecretPlace,
  StalePlanError,
} from '@repotted/core';

import { mkdir, rm, stat } from '../../engine/files.js';
import { dirname, join } from '../../engine/path.js';
import { isSignedOut } from '../account/account.js';
import { failureMessage, messageOf, succeeds } from '../failure.js';
import { type EditorStore, ProfileEditor } from '../profile-editor/profile-editor.js';
import { isSameSecret } from '../profile-editor/secret-names.js';
import { builtInFolder, isBuiltIn } from '../profiles/built-in-profile.js';
import {
  assignedProfilesAround,
  assignmentKey,
  assignmentSource,
  canRecordAssignment,
  type AssignmentOffer,
  missingProfileNotes,
  noAssignments,
  ownSettingsDifferFrom,
  ownSettingsFilesOf,
  refuseUnreadableOwnSettings,
  type ProfileAssignments,
  reviewedProfileVersions,
  shownNamesOf,
  withOwnSettings,
} from '../repositories/assignment-review.js';
import { profileVersion } from '../repositories/repository-profiles.js';
import { type AppliedVersion, isSameList } from '../repositories/saved-assignments.js';
import { type ApplyQueue, type AssignmentRecord, checkAssignment, pageQueue, partlyWritten } from './apply-queue.js';
import { type ComparedProfile, type PlanReview, reviewOfPlan } from './comparison.js';
import { SecretsNotSetError } from './queued-secrets.js';
import {
  listedOrLeftOut,
  openWhereTyped,
  type SecretGroup,
  type ReviewedSecret,
  secretGroupsOf,
  type SecretToWrite,
} from './secret-groups.js';
import { SecretValues } from './secret-values.js';

export interface Reviewed extends PlanReview {
  /** Travels with the review, so no other plan can be applied in its place. */
  readonly plan: Plan;
  readonly lockedChangeCount: number;
  /** The secrets the profiles list, which the review asks a value for. */
  readonly secretGroups: readonly SecretGroup[];
  /** By the keys that put each back. */
  readonly leftOut: readonly string[];
  readonly appAccess: { readonly settings: string } | 'install' | undefined;
  /** Why the last try to apply wrote nothing, or stopped partway, with what this review then shows. */
  readonly notice: string | undefined;
  readonly assignment: AssignmentOffer;
  /** Of the profiles reviewed, each by its path in the profiles folder. */
  readonly appliedVersions: readonly AppliedVersion[];
  readonly assignmentKey: string | undefined;
}

/** The file a one-time apply's edits were imported from, by its name, and whether its drafts were left out. */
export interface ImportedEdits {
  readonly file: string;
  readonly leftOutDrafts: boolean;
}

/** A one-time apply from a file started, was refused with why, or gave way to another start or a leave. */
export type ImportStart =
  | { readonly kind: 'started' }
  | { readonly kind: 'refused'; readonly problem: string }
  | { readonly kind: 'overtaken' };

interface Target {
  readonly repository: string;
  /** In the order they apply, as `shownNamesOf` gives them. */
  readonly profileNames: readonly string[];
}

/** An apply's one-off edits are read, previewed, and written as its staged apply, which holds no drafts. */
export const stagedStore: EditorStore = {
  canHoldDrafts: false,
  sharedDefinitions: 'copy variables',
  resolve: resolveStagedApply,
  preview: previewStagedApply,
  edit: editStagedApply,
};

export type ApplyState =
  | { readonly kind: 'idle' }
  | ({
      readonly kind: 'editing';
      readonly fromProfile: boolean;
      /** Its editor opens on what the repository has now, and only what is changed there is written. */
      readonly startsFromGitHub: boolean;
      /** False for edits alone, unless the repository's saved ownership came with them. */
      readonly offersOwnership: boolean;
      /** False when it starts from the repository's own settings or shared variables alone, or from the repository as it is. */
      readonly hasProfileToSaveTo: boolean;
      /** Edits can't be saved to a profile built into Repotted. */
      readonly builtIn: boolean;
      /** What this apply leaves out, which can't be edited here until it is put back. */
      readonly leftOut: readonly string[];
      readonly authoritative: readonly AuthoritativeSection[];
    } & Target)
  | ({ readonly kind: 'reading' | 'reviewing' | 'applying' } & Target)
  | ({
      readonly kind: 'failed';
      readonly message: string;
      /** False when the apply never started, as when its profile can't be read. */
      readonly hasEditsToGoBackTo: boolean;
    } & Target)
  | ({ readonly kind: 'reviewed' } & Target & Reviewed)
  | ({ readonly kind: 'applied'; readonly changes: number } & Target);

type ReviewedState = Extract<ApplyState, { readonly kind: 'reviewed' }>;

/** What an imported file holds was never asked about; once the apply went on from its edits, it was. */
export function editorOfOneOffEdits(
  file: string,
  justImported: boolean,
  ownerTypeOfRepositories: () => OwnerType | undefined,
): ProfileEditor {
  return new ProfileEditor(file, undefined, {
    ...stagedStore,
    ownerTypeOfRepositories,
    ...(justImported ? { fileBeingAdded: { variablesBeside: [] } } : {}),
  });
}

/** A message with its profiles by their paths among the profiles, not by where the browser keeps them. */
export function withoutProfileFolders(message: string): string {
  return message
    .replaceAll(/\/profiles\/(?:browser\/|folder\/|github\/[^/]+\/[^/]+\/@[^/]*\/)?/gu, '')
    .replaceAll(`${builtInFolder}/`, '');
}

/** Also with `file`, the staged apply's own, named as what it is. */
export function cleaned(message: string, file: string): string {
  return withoutProfileFolders(message.replaceAll(file, 'this apply'));
}

function changesWritten(count: number): string {
  return count === 0 ? '' : `${count === 1 ? '1 change is' : `${count} changes are`} written.`;
}

function startedOver(changed: string): string {
  return `${changed} changed, so this apply started over. What you had left out, edited or changed about full ownership is back as it was saved.`;
}

/** Whether leaving a page in this state would discard one-off edits with its apply, saved to it or not. */
export function holdsOneOffEdits(kind: ApplyState['kind'], editor: ProfileEditor | undefined): boolean {
  return (
    kind !== 'idle' &&
    kind !== 'applying' &&
    kind !== 'applied' &&
    editor !== undefined &&
    (editor.dirty.value || (editor.setsAnything.value && !editor.startsFromGitHub))
  );
}

/** The settings an apply that starts from what the repository has is edited over, beside the changes it makes of them. */
function existingSettingsFileBeside(file: string): string {
  return join(dirname(file), 'existing.yaml');
}

/** Why an apply that was reviewed is reviewed again by itself. */
interface ChangedSinceReview {
  readonly whatHappened: string;
  readonly whatTheReviewShows: string;
}

function noticeOf(since: ChangedSinceReview | undefined): string | undefined {
  return since === undefined ? undefined : `${since.whatHappened} ${since.whatTheReviewShows}`;
}

/** Saves one-off edits that aren't saved to their apply, and says whether nothing is left unsaved. */
export async function saveOneOffEdits(editor: ProfileEditor | undefined): Promise<boolean> {
  if (editor?.cannotGoOnToReview.value === true) {
    return false;
  }
  if (editor?.dirty.value !== true || editor.startsFromGitHub) {
    return true;
  }
  await editor.save((work) => work());
  // Read afresh: the save has changed them since they were looked at above.
  return !editor.dirty.peek() && editor.saveError.peek() === undefined;
}

/**
 * The engine's staged apply holds this page's one-off edits and exclusions
 * in temporary files. Leaving the page discards them. Nothing is written to GitHub
 * except by `apply`, which writes exactly the plan last reviewed, and nothing
 * when the repository has changed since.
 */
export class Apply {
  readonly state = signal<ApplyState>({ kind: 'idle' });
  readonly editor = signal<ProfileEditor | undefined>(undefined);
  readonly holdsOneOffEdits = computed(() => holdsOneOffEdits(this.state.value.kind, this.editor.value));
  /** Until they are put right, nothing else about the apply can be changed, since that saves its edits first. */
  readonly holdsInvalidEdits = computed(() => this.editor.value?.cannotGoOnToReview.value === true);
  readonly editError = signal<string | undefined>(undefined);
  /** For an apply of a profile the repository doesn't use: whether applying adds it to the repository's profiles. */
  readonly addToRepositoryProfiles = signal(true);
  /** The file a one-time apply's edits came from, while the apply lasts. */
  readonly imported = signal<ImportedEdits | undefined>(undefined);
  /** Typed on the review, and kept while the apply is: until they are queued, the apply is discarded, or the page is left. */
  readonly secretValues = new SecretValues();
  /** By the last review, with those it left out for now. */
  #listedSecrets: readonly SecretPlace[] = [];

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  #lastAppAccessRead: { readonly repository: string; readonly app: AppAccess } | undefined;
  #profileFiles: readonly string[] = [];
  #assignmentKey: string | undefined;
  /** Whether it applies all of the repository's profiles, with its saved ownership. */
  #appliesWholeAssignment = false;
  #startedWithOwnership = false;
  #file: string | undefined;
  #startedFromGitHub = false;
  /** Whether what the repository has may have changed by this apply since it was read, as when it stopped partway. */
  #existingSettingsAreOutOfDate = false;
  #secretsSetSinceRead: readonly SecretPlace[] = [];
  /** Its page is gone, so the queue is what can say that something wasn't written. */
  #leftWhileApplying = false;
  /** Counts what the state can go out of date by, so work that lands late changes nothing. */
  #turn = 0;

  readonly #writeProfile: (work: () => Promise<void>) => Promise<void>;
  readonly #assignments: ProfileAssignments;
  readonly #queue: ApplyQueue;
  readonly #onApplied: () => void;
  #ownerTypeOf: (repository: string) => OwnerType | undefined = () => undefined;

  /**
   * `writeProfile` gives a write to a profile's file its turn among the
   * profiles' syncs, as a save of the profile has. `queue` writes the
   * reviewed plan to GitHub; without one, the apply has a queue of its own
   * that lasts as long as the page.
   */
  constructor(
    github: GitHub,
    onSignedOut: () => void,
    writeProfile: (work: () => Promise<void>) => Promise<void> = (work) => work(),
    assignments: ProfileAssignments = noAssignments,
    queue: ApplyQueue = pageQueue(github, onSignedOut, assignments),
    onApplied: () => void = () => undefined,
  ) {
    this.#onApplied = onApplied;
    this.#github = github;
    this.#onSignedOut = onSignedOut;
    this.#writeProfile = writeProfile;
    this.#assignments = assignments;
    this.#queue = queue;
  }

  /** Until told, nobody knows what owns a repository, and the edits offer what any owner has. */
  tellOwnerTypesBy(ownerTypeOf: (repository: string) => OwnerType | undefined): void {
    this.#ownerTypeOf = ownerTypeOf;
  }

  readonly counts = computed(() => {
    const state = this.state.value;
    if (state.kind !== 'reviewed') {
      return { changes: 0, locked: 0 };
    }
    if (this.editor.value?.startsFromGitHub !== true) {
      return { changes: state.plan.changes.length, locked: state.lockedChangeCount };
    }
    // As the edits count them, where GitHub can take several changes in one request.
    const rows = state.sections.flatMap((section) => section.rows);
    return { changes: rows.length, locked: rows.filter(({ lockReason }) => lockReason !== undefined).length };
  });

  readonly secretsToSet = computed((): readonly SecretToWrite[] => {
    const state = this.state.value;
    return state.kind === 'reviewed'
      ? state.secretGroups
          .flatMap((group) => group.secrets)
          .filter((secret) => secret.lockReason === undefined && this.secretValues.hasValueFor(secret))
          .map((secret) => ({ ...secret, getsFiller: this.secretValues.usesFillerFor(secret) }))
          .filter(({ state: found, getsFiller }) => found === 'missing' || !getsFiller)
      : [];
  });

  /** Each secret that changes what the repository has is there to get a value, so none of them is left without one by accident. */
  readonly secretsWithoutValue = computed((): readonly ReviewedSecret[] => {
    const state = this.state.value;
    return state.kind === 'reviewed' && this.editor.value?.startsFromGitHub === true
      ? state.secretGroups.flatMap(({ secrets }) => secrets).filter((secret) => !this.secretValues.hasValueFor(secret))
      : [];
  });

  /** Typed for no secret that applying sets now, such as one of an environment that is left out. */
  readonly unusedSecretValues = computed(() => this.secretValues.countUnused(this.secretsToSet.value));

  /**
   * Not while GitHub would refuse a change, since the apply would stop there
   * and leave the changes after it unwritten, nor while it would refuse a value.
   */
  readonly canApply = computed(
    () =>
      this.state.value.kind === 'reviewed' &&
      this.counts.value.changes + this.secretsToSet.value.length > 0 &&
      this.counts.value.locked === 0 &&
      this.secretsWithoutValue.value.length === 0 &&
      this.secretsToSet.value.every((secret) => this.secretValues.problemWith(secret) === undefined),
  );

  readonly canRecordWithoutChanges = computed(() => {
    const state = this.state.value;
    return (
      state.kind === 'reviewed' &&
      this.counts.value.changes + this.secretsToSet.value.length === 0 &&
      ((state.assignment.kind === 'own' && state.assignment.recordsVersions) ||
        (state.assignment.kind === 'add' && state.assignment.recordsVersions && this.addToRepositoryProfiles.value))
    );
  });

  async start(repository: string, profile: ComparedProfile): Promise<void> {
    await this.startFromProfiles(repository, [profile.file]);
  }

  /** The profiles apply in order, later ones overriding earlier ones. */
  async startFromProfiles(repository: string, files: readonly string[]): Promise<void> {
    if (files.length > 0 || this.#assignments.authoritativeOf(repository).length > 0) {
      await this.#start(repository, withOwnSettings(this.#assignments, repository, files));
    }
  }

  async startReview(repository: string, files: readonly string[]): Promise<void> {
    if (files.length > 0 || this.#assignments.authoritativeOf(repository).length > 0) {
      await this.#start(repository, withOwnSettings(this.#assignments, repository, files), true);
    }
  }

  /** Opens on everything the repository has, and writes only what is changed there. */
  async startWithoutProfile(repository: string): Promise<void> {
    const closing = this.#moveOn();
    this.#profileFiles = [];
    this.#appliesWholeAssignment = false;
    this.#assignmentKey = undefined;
    this.#startedWithOwnership = false;
    this.#startedFromGitHub = true;
    const file = `/apply/${crypto.randomUUID()}/apply.yaml`;
    this.#file = file;
    this.addToRepositoryProfiles.value = true;
    await this.#work({ repository, profileNames: [] }, 'reading', async (current) => {
      await closing;
      await mkdir(dirname(file), { recursive: true });
      const editor = new ProfileEditor(existingSettingsFileBeside(file), undefined, {
        ...stagedStore,
        startsFromGitHub: true,
        ownerTypeOfRepositories: () => this.#ownerTypeOf(repository),
      });
      await this.#readExistingSettings(repository, file, editor);
      return current() ? this.#openOn(editor, repository) : { kind: 'idle' };
    });
  }

  async #readExistingSettings(repository: string, file: string, editor: ProfileEditor): Promise<void> {
    const existing = await captureEverything(this.#github, parseRepo(repository));
    const lost = editor.changeThatCanNoLongerBeRead(existing.warnings);
    if (lost !== undefined) {
      throw new Error(
        `Some of what ${repository} has could be read when this apply started, and can't be now: ${lost.message}`,
      );
    }
    const existingFile = existingSettingsFileBeside(file);
    await rm(existingFile, { force: true });
    await createStagedApply(existingFile, repository, [], [], existing.profile);
    editor.tellWhatWasRead(existing, this.#secretsSetSinceRead);
    await editor.load();
    if (editor.loadError.value !== undefined) {
      throw new Error(editor.loadError.value);
    }
    this.#existingSettingsAreOutOfDate = false;
    this.#secretsSetSinceRead = [];
  }

  #openOn(editor: ProfileEditor, repository: string, problem?: string): ApplyState {
    this.editor.value = editor;
    this.#turnOffWhatTheInstallationLacks(editor, repository);
    this.editError.value = problem;
    return {
      kind: 'editing',
      repository,
      profileNames: [],
      fromProfile: false,
      startsFromGitHub: true,
      offersOwnership: false,
      hasProfileToSaveTo: false,
      builtIn: false,
      leftOut: [],
      authoritative: [],
    };
  }

  /** The repository is read again first, so a change is never made over something it no longer has. */
  async #reviewChangesOverGitHub(
    editor: ProfileEditor,
    repository: string,
    file: string,
    current: () => boolean,
    since?: ChangedSinceReview,
  ): Promise<ApplyState> {
    await editor.addTypedSecretNames();
    await this.#readExistingSettings(repository, file, editor);
    if (!current()) {
      return { kind: 'idle' };
    }
    if (editor.cannotGoOnToReview.value || !editor.holdsChanges.value) {
      return this.#openOn(
        editor,
        repository,
        editor.cannotGoOnToReview.value
          ? [
              since?.whatHappened ?? `${repository} changed on GitHub since this apply read it.`,
              'See what holds the review back below.',
            ].join(' ')
          : [
              since?.whatHappened,
              `${repository} has every change by now, or no longer has what it was about, so there is nothing to review.`,
            ]
              .filter(Boolean)
              .join(' '),
      );
    }
    const existing = await resolveStagedApply(existingSettingsFileBeside(file));
    const { settings, oneTime } = oneTimeEdits(
      existing.profile,
      editor.changesOverGitHub(),
      editor.secretsToReplace.value,
    );
    await rm(file, { force: true });
    await createStagedApply(file, repository, [], [], settings, oneTime);
    return this.#review(repository, file, noticeOf(since));
  }

  /**
   * A one-time apply whose edits are what the file sets, opened on them.
   * Nothing is saved to the profiles. Says why when the file can't be
   * applied, and then no apply starts.
   */
  async startFromImport(repository: string, fileName: string, text: string): Promise<ImportStart> {
    let read: OneTimeSettings;
    try {
      read = oneTimeSettings(readProfileImport(text));
    } catch (error) {
      return { kind: 'refused', problem: messageOf(error) };
    }
    const imported = { file: fileName, leftOutDrafts: read.leftOutDrafts };
    await this.#start(repository, [], false, [], read.settings, imported);
    const state = this.state.value;
    // Another start, or leaving the page, takes the file's place, and then this one is done.
    if (this.imported.value !== imported) {
      return { kind: 'overtaken' };
    }
    if (state.kind === 'failed') {
      await this.close();
      return { kind: 'refused', problem: state.message };
    }
    return { kind: 'started' };
  }

  async #start(
    repository: string,
    profiles: readonly string[],
    review = false,
    authoritative?: readonly AuthoritativeSection[],
    edits: Readonly<Record<string, unknown>> = {},
    imported?: ImportedEdits,
    notice?: string,
  ): Promise<void> {
    const closing = this.#moveOn();
    this.imported.value = imported;
    this.#profileFiles = profiles;
    const usesAssignment =
      authoritative === undefined &&
      isSameList(
        profiles.map((file) => this.#assignments.pathOf(file) ?? file),
        this.#assignments.profilesOf(repository),
      );
    this.#appliesWholeAssignment = usesAssignment;
    this.#assignmentKey = usesAssignment ? assignmentKey(this.#assignments, repository) : undefined;
    const owned = authoritative ?? (usesAssignment ? this.#assignments.authoritativeOf(repository) : []);
    this.#startedWithOwnership = owned.length > 0;
    this.#startedFromGitHub = false;
    const file = `/apply/${crypto.randomUUID()}/apply.yaml`;
    this.#file = file;
    this.addToRepositoryProfiles.value = true;
    const profileNames = shownNamesOf(this.#assignments, profiles);
    await this.#work({ repository, profileNames }, 'reviewing', async (current) => {
      await closing;
      if (profiles.length > 0) {
        refuseUnreadableOwnSettings(this.#assignments, repository);
      }
      await mkdir(dirname(file), { recursive: true });
      try {
        await createStagedApply(file, repository, profiles, owned, edits);
        if (!usesAssignment) {
          await this.#leaveToOtherProfiles(repository, file, profiles);
        }
      } catch (error) {
        await rm(dirname(file), { recursive: true, force: true });
        throw error;
      }
      return review
        ? this.#review(repository, file, notice)
        : this.#edit(repository, file, current, imported !== undefined);
    });
  }

  /** By the profiles the repository uses now, which can change while the apply is open. */
  async #leaveToOtherProfiles(repository: string, file: string, profiles: readonly string[]): Promise<void> {
    const assignedProfiles = assignedProfilesAround(this.#assignments, repository, profiles);
    const key = profiles.length > 0 ? assignmentKey(this.#assignments, repository) : undefined;
    await editStagedApply(file, [{ assignedProfiles }]);
    // Another apply may have started while the file was written.
    if (file === this.#file) {
      this.#assignmentKey = key;
    }
  }

  /**
   * Edits that aren't saved are saved to the apply first, never to the
   * profile, so the review shows what the edits say. It stays on the edits,
   * with why, while one isn't valid or can't be saved.
   */
  async review(): Promise<void> {
    const state = this.state.value;
    // The page may have moved on while the edits were saved, and then there is nothing here to review.
    if (state.kind !== 'editing' || !(await saveOneOffEdits(this.editor.value)) || this.state.value !== state) {
      return;
    }
    await this.#work(state, 'reviewing', (current, file) => this.#reviewFrom(state.repository, file, current));
  }

  /** From its edits, as they are now. */
  #reviewFrom(
    repository: string,
    file: string,
    current: () => boolean,
    since?: ChangedSinceReview,
  ): Promise<ApplyState> {
    const editor = this.editor.value;
    return editor?.startsFromGitHub === true
      ? this.#reviewChangesOverGitHub(editor, repository, file, current, since)
      : this.#review(repository, file, noticeOf(since));
  }

  async setAuthoritative(authoritative: readonly AuthoritativeSection[]): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'editing' || !(await saveOneOffEdits(this.editor.value)) || this.state.value !== state) {
      return;
    }
    await this.#work(state, 'reviewing', async (current, file) => {
      await editStagedApply(file, [{ authoritative }]);
      return this.#edit(state.repository, file, current);
    });
  }

  async backToEdits(): Promise<void> {
    const state = this.state.value;
    if (state.kind === 'reviewed' || (state.kind === 'failed' && state.hasEditsToGoBackTo)) {
      await this.#work(state, 'reviewing', (current, file) => this.#edit(state.repository, file, current));
    }
  }

  /** Edits that aren't saved are saved to the apply first, so the profile gets what the editor shows. */
  async saveToProfile(): Promise<void> {
    const state = this.state.value;
    const file = this.#file;
    this.editError.value = undefined;
    if (
      state.kind !== 'editing' ||
      file === undefined ||
      !state.hasProfileToSaveTo ||
      state.builtIn ||
      !(await saveOneOffEdits(this.editor.value)) ||
      this.state.value !== state
    ) {
      return;
    }
    try {
      // The profile is written in its turn among the profiles' syncs, which commit it when profiles are kept on GitHub.
      await this.#writeProfile(async () => {
        if (this.state.value === state) {
          await saveStagedEdits(file);
        }
      });
    } catch (error) {
      // Said only on the edits it is about: the apply may have been left or discarded while the turn ran.
      if (this.state.value === state) {
        this.editError.value = cleaned(messageOf(error), file);
      }
    }
    if (this.state.value === state) {
      await this.editor.value?.load();
    }
  }

  async #edit(repository: string, file: string, current: () => boolean, justImported = false): Promise<ApplyState> {
    const open = this.editor.value;
    if (open?.startsFromGitHub === true) {
      let problem: string | undefined;
      if (this.#existingSettingsAreOutOfDate) {
        try {
          await this.#readExistingSettings(repository, file, open);
        } catch (error) {
          if (isSignedOut(error)) {
            throw error;
          }
          // Every review reads again, and an edit that stands in the way of that can only be undone here.
          problem = `${repository} couldn't be read again, so these edits are from before the apply, which may have written some of them. ${cleaned(messageOf(error), file)}`;
        }
      }
      return current() ? this.#openOn(open, repository, problem) : { kind: 'idle' };
    }
    const staged = await resolveStagedApply(file);
    const editor = editorOfOneOffEdits(file, justImported, () => this.#ownerTypeOf(repository));
    await editor.load();
    if (!current()) {
      return { kind: 'idle' };
    }
    this.editor.value = editor;
    this.#turnOffWhatTheInstallationLacks(editor, repository);
    this.editError.value = undefined;
    const ownSettings = ownSettingsFilesOf(this.#assignments, repository);
    return {
      kind: 'editing',
      repository,
      profileNames: shownNamesOf(this.#assignments, staged.profiles),
      fromProfile: staged.profiles.length > 0,
      startsFromGitHub: false,
      offersOwnership: staged.profiles.length > 0 || this.#startedWithOwnership,
      hasProfileToSaveTo: staged.profiles.some(
        (profile) =>
          !ownSettings.includes(profile) && !this.#assignments.isVariable(this.#assignments.pathOf(profile) ?? profile),
      ),
      builtIn: staged.profiles.some(isBuiltIn),
      leftOut: staged.exclude,
      authoritative: staged.authoritative,
    };
  }

  /**
   * The editor opens without waiting for this. Until it ends, or if it fails,
   * the edits are only checked at review, as they are for any repository.
   */
  #turnOffWhatTheInstallationLacks(editor: ProfileEditor, repository: string): void {
    const known = this.#lastAppAccessRead;
    if (known?.repository === repository) {
      editor.useInstallation(known.app);
      return;
    }
    readAccess(this.#github, parseRepo(repository)).then(
      (access) => {
        if (this.editor.value === editor) {
          this.#lastAppAccessRead = { repository, app: access.app };
          editor.useInstallation(access.app);
        }
      },
      (error: unknown) => {
        if (isSignedOut(error)) {
          this.#onSignedOut();
        }
      },
    );
  }

  /** The profile keeps the change either way. */
  async leaveOut(key: string, out: boolean): Promise<void> {
    const state = this.state.value;
    if (state.kind === 'editing' && !out) {
      // Put back from the edits, where what is left out can't be edited: the edits stay open, with the value back.
      if ((await saveOneOffEdits(this.editor.value)) && this.state.value === state) {
        await this.#work(state, 'reviewing', async (current, file) => {
          await editStagedApply(file, [{ exclude: key, excluded: false }]);
          return this.#edit(state.repository, file, current);
        });
      }
      return;
    }
    if (state.kind === 'reviewed') {
      await this.#work(state, 'reviewing', async (_current, file) => {
        await editStagedApply(file, [{ exclude: key, excluded: out }]);
        return this.#review(state.repository, file, undefined);
      });
    }
  }

  /** Takes the secret out of an apply that changes what the repository has: one there stays as it is, and a new one isn't made. */
  async leaveSecretAsItIs(place: SecretPlace): Promise<void> {
    const state = this.state.value;
    const editor = this.editor.value;
    if (state.kind !== 'reviewed' || editor?.startsFromGitHub !== true) {
      return;
    }
    this.secretValues.forget(place);
    const secretGroups = state.secretGroups
      .map((group) => ({ ...group, secrets: group.secrets.filter((secret) => !isSameSecret(place, secret)) }))
      .filter(({ secrets }) => secrets.length > 0);
    this.state.value = { ...state, secretGroups };
    editor.setSecretToReplace(place, false);
    await editor.takeOutNewSecret(place);
  }

  /** An apply of settings alone, with no profile, goes without them. */
  #ownSettingsChanged(repository: string): boolean {
    return this.#profileFiles.length > 0 && ownSettingsDifferFrom(this.#assignments, repository, this.#profileFiles);
  }

  /** Starting puts the apply before it away, and what was typed for its secrets still counts for this one. */
  async #startAgain(repository: string, profiles: readonly string[], notice?: string): Promise<void> {
    const typed = new SecretValues();
    typed.takeFrom(this.secretValues);
    const started = this.#start(repository, profiles, notice !== undefined, undefined, undefined, undefined, notice);
    this.secretValues.takeFrom(typed);
    await started;
  }

  async reviewAgain(): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'reviewed' && state.kind !== 'failed') {
      return;
    }
    if (this.#appliesWholeAssignment && this.#assignmentKey !== assignmentKey(this.#assignments, state.repository)) {
      await this.#startAgain(
        state.repository,
        this.#assignments.profilesOf(state.repository).map((path) => this.#assignments.fileOf(path)),
        startedOver("The repository's profiles, variables or ownership"),
      );
      return;
    }
    if (!this.#appliesWholeAssignment && this.#ownSettingsChanged(state.repository)) {
      const profiles = this.#profileFiles.filter(
        (profile) => repositoryOfOwnSettingsPath(this.#assignments.pathOf(profile) ?? '') === undefined,
      );
      await this.#startAgain(
        state.repository,
        withOwnSettings(this.#assignments, state.repository, profiles),
        startedOver("The repository's own settings"),
      );
      return;
    }
    if (state.kind === 'failed' && !state.hasEditsToGoBackTo) {
      if (this.#startedFromGitHub) {
        await this.startWithoutProfile(state.repository);
        return;
      }
      await this.#startAgain(state.repository, this.#profileFiles);
      return;
    }
    await this.#work(state, 'reviewing', (current, file) => this.#reviewFrom(state.repository, file, current));
  }

  /**
   * The reviewed plan is queued, and the page waits for it. The engine plans
   * again first and writes only when that gives the same changes, so a
   * repository that changed since the review gets nothing written and a fresh
   * review. A change GitHub refuses partway leaves the ones before it written,
   * and the review that follows shows what is left. A plan with no changes
   * writes nothing, and records the profiles as applied.
   */
  async apply(): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'reviewed' || !(this.canApply.value || this.canRecordWithoutChanges.value)) {
      return;
    }
    // Made before the page leaves the review, which is what tells the secrets to set.
    const request = this.#request(state);
    this.#leftWhileApplying = false;
    this.#existingSettingsAreOutOfDate = true;
    await this.#work(state, 'applying', async (current, file) => {
      try {
        const written = await this.#queue.add(request, this);
        await rm(dirname(file), { recursive: true, force: true });
        return {
          kind: 'applied',
          repository: state.repository,
          profileNames: state.profileNames,
          changes: written.applied.length,
        };
      } catch (error) {
        // A page that is gone reviews nothing again: the queue keeps what went wrong.
        if (!current() || this.#leftWhileApplying) {
          throw error;
        }
        if (error instanceof SecretsNotSetError) {
          this.#secretsSetSinceRead = request.secrets.secrets.filter(
            (secret) => !error.secretsNotSet.some((place) => isSameSecret(place, secret)),
          );
        }
        if (error instanceof StalePlanError) {
          return this.#reviewFrom(state.repository, file, current, {
            whatHappened: `${state.repository} changed since you reviewed this apply, so nothing was written.`,
            whatTheReviewShows: 'This is what it needs now.',
          });
        }
        const partly =
          error instanceof ApplyError
            ? partlyWritten(error)
            : error instanceof SecretsNotSetError
              ? [changesWritten(error.changes), error.message].join(' ').trim()
              : undefined;
        if (partly === undefined) {
          throw error;
        }
        try {
          return await this.#reviewFrom(state.repository, file, current, {
            whatHappened: partly,
            whatTheReviewShows: 'This is what is left.',
          });
        } catch (again) {
          if (isSignedOut(again)) {
            throw again;
          }
          // What was written is said even when what is left can't be read.
          throw new Error([partly, `What is left couldn't be read: ${messageOf(again)}`].join(' '), { cause: again });
        }
      }
    });
  }

  #request(state: Reviewed & Target) {
    const [added, ...ownSettings] = state.appliedVersions;
    const record: AssignmentRecord | undefined =
      state.assignment.kind === 'own' && state.assignment.recordsVersions
        ? { kind: 'applied', versions: [...state.appliedVersions], notify: true }
        : state.assignment.kind === 'add' && this.addToRepositoryProfiles.peek() && added !== undefined
          ? {
              kind: 'added',
              profile: added.profile,
              version: state.assignment.recordsVersions ? added.version : undefined,
              ownSettings,
              notify: true,
            }
          : undefined;
    return {
      repository: state.repository,
      profileName: state.profileNames.join(', '),
      plan: state.plan,
      assignmentKey: state.assignmentKey,
      record,
      secrets: { secrets: this.secretsToSet.peek(), values: this.secretValues },
    };
  }

  /**
   * Makes way for another apply. One that is queued is let go: it stays in the
   * queue, which says how it ends, and its files stay until the queue has told
   * this page so.
   */
  async #moveOn(): Promise<void> {
    if (this.state.value.kind !== 'applying') {
      await this.close();
      return;
    }
    this.#forget();
    this.#queue.letGo(this);
  }

  /** Leaving discards the pending apply, but a write already under way finishes. */
  async close(): Promise<void> {
    if (this.state.value.kind === 'applying') {
      this.#leftWhileApplying = true;
      this.secretValues.forgetAll();
      return;
    }
    const file = this.#forget();
    if (file !== undefined) {
      await rm(dirname(file), { recursive: true, force: true });
    }
  }

  /** Ends the work under way and empties the page. Says which file held the apply, for whoever discards it. */
  #forget(): string | undefined {
    this.#turn += 1;
    const file = this.#file;
    this.#file = undefined;
    this.editor.value = undefined;
    this.editError.value = undefined;
    this.imported.value = undefined;
    this.secretValues.forgetAll();
    this.#listedSecrets = [];
    this.#lastAppAccessRead = undefined;
    this.state.value = { kind: 'idle' };
    return file;
  }

  async #review(repository: string, file: string, notice: string | undefined): Promise<ReviewedState> {
    const turn = this.#turn;
    if (!this.#appliesWholeAssignment && file === this.#file) {
      if (this.#ownSettingsChanged(repository)) {
        throw new Error(`The own settings of ${repository} changed since this apply started. Review again.`);
      }
      await this.#leaveToOtherProfiles(repository, file, this.#profileFiles);
    }
    const reviewedAssignment = this.#assignmentKey;
    checkAssignment(this.#assignments, repository, reviewedAssignment);
    const sourceVersions = await Promise.all(this.#profileFiles.map((profile) => profileVersion(profile)));
    const [staged, access] = await Promise.all([
      planStagedApply(this.#github, file),
      readAccess(this.#github, parseRepo(repository)),
    ]);
    if (turn === this.#turn && file === this.#file) {
      this.#lastAppAccessRead = { repository, app: access.app };
    }
    const profileNames = shownNamesOf(this.#assignments, staged.staged.profiles);
    const locks = new Map(lockChanges(access, staged.plan.changes).map((lock) => [lock.change, lock.reason]));
    const source = assignmentSource(
      this.#assignments,
      repository,
      staged.staged.profiles,
      this.#appliesWholeAssignment,
    );
    const assignment: AssignmentOffer =
      source.kind === 'none'
        ? source
        : {
            ...source,
            recordsVersions: canRecordAssignment(this.#assignments, repository, staged.staged, staged.plan),
          };
    const appliedVersions =
      assignment.kind === 'none'
        ? []
        : await reviewedProfileVersions(this.#assignments, staged.staged.profiles, sourceVersions);
    checkAssignment(this.#assignments, repository, reviewedAssignment);
    const review = reviewOfPlan(
      staged.plan,
      locks,
      staged.exclusions,
      { sources: staged.staged.sources, files: ownSettingsFilesOf(this.#assignments, repository) },
      staged.overridden,
    );
    return {
      assignment,
      appliedVersions,
      assignmentKey: reviewedAssignment,
      kind: 'reviewed',
      repository,
      profileNames,
      plan: staged.plan,
      lockedChangeCount: locks.size,
      secretGroups: secretGroupsOf(
        staged.plan,
        (secret) => secretLockReason(access, parseRepo(repository), secret),
        (secret) => this.#assignments.fillers.holds(repository, secret),
      ),
      ...review,
      // Listed in their own groups, with their fields.
      matching: review.matching.filter(({ section }) => section !== 'secrets'),
      warnings: [...review.warnings, ...missingProfileNotes(this.#assignments, repository, staged.staged.profiles)],
      leftOut: staged.staged.exclude,
      appAccess:
        access.app.status === 'not_installed'
          ? 'install'
          : access.app.status === 'installed' && access.app.settings_url !== null
            ? { settings: access.app.settings_url }
            : undefined,
      notice,
    };
  }

  /** A value typed for a secret that the profiles no longer list goes, and filler for one that has a value by now. */
  #withTypedSecrets(review: ReviewedState): ApplyState {
    const secrets = review.secretGroups.flatMap((group) => group.secrets);
    this.#listedSecrets = listedOrLeftOut(secrets, this.#listedSecrets, review.leftOut);
    this.secretValues.forgetAllBut(this.#listedSecrets);
    this.secretValues.forgetFillersOf(secrets.filter(({ state }) => state === 'set'));
    const groups = openWhereTyped(review.secretGroups, this.secretValues);
    return {
      ...review,
      secretGroups:
        this.editor.value?.startsFromGitHub === true ? groups.map((group) => ({ ...group, startsOpen: true })) : groups,
    };
  }

  /** A page that is gone can show no problem and hold no value, so the queue keeps both. */
  async #moveOnIfLeftWhileApplying(turn: number): Promise<void> {
    if (turn === this.#turn && this.#leftWhileApplying) {
      await this.#moveOn();
    }
  }

  /** One piece of work counts at a time. */
  async #work(
    { repository, profileNames }: Target,
    kind: 'reading' | 'reviewing' | 'applying',
    work: (current: () => boolean, file: string) => Promise<ApplyState>,
  ): Promise<void> {
    const file = this.#file;
    if (file === undefined) {
      return;
    }
    const turn = (this.#turn += 1);
    this.state.value = { kind, repository, profileNames };
    try {
      const next = await work(() => turn === this.#turn, file);
      if (kind === 'applying' && next.kind !== 'applied') {
        await this.#moveOnIfLeftWhileApplying(turn);
      }
      if (turn === this.#turn) {
        this.#queue.giveBackSecretValues(this, () => this.secretValues);
        this.state.value = next.kind === 'reviewed' ? this.#withTypedSecrets(next) : next;
        if (next.kind === 'applied') {
          this.secretValues.forgetAll();
        }
        if (kind === 'applying') {
          const shown = this.#queue.shownBy(this);
          if (next.kind === 'applied') {
            this.#onApplied();
          }
          await shown;
        }
      }
    } catch (error) {
      // The page goes with the sign-in, so what is left is the queue's to say.
      this.#leftWhileApplying ||= kind === 'applying' && isSignedOut(error);
      const message = failureMessage(error, this.#onSignedOut);
      const hasEditsToGoBackTo = this.editor.value?.startsFromGitHub === true || (await succeeds(stat(file)));
      if (kind === 'applying') {
        await this.#moveOnIfLeftWhileApplying(turn);
      }
      if (turn === this.#turn) {
        this.#queue.giveBackSecretValues(this, () => this.secretValues);
        this.state.value = {
          kind: 'failed',
          repository,
          profileNames,
          hasEditsToGoBackTo,
          message: cleaned(message, file),
        };
        if (kind === 'applying') {
          await this.#queue.shownBy(this);
        }
      }
    } finally {
      if (file !== this.#file) {
        await rm(dirname(file), { recursive: true, force: true });
      }
    }
  }
}
