import { computed, signal } from '@preact/signals';
import {
  type AppAccess,
  type AuthoritativeSection,
  ApplyError,
  createStagedApply,
  describeFailure,
  editStagedApply,
  type GitHub,
  lockChanges,
  oneTimeSettings,
  type OneTimeSettings,
  parseRepo,
  type Plan,
  planStagedApply,
  previewStagedApply,
  readAccess,
  readProfileImport,
  repositoryOfOwnSettingsPath,
  resolveStagedApply,
  saveStagedEdits,
  StalePlanError,
} from '@repotted/core';

import { mkdir, rm, stat } from '../../engine/files.js';
import { basename, dirname } from '../../engine/path.js';
import { isSignedOut } from '../account/account.js';
import { messageOf } from '../failure.js';
import { type EditorStore, ProfileEditor } from '../profile-editor/profile-editor.js';
import { builtInFolder } from '../profiles/config-protection.js';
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
  withOwnSettings,
} from '../repositories/assignment-review.js';
import { ownSettingsName, profileName, profileVersion, shownProfileName } from '../repositories/repository-profiles.js';
import { type AppliedVersion, isSameList } from '../repositories/saved-assignments.js';
import { type ApplyQueue, type AssignmentRecord, checkAssignment, pageQueue } from './apply-queue.js';
import { type ComparedProfile, type PlanReview, reviewOfPlan } from './comparison.js';

export interface Reviewed extends PlanReview {
  /** Travels with the review, so no other plan can be applied in its place. */
  readonly plan: Plan;
  readonly lockedChangeCount: number;
  /** By the keys that put each back. */
  readonly leftOut: readonly string[];
  readonly appAccess: { readonly settings: string } | 'install' | undefined;
  /** Why the last try to apply wrote nothing, or stopped partway, with what this review then shows. */
  readonly notice: string | undefined;
  readonly fromProfile: boolean;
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
  /** In the order they apply, with the repository's own settings as `ownSettingsName`. */
  readonly profileNames: readonly string[];
}

/** An apply's one-off edits are read, previewed, and written as its staged apply, which holds no drafts. */
export const stagedStore: EditorStore = {
  canHoldDrafts: false,
  resolve: resolveStagedApply,
  preview: previewStagedApply,
  edit: editStagedApply,
};

export type ApplyState =
  | { readonly kind: 'idle' }
  | ({
      readonly kind: 'editing';
      readonly fromProfile: boolean;
      /** False when it starts from the repository's own settings alone, or from the repository as it is. */
      readonly hasProfileToSaveTo: boolean;
      /** Edits can't be saved to a profile built into Repotted. */
      readonly builtIn: boolean;
      /** What this apply leaves out, which can't be edited here until it is put back. */
      readonly leftOut: readonly string[];
      readonly authoritative: readonly AuthoritativeSection[];
    } & Target)
  | ({ readonly kind: 'reviewing' | 'applying' } & Target)
  | ({ readonly kind: 'failed'; readonly message: string } & Target)
  | ({ readonly kind: 'reviewed' } & Target & Reviewed)
  | ({ readonly kind: 'applied'; readonly changes: number } & Target);

/** A message with its files by their names, not by where the browser keeps them. */
function cleaned(message: string, file: string): string {
  return message
    .replaceAll(file, 'this apply')
    .replaceAll(/\/profiles\/(?:browser\/|github\/[^/]+\/[^/]+\/@[^/]+\/)?/gu, '')
    .replaceAll(`${builtInFolder}/`, '');
}

function profileNamesOfApply(
  assignments: ProfileAssignments,
  repository: string,
  profiles: readonly string[],
): readonly string[] {
  const ownSettings = ownSettingsFilesOf(assignments, repository);
  return profiles.map((profile) =>
    ownSettings.includes(profile)
      ? ownSettingsName
      : shownProfileName(assignments.pathOf(profile) ?? basename(profile)),
  );
}

/** Whether leaving a page in this state would discard one-off edits with its apply, saved to it or not. */
export function holdsOneOffEdits(kind: ApplyState['kind'], editor: ProfileEditor | undefined): boolean {
  return (
    kind !== 'idle' &&
    kind !== 'applying' &&
    kind !== 'applied' &&
    editor !== undefined &&
    (editor.dirty.value || editor.setsAnything.value)
  );
}

