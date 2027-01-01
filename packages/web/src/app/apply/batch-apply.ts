import { computed, signal } from '@preact/signals';
import {
  ApplyError,
  type AuthoritativeSection,
  type Batch,
  type BatchPlan,
  copyEditsEverywhere,
  createBatch,
  createStagedApply,
  discardBatchMember,
  editEverywhere,
  editStagedApply,
  type GitHub,
  isBatch,
  leaveOut,
  oneTimeSettings,
  type OneTimeSettings,
  type OwnerType,
  parseRepo,
  planBatch,
  readBatch,
  readProfileImport,
  resolveStagedApply,
  secretLockReason,
  StalePlanError,
} from '@repotted/core';

import { mkdir, rm } from '../../engine/files.js';
import { dirname } from '../../engine/path.js';
import { counted } from '../counted.js';
import { failureMessage, messageOf } from '../failure.js';
import type { ProfileEditor } from '../profile-editor/profile-editor.js';
import {
  assignedProfilesAround,
  assignmentKey,
  assignmentSource,
  canRecordAssignment,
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
import { profileName, profileVersion } from '../repositories/repository-profiles.js';
import type { AppliedVersion } from '../repositories/saved-assignments.js';
import { type ApplyQueue, type AssignmentRecord, pageQueue, partlyWritten } from './apply-queue.js';
import {
  holdsOneOffEdits,
  type ImportedEdits,
  type ImportStart,
  saveOneOffEdits,
  editorOfOneOffEdits,
  withoutProfileFolders,
} from './apply.js';
import { BatchSecrets } from './batch-secrets.js';
import { type ComparedProfile, exclusionLabel, type PlanReview, reviewOfPlan } from './comparison.js';
import { SecretsNotSetError } from './queued-secrets.js';
import { type ReviewedSecret, secretGroupsOf } from './secret-groups.js';
import { fillersInWords, SecretValues } from './secret-values.js';

export interface BatchMemberView extends PlanReview {
  readonly repository: string;
  readonly profiles: readonly string[];
  readonly authoritative: readonly AuthoritativeSection[];
  readonly status: 'changes' | 'in-line' | 'needs-access' | 'failed' | 'left-out';
  readonly changes: number;
  readonly comparisonFailureMessage: string | undefined;
  readonly leftOut: readonly string[];
  /** Undefined when it isn't known which ones its profiles list, as for one left out or not compared. */
  readonly secrets: readonly ReviewedSecret[] | undefined;
}

/** `key` leaves the change out everywhere; `repositories` names those whose plans include it. */
export interface BatchChange {
  readonly key: string;
  readonly label: string;
  readonly repositories: readonly string[];
}

interface Named {
  readonly profileName: string;
}

export type BatchState =
  | { readonly kind: 'idle' }
  | ({
      readonly kind: 'editing';
      readonly repositories: readonly string[];
    } & Named)
  | ({
      readonly kind: 'reviewing';
      /** The review this one replaces, which stays in view while it runs; none on the first. */
      readonly members: readonly BatchMemberView[];
    } & Named)
  | ({
      readonly kind: 'failed';
      readonly message: string;
      readonly hasBatchToReviewAgain: boolean;
    } & Named)
  | ({
      readonly kind: 'reviewed';
      /** Travels with the review, so no other plan can be applied in its place. */
      readonly plan: BatchPlan;
      readonly members: readonly BatchMemberView[];
      /** What a change everywhere couldn't do in some repository, as when its own edits set the value. */
      readonly refused: readonly string[];
      /** The repositories that can't be applied with the other profiles they use, each with why. */
      readonly leftOutReasons: readonly string[];
      readonly appliedVersions: ReadonlyMap<string, readonly AppliedVersion[]>;
      /**
       * By repository, the one profile its apply is of that it doesn't use yet,
       * which it can add to the end of its list. No version when the apply
       * doesn't give all the profile sets, so it counts as not applied yet.
       */
      readonly additions: ReadonlyMap<string, ProfileAddition>;
      readonly assignments: ReadonlyMap<string, string>;
    } & Named)
  | ({
      readonly kind: 'applying';
      readonly progress: BatchProgress;
      readonly results: readonly BatchResult[];
    } & Named)
  | ({
      readonly kind: 'applied';
      readonly results: readonly BatchResult[];
      readonly left: number;
      /** The repositories whose comparison failed, which the apply passed over. */
      readonly notCompared: readonly string[];
    } & Named);

/** Of the repositories the apply writes to, or of those already in line when none has changes to write. */
export interface BatchProgress {
  readonly writes: boolean;
  /** How many ended, written or not. */
  readonly finished: number;
  readonly total: number;
  /** All of those ended, while others of the batch, which have nothing to write, are still checked. */
  readonly checksTheRest: boolean;
}

export interface ProfileAddition {
  readonly profile: string;
  readonly version: string | undefined;
  readonly ownSettings: readonly AppliedVersion[];
}

export interface BatchResult {
  readonly repository: string;
  /** Written, or already in line. */
  readonly finished: boolean;
  readonly said: string;
}

function cleaned(message: string): string {
  return withoutProfileFolders(message.replaceAll(/\/apply\/[^/\s]+\/batch/gu, 'the batch'));
}

function writtenInWords(changes: number, secrets: number, fillers: number): string {
  return [
    ...(changes > 0 ? [`${counted(changes, 'change')} written.`] : []),
    ...(secrets > 0 ? [`${counted(secrets, 'secret')} set${fillersInWords(secrets, fillers)}.`] : []),
  ].join(' ');
}

function failureOf(repository: string, error: unknown): BatchResult {
  if (error instanceof StalePlanError) {
    return { repository, finished: false, said: 'Not written: the repository changed since the review.' };
  }
  if (error instanceof SecretsNotSetError) {
    return {
      repository,
      finished: false,
      said: [writtenInWords(error.changes, error.secretsSet, error.fillersSet), error.message].join(' ').trim(),
    };
  }
  return {
    repository,
    finished: false,
    said: error instanceof ApplyError ? partlyWritten(error) : cleaned(messageOf(error)),
  };
}

/** A repository with a change GitHub would refuse isn't written at all, so its secrets wait too. */
function secretsOf(member: BatchPlan['plans'][number], { fillers }: ProfileAssignments): readonly ReviewedSecret[] {
  const waits = member.locks.length > 0 ? 'Waits for access to its other changes' : undefined;
  return secretGroupsOf(
    member,
    (secret) => secretLockReason(member.access, parseRepo(member.repository), secret) ?? waits,
    (secret) => fillers.holds(member.repository, secret),
  ).flatMap(({ secrets }) => secrets);
}

function membersOf(plan: BatchPlan, assignments: ProfileAssignments): BatchMemberView[] {
  const planned = plan.plans.map((member): BatchMemberView => {
    const review = reviewOfPlan(
      member,
      new Map(member.locks.map((lock) => [lock.change, lock.reason])),
      member.exclusions,
      { files: ownSettingsFilesOf(assignments, member.repository) },
      member.overridden,
    );
    return {
      repository: member.repository,
      profiles: shownNamesOf(assignments, member.staged.profiles),
      authoritative: member.authoritative ?? [],
      status: member.locks.length > 0 ? 'needs-access' : member.changes.length === 0 ? 'in-line' : 'changes',
      changes: member.changes.length,
      comparisonFailureMessage: undefined,
      ...review,
      // Listed in a section of their own, once for all the repositories.
      matching: review.matching.filter(({ section }) => section !== 'secrets'),
      warnings: [...review.warnings, ...missingProfileNotes(assignments, member.repository, member.staged.profiles)],
      leftOut: member.staged.exclude,
      secrets: secretsOf(member, assignments),
    };
  });
  const rest = (repository: string, status: 'failed' | 'left-out', message: string | undefined): BatchMemberView => ({
    repository,
    profiles: [],
    authoritative: [],
    status,
    changes: 0,
    comparisonFailureMessage: message,
    sections: [],
    leftOut: [],
    skippedDrafts: [],
    warnings: [],
    skippedSettings: [],
    matching: [],
    desired: {},
    secrets: undefined,
  });
  return [
    ...planned,
    ...plan.failures.map((failure) => rest(failure.repository, 'failed', cleaned(failure.error.message))),
    ...plan.left_out.map((member) => rest(member.repository, 'left-out', undefined)),
  ];
}

function lostSignIn({ failures }: BatchPlan): boolean {
  return failures.some(({ error }) => error.kind === 'signed_out');
}

/** What a batch keeps of its repositories between reviews. */
interface MembersOfBatch {
  /** The repositories its apply gives all of their profiles, with their saved ownership. */
  readonly usingAllProfiles: Set<string>;
  /** By repository, the profiles and ownership its apply was made by. */
  readonly reviewedAssignments: Map<string, string>;
  /** By repository, why it can't be applied with the other profiles it uses. */
  readonly leftOutReasons: Map<string, string>;
}

function noMembers(): MembersOfBatch {
  return { usingAllProfiles: new Set(), reviewedAssignments: new Map(), leftOutReasons: new Map() };
}

/**
 * The engine's batch holds this page's review in temporary files, discarded
 * when the page is left. Nothing is
 * written to GitHub except by `apply`, which queues the plan of the review
 * that is shown, one entry for each repository; the engine plans each
 * repository again and writes nothing to one that changed.
 */
export class BatchApply {
  readonly state = signal<BatchState>({ kind: 'idle' });
  /** Only for a batch that changes settings once, without a profile: the edits each repository gets. */
  readonly editor = signal<ProfileEditor | undefined>(undefined);
  readonly holdsOneOffEdits = computed(() => holdsOneOffEdits(this.state.value.kind, this.editor.value));

  /** The file a one-time batch's edits came from, while the batch lasts. */
  readonly imported = signal<ImportedEdits | undefined>(undefined);
  /** What is typed for them is kept while the batch is: until it is queued, the batch is discarded, or the page is left. */
  readonly secrets = new BatchSecrets();

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  readonly #assignments: ProfileAssignments;
  readonly #queue: ApplyQueue;
  #ownerTypeOf: (repository: string) => OwnerType | undefined = () => undefined;
  readonly #onApplied: ((repositories: number) => void) | undefined;
  /** Its page is gone, so the queue is what can say that something wasn't written. */
  #leftWhileApplying = false;
  /** The repositories whose apply failed in the last batch that ended after its page was left. */
  readonly #failedUnseen = signal<ReadonlySet<string>>(new Set());
  /** Counts what the state can go out of date by, so work that lands late changes nothing. */
  #turn = 0;
  #folder: string | undefined;
  #members = noMembers();
  /**
   * The staged apply that holds a batch's one-off edits, beside the batch,
   * copied into every repository's own before each review.
   */
  #edits: string | undefined;

  constructor(
    github: GitHub,
    onSignedOut: () => void,
    assignments: ProfileAssignments = noAssignments,
    onApplied?: (repositories: number) => void,
    queue: ApplyQueue = pageQueue(github, onSignedOut, assignments),
  ) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
    this.#assignments = assignments;
    this.#onApplied = onApplied;
    this.#queue = queue;
  }

  /** Until told, nobody knows what owns a repository, and the edits offer what any owner has. */
  tellOwnerTypesBy(ownerTypeOf: (repository: string) => OwnerType | undefined): void {
    this.#ownerTypeOf = ownerTypeOf;
  }

  /** Those with a change or a secret to write, and no change GitHub would refuse. */
  readonly ready = computed(() => {
    const state = this.state.value;
    return state.kind === 'reviewed'
      ? state.members.filter(
          (member) =>
            member.status === 'changes' ||
            (member.status === 'in-line' && this.secrets.toSetIn(member.repository).length > 0),
        )
      : [];
  });

  /** The last batch ended after its page was left, and the queue still says what wasn't written. */
  readonly leftProblemsToQueue = computed(() =>
    this.#queue.applies.value.some(
      ({ repository, message }) => message !== undefined && this.#failedUnseen.value.has(repository),
    ),
  );

  /** Not while GitHub would refuse a value for its size. */
  readonly canApply = computed(() => this.ready.value.length > 0 && !this.secrets.hasProblem.value);

  /** Deselected, an apply of one profile is a one-time apply: the repositories keep no record of it. */
  readonly addToRepositoryProfiles = signal(true);

  /** The profile the repositories can add to their lists, by name; none when no repository can. */
  readonly addOffer = computed(() => {
    const state = this.state.value;
    const [first] = state.kind === 'reviewed' ? state.additions.values() : [];
    return first === undefined ? undefined : profileName(first.profile);
  });

  readonly canRecordWithoutChanges = computed(() => {
    const state = this.state.value;
    return (
      state.kind === 'reviewed' &&
      this.ready.value.length === 0 &&
      state.members.some(
        (member) =>
          member.status === 'in-line' &&
          (state.appliedVersions.has(member.repository) ||
            (state.additions.get(member.repository)?.version !== undefined && this.addToRepositoryProfiles.value)),
      )
    );
  });

  /** The repositories as last reviewed, which stay in view while they are reviewed again. */
  readonly members = computed((): readonly BatchMemberView[] => {
    const state = this.state.value;
    return state.kind === 'reviewed' || state.kind === 'reviewing' ? state.members : [];
  });

  readonly changes = computed((): BatchChange[] => {
    const found = new Map<string, string[]>();
    for (const member of this.members.value) {
      const keys = new Set(member.sections.flatMap((section) => section.rows.flatMap((row) => row.leaveOut ?? [])));
      for (const key of keys) {
        found.set(key, [...(found.get(key) ?? []), member.repository]);
      }
    }
    return [...found].map(([key, repositories]) => ({ key, label: exclusionLabel(key), repositories }));
  });

  readonly leftOut = computed(() => [...new Set(this.members.value.flatMap((member) => member.leftOut))]);

  async start(repositories: readonly string[], profile: ComparedProfile): Promise<void> {
    await this.#start(
      profile.name,
      [profile.file],
      repositories.map((repository) => ({
        repository,
        profiles: withOwnSettings(this.#assignments, repository, [profile.file]),
      })),
    );
  }

  async startFromProfiles(
    repositories: readonly { readonly repository: string; readonly files: readonly string[] }[],
  ): Promise<void> {
    await this.#start(
      '',
      [],
      repositories.map(({ repository, files }) => ({
        repository,
        profiles: files,
        authoritative: this.#assignments.authoritativeOf(repository),
      })),
    );
  }

  /**
   * Each repository starts from what it has, and every one gets the same
   * one-off edits, which open first. Nothing is recorded on the repositories.
   */
  async startWithoutProfile(
    repositories: readonly string[],
    editsToStart: Readonly<Record<string, unknown>> = {},
    imported?: ImportedEdits,
  ): Promise<void> {
    const [first] = repositories;
    if (first === undefined) {
      return;
    }
    const closing = this.#moveOn();
    this.imported.value = imported;
    this.addToRepositoryProfiles.value = true;
    this.#members = noMembers();
    const folder = `/apply/${crypto.randomUUID()}/batch`;
    const edits = `${dirname(folder)}/edits.yaml`;
    this.#folder = folder;
    this.#edits = edits;
    await this.#work('', [], async (_folder, current) => {
      await closing;
      const batch = await createBatch(folder, { profiles: [], repositories });
      await mkdir(dirname(edits), { recursive: true });
      // Only the edits are read from it: it is never planned, so the repository it names is any of the batch's.
      await createStagedApply(edits, first, [], [], editsToStart);
      const editor = editorOfOneOffEdits(edits, imported !== undefined, () => this.#ownerTypeOfEvery());
      await editor.load();
      if (!current()) {
        return { kind: 'idle' };
      }
      this.editor.value = editor;
      return { kind: 'editing', profileName: '', repositories: batch.members.map((member) => member.repository) };
    });
  }

  /**
   * A one-time batch whose edits are what the file sets, opened on them.
   * Nothing is saved to the profiles. Says why when the file can't be
   * applied, and then no batch starts.
   */
  async startFromImport(repositories: readonly string[], fileName: string, text: string): Promise<ImportStart> {
    let read: OneTimeSettings;
    try {
      read = oneTimeSettings(readProfileImport(text));
    } catch (error) {
      return { kind: 'refused', problem: messageOf(error) };
    }
    const imported = { file: fileName, leftOutDrafts: read.leftOutDrafts };
    await this.startWithoutProfile(repositories, read.settings, imported);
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

  /**
   * Edits that aren't saved are saved first, and then copied into every
   * repository's apply. It stays on the edits while one isn't valid.
   */
  async review(): Promise<void> {
    const state = this.state.value;
    const edits = this.#edits;
    // The page may have moved on while the edits were saved, and then there is nothing here to review.
    if (
      state.kind !== 'editing' ||
      edits === undefined ||
      !(await saveOneOffEdits(this.editor.value)) ||
      this.state.value !== state
    ) {
      return;
    }
    await this.#work(state.profileName, [], async (folder) => {
      const { refused } = await copyEditsEverywhere(folder, edits);
      // One that kept other edits would be applied with them, so it waits, left out, until it is put back.
      if (refused.length > 0) {
        await leaveOut(
          folder,
          refused.map((item) => item.repository),
          true,
        );
      }
      return this.#review(
        folder,
        refused.map((item) => `${item.repository}: ${cleaned(item.message)}`),
      );
    });
  }

  /** Undefined when they have different ones, since a batch's edits are for all of its repositories. */
  #ownerTypeOfEvery(): OwnerType | undefined {
    const state = this.state.value;
    const [first, ...others] = new Set(
      state.kind === 'editing' ? state.repositories.map((repository) => this.#ownerTypeOf(repository)) : [],
    );
    return others.length === 0 ? first : undefined;
  }

  /** For a batch that changes settings once, as long as it holds repositories. */
  readonly canEdit = computed(() => this.editor.value !== undefined && this.canReviewAgain.value);

  async backToEdits(): Promise<void> {
    const state = this.state.value;
    if (this.canEdit.value && 'profileName' in state) {
      await this.#work(state.profileName, [], async (folder) => ({
        kind: 'editing',
        profileName: state.profileName,
        repositories: (await readBatch(folder)).members.map((member) => member.repository),
      }));
    }
  }

  async #start(
    profileName: string,
    profiles: readonly string[],
    repositories: readonly {
      readonly repository: string;
      readonly profiles: readonly string[];
      /** Given with the whole assignment, which the review then holds to. */
      readonly authoritative?: readonly AuthoritativeSection[];
    }[],
  ): Promise<void> {
    if (repositories.length === 0) {
      return;
    }
    const closing = this.#moveOn();
    this.addToRepositoryProfiles.value = true;
    this.#members = noMembers();
    for (const input of repositories) {
      if (input.authoritative !== undefined) {
        this.#members.usingAllProfiles.add(input.repository);
        this.#members.reviewedAssignments.set(input.repository, assignmentKey(this.#assignments, input.repository));
      }
    }
    this.#folder = `/apply/${crypto.randomUUID()}/batch`;
    await this.#work(profileName, [], async (folder) => {
      await closing;
      for (const input of repositories) {
        refuseUnreadableOwnSettings(this.#assignments, input.repository);
      }
      const batch = await createBatch(folder, { profiles, repositories });
      for (const member of batch.members) {
        const authoritative = repositories.find((item) => item.repository === member.repository)?.authoritative;
        if (authoritative !== undefined) {
          await editStagedApply(member.file, [{ authoritative }]);
        }
      }
      return this.#review(folder, []);
    });
  }

  /**
   * For a batch of one profile, by the profiles each repository uses now. A
   * repository whose other profiles can't be read is left out and named,
   * since nobody can say what of this apply they override. Each review tries
   * again, so one put back into the batch is never applied without them.
   */
  async #leaveToOtherProfiles(
    batch: Batch,
    { usingAllProfiles, reviewedAssignments, leftOutReasons }: MembersOfBatch,
  ): Promise<void> {
    const assignments = this.#assignments;
    for (const member of batch.members) {
      const key = assignmentKey(assignments, member.repository);
      const profiles = member.profiles ?? batch.profiles;
      if (member.left_out || profiles.length === 0 || usingAllProfiles.has(member.repository)) {
        continue;
      }
      try {
        refuseUnreadableOwnSettings(assignments, member.repository);
        if (ownSettingsDifferFrom(assignments, member.repository, profiles)) {
          throw new Error('Its own settings changed since this batch started. Start a new one to apply to it.');
        }
        await editStagedApply(member.file, [
          { assignedProfiles: assignedProfilesAround(assignments, member.repository, profiles) },
        ]);
        reviewedAssignments.set(member.repository, key);
        leftOutReasons.delete(member.repository);
      } catch (error) {
        await leaveOut(batch.folder, [member.repository], true);
        leftOutReasons.set(member.repository, cleaned(messageOf(error)));
      }
    }
  }

  /** Not after a batch that ended, or that never started. */
  readonly canReviewAgain = computed(() => {
    const state = this.state.value;
    return (
      state.kind === 'reviewed' ||
      (state.kind === 'failed' && state.hasBatchToReviewAgain) ||
      (state.kind === 'applied' && state.left > 0)
    );
  });

  async reviewAgain(): Promise<void> {
    const state = this.state.value;
    if (this.canReviewAgain.value && 'profileName' in state) {
      await this.#work(state.profileName, this.members.value, (folder) => this.#review(folder, []));
    }
  }

  /** The repository's apply stays as it is. */
  async leaveOutRepository(repository: string, out: boolean): Promise<void> {
    const state = this.state.value;
    if (state.kind === 'reviewed') {
      await this.#work(state.profileName, state.members, async (folder) => {
        await leaveOut(folder, [repository], out);
        return this.#review(folder, [], state.plan);
      });
    }
  }

  /** The batch ends with its last repository. */
  async remove(repository: string): Promise<void> {
    const state = this.state.value;
    if (state.kind === 'reviewed') {
      await this.#work(state.profileName, state.members, async (folder, current) => {
        const { batch } = await discardBatchMember(folder, repository);
        if (batch === null) {
          await rm(dirname(folder), { recursive: true, force: true });
          if (current()) {
            this.#forgetWhatWasEntered();
          }
          return { kind: 'idle' };
        }
        return this.#review(folder, [], state.plan);
      });
    }
  }

  async leaveOut(repository: string, key: string, out: boolean): Promise<void> {
    const state = this.state.value;
    const file =
      state.kind === 'reviewed' ? state.plan.plans.find((member) => member.repository === repository)?.file : undefined;
    if (state.kind === 'reviewed' && file !== undefined) {
      await this.#work(state.profileName, state.members, async (folder) => {
        await editStagedApply(file, [{ exclude: key, excluded: out }]);
        return this.#review(folder, [], state.plan);
      });
    }
  }

  async everywhere(key: string, out: boolean): Promise<void> {
    const state = this.state.value;
    if (state.kind === 'reviewed') {
      await this.#work(state.profileName, state.members, async (folder) => {
        const { refused } = await editEverywhere(folder, key, out);
        return this.#review(
          folder,
          refused.map((item) => `${item.repository}: ${cleaned(item.message)}`),
          state.plan,
        );
      });
    }
  }

  /**
   * Every repository without a change GitHub would refuse is queued at once,
   * in the batch's order, and the page waits for each. The engine plans each
   * again first and writes nothing to one that changed since the review. A
   * repository that finishes leaves the batch, which ends with its last one.
   */
  async apply(): Promise<void> {
    const state = this.state.value;
    const folder = this.#folder;
    if (
      state.kind !== 'reviewed' ||
      folder === undefined ||
      !(this.canApply.value || this.canRecordWithoutChanges.value)
    ) {
      return;
    }
    const { plan, profileName: profile } = state;
    const addToRepositoryProfiles = this.addToRepositoryProfiles.peek();
    const turn = (this.#turn += 1);
    const results: BatchResult[] = [];
    const records: Promise<boolean>[] = [];
    const failed = new Set<string>();
    this.#leftWhileApplying = false;
    // Read before the queue takes the values over, since a value alone can make a repository ready.
    const ready = this.ready.value;
    const secrets = this.secrets.handOver();
    const countedMembers = ready.length > 0 ? ready : state.members.filter((member) => member.status === 'in-line');
    const countedRepositories = new Set(countedMembers.map((member) => member.repository));
    const showProgress = (): void => {
      const finished = results.filter((result) => countedRepositories.has(result.repository)).length;
      this.state.value = {
        kind: 'applying',
        profileName: profile,
        progress: {
          writes: ready.length > 0,
          finished,
          total: countedRepositories.size,
          checksTheRest: finished === countedRepositories.size && results.length < plan.plans.length,
        },
        results: [...results],
      };
    };
    showProgress();
    const recordOf = (member: BatchPlan['plans'][number]): AssignmentRecord | undefined => {
      const versions = state.appliedVersions.get(member.repository);
      const addition = state.additions.get(member.repository);
      return versions !== undefined
        ? { kind: 'applied', versions: [...versions], notify: false }
        : addition !== undefined && addToRepositoryProfiles
          ? {
              kind: 'added',
              profile: addition.profile,
              version: addition.version,
              ownSettings: [...addition.ownSettings],
              notify: false,
            }
          : undefined;
    };
    const queued = plan.plans.map((member) =>
      member.locks.length > 0
        ? undefined
        : this.#queue
            .add(
              {
                repository: member.repository,
                profileName: profile,
                plan: member,
                assignmentKey: state.assignments.get(member.repository),
                record: recordOf(member),
                secrets: secrets.get(member.repository) ?? { secrets: [], values: new SecretValues() },
              },
              this,
            )
            .then(
              (outcome) => ({ outcome }),
              (error: unknown) => ({ error }),
            ),
    );
    try {
      for (const [index, member] of plan.plans.entries()) {
        const { repository } = member;
        const settled = await queued[index];
        if (settled === undefined) {
          results.push({ repository, finished: false, said: 'Not written: GitHub would refuse one of its changes.' });
        } else if ('error' in settled) {
          failed.add(repository);
          results.push(failureOf(repository, settled.error));
        } else {
          records.push(settled.outcome.recorded);
          const secretsSet = secrets.get(repository)?.secrets ?? [];
          const written = writtenInWords(
            settled.outcome.applied.length,
            secretsSet.length,
            secretsSet.filter(({ getsFiller }) => getsFiller).length,
          );
          // The repository is in line now; a failure to end its staged apply only leaves it to plan again.
          await discardBatchMember(folder, repository).catch(() => undefined);
          results.push({
            repository,
            finished: true,
            said: written === '' ? 'Already in line: nothing to write.' : written,
          });
        }
        if (turn === this.#turn) {
          showProgress();
          this.#letGoOfProblemsIfLeft();
        }
      }
      const left = (await isBatch(folder)) ? (await readBatch(folder)).members.length : 0;
      if (left === 0) {
        await rm(dirname(folder), { recursive: true, force: true });
      }
      // Those that didn't finish come first, since they are what is left to do.
      const ordered = [...results.filter((result) => !result.finished), ...results.filter((result) => result.finished)];
      const isFinished = left === 0 && results.length > 0 && results.every((result) => result.finished);
      const saved = await Promise.all(records);
      if (!isFinished) {
        await this.#moveOnIfLeftWhileApplying(turn, failed);
      }
      if (turn !== this.#turn) {
        // The page moved on, so this batch's files have no more use.
        await rm(dirname(folder), { recursive: true, force: true });
        return;
      }
      if (left === 0) {
        this.#forgetWhatWasEntered();
      } else {
        this.#takeBackSecretValues();
      }
      this.state.value = {
        kind: 'applied',
        profileName: profile,
        results: ordered,
        left,
        notCompared: plan.failures.map(({ repository }) => repository),
      };
      // While the page has a value for what isn't set, the queue keeps the name, until another review shows it.
      const shown = this.secrets.values.isEmpty
        ? this.#queue.shownBy(
            this,
            plan.plans.map(({ repository }) => repository),
          )
        : undefined;
      if (isFinished && saved.every((written) => written)) {
        this.#onApplied?.(countedRepositories.size);
      }
      await shown;
    } catch (error) {
      await this.#moveOnIfLeftWhileApplying(turn, failed);
      if (turn !== this.#turn) {
        await rm(dirname(folder), { recursive: true, force: true });
        return;
      }
      // How each repository ended is lost with the results, so the queue says it, and keeps the values not written.
      this.#queue.letGo(this);
      this.state.value = {
        kind: 'failed',
        profileName: profile,
        hasBatchToReviewAgain: await isBatch(folder),
        message: cleaned(messageOf(error)),
      };
    }
  }

  #letGoOfProblemsIfLeft(): void {
    if (this.#leftWhileApplying) {
      this.#queue.letGoOfProblems(this);
    }
  }

  /** A page that is gone can show no problem and hold no value, so the queue keeps both. */
  async #moveOnIfLeftWhileApplying(turn: number, failed: ReadonlySet<string>): Promise<void> {
    if (turn === this.#turn && this.#leftWhileApplying) {
      await this.#moveOn();
      this.#failedUnseen.value = failed;
    }
  }

  #takeBackSecretValues(): void {
    const notWritten = new Map<string, SecretValues>();
    this.#queue.giveBackSecretValues(this, (repository) => {
      const values = new SecretValues();
      notWritten.set(repository, values);
      return values;
    });
    this.secrets.takeBack(notWritten);
  }

  /**
   * Makes way for another batch. Repositories that are queued are let go: they
   * stay in the queue, which says how each ends, and the batch's files stay
   * until the queue has told this page so.
   */
  async #moveOn(): Promise<void> {
    if (!this.#writing()) {
      await this.close();
      return;
    }
    this.#forget();
    this.#queue.letGo(this);
  }

  /** Leaving discards the pending batch, but a write already under way finishes. */
  async close(): Promise<void> {
    if (this.#writing()) {
      this.#leftWhileApplying = true;
      this.secrets.forgetAll();
      this.#queue.letGoOfProblems(this);
      return;
    }
    const folder = this.#forget();
    await Promise.all([
      this.#queue.shownBy(this),
      folder === undefined ? undefined : rm(dirname(folder), { recursive: true, force: true }),
    ]);
  }

  /** Ends the work under way and empties the page. Says which folder held the batch, for whoever discards it. */
  #forget(): string | undefined {
    this.#turn += 1;
    const folder = this.#folder;
    this.#folder = undefined;
    this.#forgetWhatWasEntered();
    this.#members = noMembers();
    this.#failedUnseen.value = new Set();
    this.state.value = { kind: 'idle' };
    return folder;
  }

  #forgetWhatWasEntered(): void {
    this.#edits = undefined;
    this.editor.value = undefined;
    this.imported.value = undefined;
    this.secrets.forgetAll();
  }

  #writing(): boolean {
    return this.state.value.kind === 'applying';
  }

  async #review(folder: string, refused: readonly string[], earlier?: BatchPlan): Promise<BatchState> {
    // Another batch may have started by now, and this one's review is then dropped.
    const members = folder === this.#folder ? this.#members : noMembers();
    await this.#leaveToOtherProfiles(await readBatch(folder), members);
    const batch = await readBatch(folder);
    const included = new Set(batch.members.filter((member) => !member.left_out).map((member) => member.repository));
    const reviewedAssignments = new Map(
      [...members.reviewedAssignments].filter(([repository]) => included.has(repository)),
    );
    const checkAssignments = (): void => {
      for (const [repository, reviewed] of reviewedAssignments) {
        if (reviewed !== assignmentKey(this.#assignments, repository)) {
          throw new Error(`${repository}'s assignment changed since review. Start a new batch review.`);
        }
      }
    };
    checkAssignments();
    const sourceFiles = [...new Set(batch.members.flatMap((member) => member.profiles ?? batch.profiles))];
    const sourceVersions = new Map(
      await Promise.all(
        sourceFiles.map(async (file) => [file, await profileVersion(file).catch(() => undefined)] as const),
      ),
    );
    const plan = await planBatch(this.#github, folder, earlier);
    checkAssignments();
    if (lostSignIn(plan)) {
      this.#onSignedOut();
    }
    const appliedVersions = new Map<string, readonly AppliedVersion[]>();
    const additions = new Map<string, ProfileAddition>();
    const assignments = this.#assignments;
    for (const member of plan.plans) {
      const source = assignmentSource(
        assignments,
        member.repository,
        member.staged.profiles,
        assignments.authoritativeOf(member.repository).length > 0,
      );
      if (source.kind === 'add') {
        const [addedFile] = member.staged.profiles;
        const addedSourceStillReadable =
          addedFile !== undefined && (await profileVersion(addedFile).catch(() => undefined)) !== undefined;
        if (!addedSourceStillReadable) {
          continue;
        }
        const staged = await resolveStagedApply(member.file);
        const [added, ...ownSettings] = await reviewedProfileVersions(
          assignments,
          member.staged.profiles,
          member.staged.profiles.map((file) => sourceVersions.get(file)),
          member.repository,
        );
        if (added !== undefined) {
          additions.set(member.repository, {
            profile: added.profile,
            version: canRecordAssignment(assignments, member.repository, staged, member) ? added.version : undefined,
            ownSettings,
          });
        }
        continue;
      }
      if (source.kind !== 'own') {
        continue;
      }
      const staged = await resolveStagedApply(member.file);
      if (canRecordAssignment(assignments, member.repository, staged, member)) {
        appliedVersions.set(
          member.repository,
          await reviewedProfileVersions(
            assignments,
            member.staged.profiles,
            member.staged.profiles.map((file) => sourceVersions.get(file)),
            member.repository,
          ),
        );
      }
    }
    return {
      kind: 'reviewed',
      profileName: shownNamesOf(assignments, plan.profiles).join(', '),
      plan,
      members: membersOf(plan, assignments),
      refused,
      leftOutReasons: batch.members.flatMap(({ repository, left_out: leftOut }) => {
        const problem = members.leftOutReasons.get(repository);
        return leftOut && problem !== undefined ? [`${repository}: ${problem}`] : [];
      }),
      appliedVersions,
      additions,
      assignments: reviewedAssignments,
    };
  }

  /** One piece of work counts at a time. */
  async #work(
    profile: string,
    members: readonly BatchMemberView[],
    work: (folder: string, current: () => boolean) => Promise<BatchState>,
  ): Promise<void> {
    const folder = this.#folder;
    if (folder === undefined) {
      return;
    }
    const turn = (this.#turn += 1);
    this.state.value = { kind: 'reviewing', profileName: profile, members };
    try {
      const next = await work(folder, () => turn === this.#turn);
      if (turn === this.#turn) {
        if (next.kind === 'reviewed') {
          this.secrets.review(next.members);
        }
        this.state.value = next;
        if (next.kind === 'reviewed' && !lostSignIn(next.plan)) {
          await this.#queue.shownBy(
            this,
            next.plan.plans.map(({ repository }) => repository),
          );
        }
      }
    } catch (error) {
      const message = failureMessage(error, this.#onSignedOut);
      const batch = await isBatch(folder);
      if (turn === this.#turn) {
        this.state.value = {
          kind: 'failed',
          profileName: profile,
          hasBatchToReviewAgain: batch,
          message: cleaned(message),
        };
      }
    } finally {
      if (folder !== this.#folder) {
        await rm(dirname(folder), { recursive: true, force: true });
      }
    }
  }
}