/** Saves one-off edits that aren't saved to their apply, and says whether nothing is left unsaved. */
export async function saveOneOffEdits(editor: ProfileEditor | undefined): Promise<boolean> {
  if (editor === undefined || !editor.dirty.value) {
    return true;
  }
  if (!editor.canSave.value) {
    return false;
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
  readonly editError = signal<string | undefined>(undefined);
  /** For an apply of a profile the repository doesn't use: whether applying adds it to the repository's profiles. */
  readonly addToRepositoryProfiles = signal(true);
  /** The file a one-time apply's edits came from, while the apply lasts. */
  readonly imported = signal<ImportedEdits | undefined>(undefined);

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  #lastAppAccessRead: { readonly repository: string; readonly app: AppAccess } | undefined;
  #profiles: readonly ComparedProfile[] = [];
  #assignmentKey: string | undefined;
  /** Whether it applies all of the repository's profiles, with its saved ownership. */
  #appliesWholeAssignment = false;
  #file: string | undefined;
  /** Counts what the state can go out of date by, so work that lands late changes nothing. */
  #turn = 0;

  readonly #writeProfile: (work: () => Promise<void>) => Promise<void>;
  readonly #assignments: ProfileAssignments;
  readonly #queue: ApplyQueue;
  readonly #onApplied: () => void;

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

  readonly counts = computed(() => {
    const state = this.state.value;
    return state.kind === 'reviewed'
      ? { changes: state.plan.changes.length, locked: state.lockedChangeCount }
      : { changes: 0, locked: 0 };
  });

  /**
   * Not while GitHub would refuse a change, since the apply would stop there
   * and leave the changes after it unwritten.
   */
  readonly canApply = computed(
    () => this.state.value.kind === 'reviewed' && this.counts.value.changes > 0 && this.counts.value.locked === 0,
  );

  readonly canRecordWithoutChanges = computed(() => {
    const state = this.state.value;
    return (
      state.kind === 'reviewed' &&
      this.counts.value.changes === 0 &&
      ((state.assignment.kind === 'own' && state.assignment.recordsVersions) ||
        (state.assignment.kind === 'add' && state.assignment.recordsVersions && this.addToRepositoryProfiles.value))
    );
  });

  async start(repository: string, profile: ComparedProfile): Promise<void> {
    await this.startFromProfiles(repository, [profile]);
  }

  /** The profiles apply in order, later ones overriding earlier ones. */
  async startFromProfiles(
    repository: string,
    profiles: readonly ComparedProfile[],
    authoritative?: readonly AuthoritativeSection[],
  ): Promise<void> {
    if (profiles.length === 0 && (authoritative ?? this.#assignments.authoritativeOf(repository)).length === 0) {
      return;
    }
    await this.#start(repository, withOwnSettings(this.#assignments, repository, profiles), false, authoritative);
  }

  async startReview(
    repository: string,
    profiles: readonly ComparedProfile[],
    authoritative?: readonly AuthoritativeSection[],
  ): Promise<void> {
    if (profiles.length > 0 || (authoritative ?? this.#assignments.authoritativeOf(repository)).length > 0) {
      await this.#start(repository, withOwnSettings(this.#assignments, repository, profiles), true, authoritative);
    }
  }

  async startWithoutProfile(repository: string): Promise<void> {
    await this.#start(repository, [], false, []);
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
    profiles: readonly ComparedProfile[],
    review = false,
    authoritative?: readonly AuthoritativeSection[],
    edits: Readonly<Record<string, unknown>> = {},
    imported?: ImportedEdits,
    notice?: string,
  ): Promise<void> {
    const closing = this.#moveOn();
    this.imported.value = imported;
    this.#profiles = profiles;
    const usesAssignment =
      authoritative === undefined &&
      isSameList(
        profiles.map((profile) => this.#assignments.pathOf(profile.file) ?? profile.file),
        this.#assignments.profilesOf(repository),
      );
    this.#appliesWholeAssignment = usesAssignment;
    this.#assignmentKey = usesAssignment ? assignmentKey(this.#assignments, repository) : undefined;
    const owned = authoritative ?? (usesAssignment ? this.#assignments.authoritativeOf(repository) : []);
    const file = `/apply/${crypto.randomUUID()}/apply.yaml`;
    this.#file = file;
    this.addToRepositoryProfiles.value = true;
    const profileNames = profileNamesOfApply(
      this.#assignments,
      repository,
      profiles.map((profile) => profile.file),
    );
    await this.#work({ repository, profileNames }, 'reviewing', async (current) => {
      await closing;
      if (profiles.length > 0) {
        refuseUnreadableOwnSettings(this.#assignments, repository);
      }
      await mkdir(dirname(file), { recursive: true });
      try {
        await createStagedApply(
          file,
          repository,
          profiles.map((profile) => profile.file),
          owned,
          edits,
        );
        if (!usesAssignment) {
          await this.#leaveToOtherProfiles(repository, file, profiles);
        }
      } catch (error) {
        await rm(dirname(file), { recursive: true, force: true });
        throw error;
      }
      return review ? this.#review(repository, file, notice) : this.#edit(repository, file, current);
    });
  }

  /** By the profiles the repository uses now, which can change while the apply is open. */
  async #leaveToOtherProfiles(repository: string, file: string, profiles: readonly ComparedProfile[]): Promise<void> {
    const assignedProfiles = assignedProfilesAround(
      this.#assignments,
      repository,
      profiles.map((profile) => profile.file),
    );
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
    await this.#work(state, 'reviewing', (_current, file) => this.#review(state.repository, file, undefined));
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
    if (state.kind === 'reviewed' || state.kind === 'failed') {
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

  async #edit(repository: string, file: string, current: () => boolean): Promise<ApplyState> {
    const staged = await resolveStagedApply(file);
    const editor = new ProfileEditor(file, undefined, stagedStore);
    await editor.load();
    if (!current()) {
      return { kind: 'idle' };
    }
    this.editor.value = editor;
    const known = this.#lastAppAccessRead;
    if (known?.repository === repository) {
      editor.useInstallation(known.app);
    } else {
      this.#turnOffWhatTheInstallationLacks(editor, repository);
    }
    this.editError.value = undefined;
    const ownSettings = ownSettingsFilesOf(this.#assignments, repository);
    return {
      kind: 'editing',
      repository,
      profileNames: profileNamesOfApply(this.#assignments, repository, staged.profiles),
      fromProfile: staged.profiles.length > 0,
      hasProfileToSaveTo: staged.profiles.some((profile) => !ownSettings.includes(profile)),
      builtIn: staged.profiles.some((profile) => profile.startsWith(`${builtInFolder}/`)),
      leftOut: staged.exclude,
      authoritative: staged.authoritative,
    };
  }

  /**
   * The editor opens without waiting for this. Until it ends, or if it fails,
   * the edits are only checked at review, as they are for any repository.
   */
  #turnOffWhatTheInstallationLacks(editor: ProfileEditor, repository: string): void {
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

  /** An apply of settings alone, with no profile, goes without them. */
  #ownSettingsChanged(repository: string): boolean {
    const files = this.#profiles.map((profile) => profile.file);
    return files.length > 0 && ownSettingsDifferFrom(this.#assignments, repository, files);
  }

  async reviewAgain(): Promise<void> {
    const state = this.state.value;
    const file = this.#file;
    if ((state.kind !== 'reviewed' && state.kind !== 'failed') || file === undefined) {
      return;
    }
    if (this.#appliesWholeAssignment && this.#assignmentKey !== assignmentKey(this.#assignments, state.repository)) {
      await this.#start(
        state.repository,
        this.#assignments.profilesOf(state.repository).map((path) => ({
          file: this.#assignments.fileOf(path),
          name: profileName(path),
        })),
        true,
      );
      return;
    }
    if (!this.#appliesWholeAssignment && this.#ownSettingsChanged(state.repository)) {
      const profiles = this.#profiles.filter(
        ({ file: profile }) => repositoryOfOwnSettingsPath(this.#assignments.pathOf(profile) ?? '') === undefined,
      );
      await this.#start(
        state.repository,
        withOwnSettings(this.#assignments, state.repository, profiles),
        true,
        undefined,
        undefined,
        undefined,
        "The repository's own settings changed, so this apply started over. What you had left out or edited is back as the profiles have it.",
      );
      return;
    }
    if (state.kind === 'failed') {
      const exists = await stat(file).then(
        () => true,
        () => false,
      );
      if (this.state.value !== state) {
        return;
      }
      if (!exists) {
        await this.#start(state.repository, this.#profiles);
        return;
      }
    }
    await this.#work(state, 'reviewing', (_current, currentFile) =>
      this.#review(state.repository, currentFile, undefined),
    );
  }

  /**
   * The reviewed plan is queued, and the page waits for it. The engine plans
   * again first and writes only when that gives the same changes, so a
   * repository that changed since the review gets nothing written and a fresh
   * review. A change GitHub refuses partway leaves the ones before it written,
   * and the review that follows shows what is left.
   */
  async apply(): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'reviewed' || !this.canApply.value) {
      return;
    }
    const { plan } = state;
    // The plan is the shown review's own. This only guards the invariant that a review is of its own repository.
    if (plan.repository.toLowerCase() !== state.repository.toLowerCase()) {
      return;
    }
    await this.#work(state, 'applying', async (current, file) => {
      try {
        const written = await this.#queue.add(this.#request(state, plan), this);
        await rm(dirname(file), { recursive: true, force: true });
        return {
          kind: 'applied',
          repository: state.repository,
          profileNames: state.profileNames,
          changes: written.applied.length,
        };
      } catch (error) {
        // A page that moved on reviews nothing again: the queue keeps what went wrong.
        if (!current()) {
          throw error;
        }
        if (error instanceof StalePlanError) {
          return this.#review(
            state.repository,
            file,
            `${state.repository} changed since you reviewed this apply, so nothing was written. This is what it needs now.`,
          );
        }
        if (error instanceof ApplyError) {
          const partly = `${describeFailure(error)} ${error.applied.length === 1 ? 'The 1 change before it stays' : `The ${error.applied.length} changes before it stay`} written, and nothing after it was.`;
          try {
            return await this.#review(state.repository, file, `${partly} This is what is left.`);
          } catch (again) {
            // What was written is said even when what is left can't be read.
            throw new Error(`${partly} What is left couldn't be read: ${messageOf(again)}`, { cause: again });
          }
        }
        throw error;
      }
    });
  }

  async recordWithoutChanges(): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'reviewed' || !this.canRecordWithoutChanges.value) {
      return;
    }
    await this.#work(state, 'applying', async (current, file) => {
      try {
        await this.#queue.add(this.#request(state, state.plan), this);
      } catch (error) {
        if (current() && error instanceof StalePlanError) {
          return this.#review(
            state.repository,
            file,
            'The repository or sources changed since review. Review the current changes.',
          );
        }
        throw error;
      }
      await rm(dirname(file), { recursive: true, force: true });
      return { kind: 'applied', repository: state.repository, profileNames: state.profileNames, changes: 0 };
    });
  }

  #request(state: Reviewed & Target, plan: Plan) {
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
      plan,
      assignmentKey: state.assignmentKey,
      record,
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
    this.#lastAppAccessRead = undefined;
    this.state.value = { kind: 'idle' };
    return file;
  }

  async #review(repository: string, file: string, notice: string | undefined): Promise<ApplyState> {
    const turn = this.#turn;
    if (!this.#appliesWholeAssignment && file === this.#file) {
      if (this.#ownSettingsChanged(repository)) {
        throw new Error(`The own settings of ${repository} changed since this apply started. Review again.`);
      }
      await this.#leaveToOtherProfiles(repository, file, this.#profiles);
    }
    const reviewedAssignment = this.#assignmentKey;
    checkAssignment(this.#assignments, repository, reviewedAssignment);
    const sourceVersions = await Promise.all(this.#profiles.map((source) => profileVersion(source.file)));
    const [staged, access] = await Promise.all([
      planStagedApply(this.#github, file),
      readAccess(this.#github, parseRepo(repository)),
    ]);
    if (turn === this.#turn && file === this.#file) {
      this.#lastAppAccessRead = { repository, app: access.app };
    }
    const profileNames = profileNamesOfApply(this.#assignments, repository, staged.staged.profiles);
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
      ...review,
      warnings: [...review.warnings, ...missingProfileNotes(this.#assignments, repository, staged.staged.profiles)],
      fromProfile: staged.staged.profiles.length > 0,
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

  /** One piece of work counts at a time. */
  async #work(
    { repository, profileNames }: Target,
    kind: 'reviewing' | 'applying',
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
      if (turn === this.#turn) {
        this.state.value = next;
        if (kind === 'applying') {
          const shown = this.#queue.shownBy(this);
          if (next.kind === 'applied') {
            this.#onApplied();
          }
          await shown;
        }
      }
    } catch (error) {
      if (isSignedOut(error)) {
        this.#onSignedOut();
      }
      if (turn === this.#turn) {
        this.state.value = { kind: 'failed', repository, profileNames, message: cleaned(messageOf(error), file) };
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
