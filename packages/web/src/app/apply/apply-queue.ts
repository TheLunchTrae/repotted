// Every write to a repository's setup goes through this queue, one entry for
// each repository, or more where none of them undoes another. An entry holds
// the plan that was reviewed: the setup the repository should end up with and
// the changes the review listed, never requests to replay. The engine plans
// the repository again before it writes, so an entry is safe to run twice.
// Entries are files in a folder the browser keeps, which is how a queue
// outlasts its tab, and only the one tab that keeps the files runs the app, so
// no two tabs run the same queue. Once an entry is written, its file holds
// only what it has yet to record, without the plan, so no visit and no version
// of the app can write it again. The secrets it then sets are in queued-secrets.ts.

import { computed, type ReadonlySignal, signal } from '@preact/signals';
import {
  ApplyError,
  applyPlan,
  type AuthoritativeSection,
  authoritativeSchema,
  failureReason,
  type GitHub,
  GitHubError,
  parsePlan,
  type Plan,
  resumeApply,
  StalePlanError,
  withReadLimit,
} from '@repotted/core';
import * as z from 'zod/mini';

import { mkdir, readdir, readFile, rm, writeFile } from '../../engine/files.js';
import { isSignedOut } from '../account/account.js';
import { counted } from '../counted.js';
import { messageOf, succeeds } from '../failure.js';
import { assignmentKey, type ProfileAssignments, type RecordOptions } from '../repositories/assignment-review.js';
import { applyQueueFolder } from '../storage/kept-files.js';
import {
  idOfSecretsFile,
  QueuedSecrets,
  SecretsNotSetError,
  type SecretsOfApply,
  type SecretsRequest,
} from './queued-secrets.js';
import type { SecretValues } from './secret-values.js';

/** A queue older than this waits to be asked for, rather than carrying on by itself when the app opens. */
export const resumeWindowMs = 60 * 60 * 1000;

const savedVersions = z.array(z.object({ profile: z.string(), version: z.string() }));

const savedRecord = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('applied'), versions: savedVersions, notify: z.boolean() }),
  /** Where one of `appliedBefore` was last applied, all that `versions` adds to it is what the apply writes. */
  z.object({ kind: z.literal('compared'), appliedBefore: z.array(savedVersions), versions: savedVersions }),
  z.object({
    kind: z.literal('added'),
    profile: z.string(),
    version: z.optional(z.string()),
    /** The versions of the repository's own settings that applied with it. */
    ownSettings: z.optional(savedVersions),
    notify: z.boolean(),
  }),
]);

/** What a finished apply records on the repository's profiles. */
export type AssignmentRecord = z.infer<typeof savedRecord>;

const savedVariableUpdate = z.object({
  /** By its name on GitHub. */
  variable: z.string(),
  /** Each place it was asked about, selected or not: an environment by its name in lower case, or '' for the repository. */
  places: z.array(z.string()),
});

/** What an apply that writes one variable alone was asked about. */
export type VariableUpdateScope = z.infer<typeof savedVariableUpdate>;

const savedProblem = z.object({ kind: z.enum(['stale', 'failed']), message: z.string() });

const savedEntry = z.object({
  account: z.string(),
  queuedAt: z.number(),
  position: z.number(),
  repository: z.string(),
  profileName: z.string(),
  plan: z.unknown(),
  /**
   * Whether a write of it may have landed: set before GitHub is asked for anything, and taken back when a try
   * ends having written nothing. A tab that closes in between can't say, so the entry then counts as begun.
   */
  hasBegun: z.boolean(),
  /** Waits to be asked for because GitHub refused the sign-in. An entry too old when the app opens waits too, which its age says. */
  held: z.optional(z.boolean()),
  assignmentKey: z.optional(z.string()),
  record: z.optional(savedRecord),
  variableUpdate: z.optional(savedVariableUpdate),
  problem: z.optional(savedProblem),
});

/** What stays of an entry once it is written, until what it records is saved. */
const savedWrittenApply = z.object({
  account: z.string(),
  written: z.literal(true),
  position: z.number(),
  repository: z.string(),
  record: savedRecord,
  authoritative: z.unknown(),
  /** What was saved of the repository's profiles then. A later visit records only over that, never over a newer record. */
  savedStateWhenWritten: z.string(),
});

interface WrittenApply extends Omit<z.infer<typeof savedWrittenApply>, 'account' | 'written' | 'authoritative'> {
  readonly id: string;
  readonly authoritative: readonly AuthoritativeSection[];
}

interface Entry extends Omit<z.infer<typeof savedEntry>, 'plan'> {
  readonly id: string;
  readonly plan: Plan;
  readonly held: boolean;
  /** Held because a sign-in ended, which is the only hold that is kept: an age is read from when it was queued. */
  readonly signInLost: boolean;
}

export interface QueuedApply {
  readonly id: string;
  readonly repository: string;
  readonly profileName: string;
  readonly changes: number;
  readonly changesWritten: boolean;
  /** Still to set, with a value held in this tab or with the filler value. */
  readonly secretsToSet: number;
  /** Of those, how many get the filler value. */
  readonly fillersToSet: number;
  readonly secretsSet: number;
  readonly fillersSet: number;
  /** Listed because their turn ended without them. */
  readonly secretsNotSet: number;
  /**
   * `stale` needs a new review, and `values-gone` one with the values entered again; `failed` can be tried again, and
   * `ended` only has something to say.
   */
  readonly status: 'waiting' | 'writing' | 'held' | 'stale' | 'failed' | 'values-gone' | 'ended';
  readonly message: string | undefined;
}

export interface ApplyRequest {
  readonly repository: string;
  readonly profileName: string;
  /** The plan of the review that is shown. */
  readonly plan: Plan;
  /** The repository's profiles as reviewed, which must still be so when it is written. */
  readonly assignmentKey: string | undefined;
  readonly record: AssignmentRecord | undefined;
  /** Only for an apply that writes one variable alone. */
  readonly variableUpdate?: VariableUpdateScope;
  /** From a review that asks for them: what to set once the changes are written. The queue takes the values over. */
  readonly secrets?: SecretsRequest | undefined;
}

export interface AppliedOutcome {
  readonly applied: Plan['changes'];
  /** Whether what the apply records on the repository's profiles was saved. */
  readonly recorded: Promise<boolean>;
}

interface Waiter {
  /** The plan as reviewed, with the files it was made from, which are read again while the page still has them. */
  readonly plan: Plan;
  readonly resolve: (outcome: AppliedOutcome) => void;
  readonly reject: (error: unknown) => void;
}

export interface ApplyQueueOptions {
  readonly github: GitHub;
  /** Whose queue this is. Another account's entries are never run. */
  readonly account: string;
  readonly onSignedOut: () => void;
  readonly assignments: ProfileAssignments;
  readonly now: () => number;
  /** Resolves once the files written so far are kept, or can't be. */
  readonly filesKept: () => Promise<void>;
  /** Resolves once the repositories' profiles are known, which an entry's check of them needs. */
  readonly assignmentsLoaded: Promise<void>;
  /** Resolves once no move of profiles is under way, which would rename them in the assignments as an entry reads or records those. */
  readonly profilesMoved: () => Promise<void>;
  /** Whether changes to what repositories use wait to be saved, as a record that couldn't be saved does. */
  readonly hasUnsavedRecords: ReadonlySignal<boolean>;
  /** For applies no page is waiting on, once the queue has nothing left to write. */
  readonly onApplied: (repositories: number) => void;
}

/**
 * Which applies count in how many repositories are applied to, by how many changes and secrets each writes. One that writes
 * none only finds its repository already in line, so it counts only when every other does too.
 */
function countedAmong(writes: readonly number[]): (writes: number) => boolean {
  const writesToSome = writes.some((count) => count > 0);
  return (count) => count > 0 || !writesToSome;
}

/** How much the apply's turn, under way or still to come, writes. */
function writesOf({ changes, changesWritten, secretsToSet }: QueuedApply): number {
  return (changesWritten ? 0 : changes) + secretsToSet;
}

/** Whether the update asks again about all that the other one did. */
function supersedes(update: VariableUpdateScope, { variableUpdate: other }: Entry): boolean {
  return other?.variable === update.variable && other.places.every((place) => update.places.includes(place));
}

function countFillers(secrets: SecretsOfApply['secrets']): number {
  return secrets.filter(({ filler }) => filler === true).length;
}

function isOf(repository: string): (entry: Entry) => boolean {
  return (entry) => entry.repository.toLowerCase() === repository.toLowerCase();
}

function fileOf(id: string): string {
  return `${applyQueueFolder}/${id}.json`;
}

/** What failed in a write that GitHub refused, and what this try and any before it left written. */
export function partlyWritten(error: ApplyError, triedBefore = false): string {
  const { applied, failed, cause } = error;
  const reason = (failureReason(error) ?? messageOf(cause)).replace(/\.$/u, '');
  const answeredWithoutWriting = cause instanceof GitHubError && cause.receivedResponse && cause.status < 500;
  const mayHaveWritten = triedBefore || !answeredWithoutWriting;
  const written =
    applied.length > 0
      ? `${counted(applied.length, 'change')} before it ${applied.length === 1 ? 'stays' : 'stay'} written, and nothing after it was.`
      : `Nothing ${mayHaveWritten ? 'more ' : ''}was written.`;
  return `Failed to ${failed.action} ${failed.target}: ${reason}. ${written}`;
}

/**
 * Refuses a repository whose profiles are not as they were reviewed; `reviewed` is undefined when none were. A
 * profile the apply adds may be there already, as after a reload between saving that and removing the entry.
 */
export function checkAssignment(
  assignments: ProfileAssignments,
  repository: string,
  reviewed: string | undefined,
  added?: string,
): void {
  if (
    reviewed !== undefined &&
    reviewed !== assignmentKey(assignments, repository) &&
    (added === undefined || reviewed !== assignmentKey(assignments, repository, added))
  ) {
    throw new Error('The repository assignment changed since review. Review again before applying.');
  }
}

function problemOf(entry: Entry, error: unknown): z.infer<typeof savedProblem> {
  if (error instanceof StalePlanError) {
    return {
      kind: 'stale',
      message: `${entry.repository} changed since you reviewed this apply, so nothing ${entry.hasBegun ? 'more ' : ''}was written. Review it again.`,
    };
  }
  return {
    kind: 'failed',
    message: error instanceof ApplyError ? partlyWritten(error, entry.hasBegun) : messageOf(error),
  };
}

export class ApplyQueue {
  readonly #options: ApplyQueueOptions;
  readonly #entries = signal<readonly Entry[]>([]);
  readonly #writing = signal<string | undefined>(undefined);
  readonly #secrets: QueuedSecrets;
  /** By entry, how many changes and secrets it was to write. */
  readonly #finished = signal<ReadonlyMap<string, number>>(new Map());
  readonly #running = signal(false);
  readonly #waiters = new Map<string, Waiter>();
  /**
   * The entries a page waits for, each with its page, from when they are added
   * until the page has shown how they ended or lets them go.
   */
  readonly #watched = signal<ReadonlyMap<string, object>>(new Map());
  /** By page, how much was written of each entry it waited for that is written, which the page has yet to show. */
  readonly #writtenUnshown = new Map<object, readonly number[]>();
  /** Written, with files that stay until what they record is saved. */
  readonly #recording = new Set<string>();
  /**
   * By repository, in lower case, the last entry written whose record couldn't be saved. Its file stays, so the
   * next visit records it, until the record is saved or discarded or another apply of the repository is written.
   */
  readonly #unrecorded = new Map<string, string>();
  /** By repository, in lower case, what an earlier visit wrote and this one has yet to try to record. */
  readonly #writtenEarlier = new Map<string, WrittenApply>();
  /** By repository, in lower case, the position of the entry added last. */
  readonly #lastAdded = new Map<string, number>();
  /** By repository, in lower case, the position of the entry written last since the app opened, whose record is the one that counts. */
  readonly #lastWritten = new Map<string, number>();
  /** How much was written of each entry that no page waits for, until they are confirmed. */
  #finishedWithoutWaiter: readonly number[] = [];
  #added = 0;

  constructor(options: ApplyQueueOptions) {
    this.#options = options;
    this.#secrets = new QueuedSecrets(options);
    options.hasUnsavedRecords.subscribe((hasUnsavedRecords) => {
      if (!hasUnsavedRecords) {
        this.#dropUnrecorded([...this.#unrecorded.keys()]).catch(() => undefined);
        this.#secrets.dropRecorded().catch(() => undefined);
      }
    });
  }

  /** In the order they are written. A problem that a page waits to show is that page's to say. */
  readonly applies = computed((): readonly QueuedApply[] =>
    [...this.#secretsAfterChanges.value, ...this.#entries.value.map((entry) => this.#queued(entry))].filter(
      ({ id, message }) => message === undefined || !this.#watched.value.has(id),
    ),
  );

  /** Of applies whose changes are written, which have left the entries. */
  readonly #secretsAfterChanges = computed((): readonly QueuedApply[] =>
    this.#secrets.applies.value
      .filter(({ id }) => !this.#entries.value.some((entry) => entry.id === id))
      .map((apply) => {
        const hasTurn = apply.id === this.#writing.value || apply.waitsToTryAgain;
        const toSet = this.#secrets.toSetOf(apply);
        return {
          id: apply.id,
          repository: apply.repository,
          profileName: apply.profileName,
          changes: apply.changes,
          changesWritten: true,
          secretsToSet: toSet.length,
          fillersToSet: countFillers(toSet),
          secretsSet: apply.secretsSet,
          fillersSet: apply.fillersSet ?? 0,
          secretsNotSet: hasTurn ? 0 : apply.secrets.length,
          status:
            apply.id === this.#writing.value
              ? 'writing'
              : apply.waitsToTryAgain
                ? 'waiting'
                : this.#secrets.lacksValues(apply)
                  ? 'values-gone'
                  : toSet.length > 0
                    ? 'failed'
                    : 'ended',
          message: hasTurn
            ? undefined
            : `${this.#secrets.whyNotSet(apply)} ${this.#secrets.whatTryingAgainDoes(apply)}`.trim(),
        };
      }),
  );

  #queued(entry: Entry): QueuedApply {
    const secrets = this.#secrets.of(entry.id);
    const toSet = secrets === undefined ? [] : this.#secrets.toSetOf(secrets);
    return {
      id: entry.id,
      repository: entry.repository,
      profileName: entry.profileName,
      changes: entry.plan.changes.length,
      changesWritten: false,
      secretsToSet: toSet.length,
      fillersToSet: countFillers(toSet),
      secretsSet: 0,
      fillersSet: 0,
      secretsNotSet: 0,
      status: entry.problem?.kind ?? (entry.id === this.#writing.value ? 'writing' : entry.held ? 'held' : 'waiting'),
      message:
        entry.problem?.kind === 'stale' && secrets?.secrets.some(({ filler }) => filler !== true) === true
          ? [entry.problem.message, 'Then enter its secrets again.'].join(' ')
          : entry.problem?.message,
    };
  }

  /** Whether closing the tab would lose the value of a secret that is still to be written. */
  readonly holdsSecretValues = computed(() => this.#secrets.holdsTyped.value);

  /** True from the first entry it takes up until it has none left to write. */
  readonly running = computed(() => this.#running.value);

  /**
   * Of the entries taken up since it last had none: how many ended, written or not, and the current one.
   * The totals leave out those with nothing to write, unless none has anything.
   */
  readonly progress = computed(() => {
    if (!this.#running.value) {
      return undefined;
    }
    const left = this.applies.value.filter((apply) => apply.status === 'waiting' || apply.status === 'writing');
    const finishedWrites = [...this.#finished.value.values()];
    const allWrites = [...finishedWrites, ...left.map(writesOf)];
    const isCounted = countedAmong(allWrites);
    return {
      finished: finishedWrites.filter(isCounted).length,
      total: allWrites.filter(isCounted).length,
      current: left.find((apply) => apply.status === 'writing'),
    };
  });

  /** Entries that wait to be asked for, with when the oldest was queued. */
  readonly held = computed(() => {
    const held = this.#entries.value.filter((entry) => entry.held && entry.problem === undefined);
    return held.length === 0
      ? undefined
      : {
          repositories: held.length,
          changes: held.reduce((sum, entry) => sum + entry.plan.changes.length, 0),
          since: Math.min(...held.map((entry) => entry.queuedAt)),
          signInLost: held.some((entry) => entry.signInLost),
        };
  });

  /**
   * Reads what an earlier visit left. It carries on by itself when the oldest
   * entry still to write was queued within `resumeWindowMs`, and otherwise
   * holds them until `continueHeld`. So do the filler values of an apply whose
   * changes are written, which otherwise wait for `tryAgain`.
   */
  async load(): Promise<void> {
    const names = await readdir(applyQueueFolder, { withFileTypes: true }).then(
      (found) => found.map((item) => item.name),
      () => [],
    );
    const kept: Entry[] = [];
    const written: WrittenApply[] = [];
    for (const name of names.filter((each) => idOfSecretsFile(each) === undefined)) {
      const id = name.replace(/\.json$/u, '');
      // One added since the app opened is in the queue already.
      if (
        this.#recording.has(id) ||
        [...this.#unrecorded.values()].includes(id) ||
        [...this.#writtenEarlier.values()].some((apply) => apply.id === id) ||
        this.#entries.value.some((entry) => entry.id === id)
      ) {
        continue;
      }
      const read = await this.#read(id);
      if (read === undefined) {
        // Unreadable, or another account's, so it can never be run here.
        await this.#removeFilesOf([id]);
      } else if ('plan' in read) {
        kept.push(read);
      } else {
        written.push(read);
      }
    }
    this.#recordWrittenEarlier(written).catch(() => undefined);
    const waiting = kept.filter((entry) => entry.problem === undefined);
    const held = waiting.some(({ queuedAt }) => this.#mustBeAskedFor(queuedAt));
    this.#entries.value = [
      ...kept.map((entry) => ({ ...entry, held: (held || entry.held) && entry.problem === undefined })),
      ...this.#entries.value,
    ].toSorted((left, right) => left.position - right.position);
    await this.#secrets.load();
    const withFillersLeft = this.#secretsAfterChanges.value.filter(
      ({ id, message, fillersToSet }) => fillersToSet > 0 && message !== undefined && this.#resumesFillersOf(id),
    );
    await Promise.all(withFillersLeft.map(({ id }) => this.#secrets.tryAgain(id)));
    this.#options.assignmentsLoaded
      .catch(() => undefined)
      .then(() => {
        this.#secrets.recordWrittenEarlier();
      })
      .catch(() => undefined);
    this.#run();
  }

  #mustBeAskedFor(queuedAt: number): boolean {
    const age = this.#options.now() - queuedAt;
    // A clock set back since leaves an age that says nothing, so that asks too.
    return age < 0 || age > resumeWindowMs;
  }

  #resumesFillersOf(id: string): boolean {
    const { addedAt, signInLost = true } = this.#secrets.of(id) ?? {};
    return !signInLost && addedAt !== undefined && !this.#mustBeAskedFor(addedAt);
  }

  async #read(id: string): Promise<Entry | WrittenApply | undefined> {
    try {
      const kept: unknown = JSON.parse(await readFile(fileOf(id), 'utf8'));
      const written = savedWrittenApply.safeParse(kept);
      if (written.success) {
        const { account, written: _written, authoritative, ...apply } = written.data;
        return account === this.#options.account
          ? { ...apply, id, authoritative: authoritativeSchema.parse(authoritative) }
          : undefined;
      }
      const saved = savedEntry.parse(kept);
      return saved.account === this.#options.account
        ? { ...saved, id, plan: parsePlan(saved.plan), held: saved.held === true, signInLost: saved.held === true }
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Records what an earlier visit wrote and couldn't record, and writes nothing to the repository. Of several
   * for one repository only the last counts, and none does once another apply of the repository is written. While
   * one is still to be written, which was reviewed without the record, the record waits for it or for the next visit.
   */
  async #recordWrittenEarlier(written: readonly WrittenApply[]): Promise<void> {
    const superseded: string[] = [];
    for (const apply of written.toSorted((left, right) => left.position - right.position)) {
      const repository = apply.repository.toLowerCase();
      const earlier = this.#writtenEarlier.get(repository);
      if (this.#unrecorded.has(repository) || this.#lastWritten.has(repository)) {
        superseded.push(apply.id);
      } else {
        superseded.push(...(earlier === undefined ? [] : [earlier.id]));
        this.#writtenEarlier.set(repository, apply);
      }
    }
    await Promise.all(superseded.map((id) => rm(fileOf(id), { force: true }))).catch(() => undefined);
    await this.#options.assignmentsLoaded.catch(() => undefined);
    for (const apply of written) {
      const repository = apply.repository.toLowerCase();
      await this.#options.profilesMoved();
      if (this.#writtenEarlier.get(repository) !== apply || this.#isStillToBeWritten(repository)) {
        continue;
      }
      this.#writtenEarlier.delete(repository);
      this.#unrecorded.set(repository, apply.id);
      if (
        (await this.#record(apply, { onlyOverSavedState: apply.savedStateWhenWritten })) &&
        this.#unrecorded.get(repository) === apply.id
      ) {
        await this.#dropUnrecorded([repository]);
      }
    }
  }

  /**
   * Queues one repository's reviewed plan and answers as `applyPlan` does once
   * it is written: with the changes made, or its error. The entry is queued,
   * in the order of the calls, before this returns. `page` is whoever waits
   * for the answer, and says so with `shownBy` or `letGo`.
   */
  async add(request: ApplyRequest, page: object = request): Promise<AppliedOutcome> {
    const { source: _source, ...plan } = request.plan;
    // What is written is what is kept, so a plan the browser can't hold whole shows now and not after a reload.
    const kept = parsePlan(JSON.parse(JSON.stringify(plan)));
    this.#added += 1;
    const queuedAt = this.#options.now();
    const entry: Entry = {
      id: `${queuedAt}-${this.#added}-${crypto.randomUUID()}`,
      account: this.#options.account,
      queuedAt,
      position: Math.max(0, ...this.#entries.value.map((other) => other.position), ...this.#lastAdded.values()) + 1,
      repository: request.repository,
      profileName: request.profileName,
      plan: kept,
      hasBegun: false,
      assignmentKey: request.assignmentKey,
      record: request.record,
      variableUpdate: request.variableUpdate,
      problem: undefined,
      held: false,
      signInLost: false,
    };
    // A new apply of a repository replaces one of it that waits to be asked for, or that left a problem to look at.
    // One that writes a variable alone holds nothing of what another apply would write, so it leaves that one.
    const replaced = this.#entries.value
      .filter(isOf(entry.repository))
      .filter(
        (other) =>
          (other.held || other.problem !== undefined) &&
          (request.variableUpdate === undefined || supersedes(request.variableUpdate, other)),
      );
    // The review showed what is left to set of these, and what it doesn't list stays for the person to see.
    const secretsReviewedAgain = request.secrets === undefined ? [] : request.plan.secrets;
    const withSecretsLeft = this.#secretsLeftOf(entry.repository);
    this.#entries.value = [...this.#entries.value.filter((other) => !replaced.includes(other)), entry];
    this.#lastAdded.set(entry.repository.toLowerCase(), entry.position);
    const outcome = new Promise<AppliedOutcome>((resolve, reject) => {
      this.#waiters.set(entry.id, { plan: request.plan, resolve, reject });
    });
    this.#watched.value = new Map([...this.#watched.value, [entry.id, page]]);
    // Run whether or not the entry could be kept: the page that waits is told either way.
    Promise.all([
      this.#removeFilesOf(replaced.map((other) => other.id)),
      this.#secrets.takeOut(withSecretsLeft, secretsReviewedAgain),
      this.#keep(entry),
      request.secrets === undefined || request.secrets.secrets.length === 0
        ? undefined
        : this.#secrets.add(entry.id, request.secrets, {
            ...entry,
            changes: entry.plan.changes.length,
            addedAt: queuedAt,
          }),
    ])
      .catch(() => undefined)
      .then(() => {
        this.#run();
      })
      .catch(() => undefined);
    return outcome;
  }

  /** Whether any of the repositories has an entry whose turn is under way or still comes. */
  isToWriteTo(repositories: readonly string[]): boolean {
    return this.#leftToWrite().some((entry) => repositories.some((repository) => isOf(repository)(entry)));
  }

  /**
   * What stops an update of one variable: an entry of the repository that would be refused as out of date
   * once the variable is written. One that needs a new review anyway loses nothing, and one that writes
   * another variable alone still can.
   */
  inTheWayOf(repository: string, update: VariableUpdateScope): 'held' | 'failed' | undefined {
    const other = this.#entries.value
      .filter(isOf(repository))
      .find(
        (entry) =>
          (entry.held || entry.problem?.kind === 'failed') &&
          !supersedes(update, entry) &&
          (entry.variableUpdate === undefined || entry.variableUpdate.variable === update.variable),
      );
    return other === undefined ? undefined : other.held ? 'held' : 'failed';
  }

  /**
   * The repositories of the entries still to finish that check or record any of the profiles, by path in the
   * profiles folder. One that failed counts when it adds a profile, which no check of the assignment covers if it
   * is tried again.
   */
  unfinishedWith(profilePaths: readonly string[]): readonly string[] {
    return this.#entries.value
      .filter(({ problem, record, repository }) => {
        const recorded =
          record === undefined
            ? []
            : record.kind === 'added'
              ? [record.profile]
              : record.versions.map((version) => version.profile);
        return (
          (problem === undefined || (problem.kind === 'failed' && record?.kind === 'added')) &&
          [...recorded, ...this.#options.assignments.profilesOf(repository)].some((path) => profilePaths.includes(path))
        );
      })
      .map((entry) => entry.repository);
  }

  async continueHeld(): Promise<void> {
    const held = this.#entries.value.filter((entry) => entry.held);
    this.#entries.value = this.#entries.value.map((entry) => ({ ...entry, held: false, signInLost: false }));
    this.#run();
    await Promise.all(held.map((entry) => this.#keepIfQueued(entry.id)));
  }

  async discardHeld(): Promise<void> {
    await this.#remove(this.#entries.value.filter((entry) => entry.held));
  }

  /** How many entries are written before the first one the page waits for. */
  earlierThan(page: object): number {
    const left = this.applies.value.filter(({ status }) => status === 'waiting' || status === 'writing');
    return Math.max(
      left.findIndex(({ id }) => this.#watched.value.get(id) === page),
      0,
    );
  }

  /**
   * For a page that shows how the entries it waited for ended, so nothing is left of them to say here. With
   * `repositories`, it shows no more than what is left of theirs.
   */
  async shownBy(page: object, repositories?: readonly string[]): Promise<void> {
    this.#writtenUnshown.delete(page);
    // A file that can't be removed shows its problem again after a reload, which is all that is lost.
    const ids = this.#idsWatchedBy(page).filter((id) => {
      const repository = this.#repositoryOf(id);
      return repositories === undefined || (repository !== undefined && repositories.includes(repository));
    });
    await Promise.all([
      this.#remove(this.#entries.value.filter(({ id, problem }) => ids.includes(id) && problem !== undefined)),
      this.#removeSecretsLeft(ids),
    ]).catch(() => undefined);
  }

  /**
   * Gives a page back the values of the applies it waited for that ended without writing them, to be reviewed again.
   * `holderFor` says what holds those of a repository.
   */
  giveBackSecretValues(page: object, holderFor: (repository: string) => SecretValues): void {
    this.#secrets.giveBackValues(this.#idsWatchedBy(page), holderFor);
  }

  /**
   * For a page that moves on to other work before it has shown how its entries
   * ended. Those still queued stay queued and end as entries no page waits
   * for, and what has ended is said here instead: a problem in `applies`, and
   * the written ones through `onApplied`. One being written tells its page
   * when it ends, so the page keeps the files its plan reads until then; the
   * others tell it now.
   */
  letGo(page: object): void {
    const released = this.#idsWatchedBy(page);
    this.#unwatch(released);
    for (const id of released) {
      this.#waiters.get(id)?.reject(new Error('The page moved on before the apply was written.'));
      this.#waiters.delete(id);
    }
    this.#forgetValuesNoReviewTakesBack();
    this.#finishedWithoutWaiter = [...this.#finishedWithoutWaiter, ...(this.#writtenUnshown.get(page) ?? [])];
    this.#writtenUnshown.delete(page);
    if (!this.#running.value) {
      this.#sayApplied();
    }
  }

  /** For a page that is gone while other applies it waits for are still written: these can be looked at now. */
  letGoOfProblems(page: object): void {
    const watched = this.#idsWatchedBy(page);
    this.#unwatch(this.#idsWithProblem().filter((id) => watched.includes(id)));
    this.#forgetValuesNoReviewTakesBack();
  }

  #idsWithProblem(): readonly string[] {
    return [
      ...this.#entries.value.filter(({ problem }) => problem !== undefined),
      ...this.#secretsAfterChanges.value.filter(({ message }) => message !== undefined),
    ].map(({ id }) => id);
  }

  #repositoryOf(id: string): string | undefined {
    return (this.#entries.value.find((entry) => entry.id === id) ?? this.#secrets.of(id))?.repository;
  }

  #idsWatchedBy(page: object): readonly string[] {
    return [...this.#watched.value].filter(([, watching]) => watching === page).map(([id]) => id);
  }

  /** An apply that is out of date can't be tried again, so only a page that reviews it again has use for its values. */
  #forgetValuesNoReviewTakesBack(): void {
    this.#secrets.forgetValues(
      this.#entries.value
        .filter(({ id, problem }) => problem?.kind === 'stale' && !this.#watched.value.has(id))
        .map(({ id }) => id),
    );
  }

  /** The applies of the repository whose changes are written and whose secrets wait for the person, not for their turn. */
  #secretsLeftOf(repository: string): readonly string[] {
    return this.#secretsAfterChanges.value
      .filter((apply) => apply.repository.toLowerCase() === repository.toLowerCase() && apply.message !== undefined)
      .map(({ id }) => id);
  }

  async #removeSecretsLeft(ids: readonly string[]): Promise<void> {
    const left = this.#secretsAfterChanges.value.filter(({ id, status }) => ids.includes(id) && status !== 'writing');
    this.#unwatch(left.map(({ id }) => id));
    await this.#secrets.remove(left.map(({ id }) => id));
  }

  #unwatch(ids: readonly string[]): void {
    this.#watched.value = new Map([...this.#watched.value].filter(([id]) => !ids.includes(id)));
  }

  #sayApplied(): void {
    const finishedWithoutWaiter = this.#finishedWithoutWaiter;
    this.#finishedWithoutWaiter = [];
    if (finishedWithoutWaiter.length > 0) {
      this.#options.onApplied(finishedWithoutWaiter.filter(countedAmong(finishedWithoutWaiter)).length);
    }
  }

  /** For when GitHub already has all that an update would write, so an earlier one of it has nothing left to put right. */
  async dropSupersededBy(repository: string, update: VariableUpdateScope): Promise<void> {
    await this.#remove(
      this.#entries.value
        .filter(isOf(repository))
        .filter((entry) => (entry.held || entry.problem !== undefined) && supersedes(update, entry)),
    );
  }

  /** For an entry with a problem, which is then left as it is on GitHub. */
  async dismiss(id: string): Promise<void> {
    await Promise.all([
      this.#remove(this.#entries.value.filter((entry) => entry.id === id && entry.problem !== undefined)),
      this.#removeSecretsLeft([id]),
    ]);
  }

  /** Finishes a failed entry, which writes only what is left of its reviewed changes and secrets. */
  async tryAgain(id: string): Promise<void> {
    if (this.#secretsAfterChanges.value.some((apply) => apply.id === id && apply.status === 'failed')) {
      this.#finished.value = new Map([...this.#finished.value].filter(([other]) => other !== id));
      await this.#secrets.tryAgain(id);
      this.#run();
      return;
    }
    const entry = this.#entries.value.find((other) => other.id === id);
    if (entry?.problem?.kind !== 'failed') {
      return;
    }
    this.#finished.value = new Map([...this.#finished.value].filter(([other]) => other !== id));
    await this.#replace({ ...entry, problem: undefined });
    this.#run();
  }

  /** For a sign-in that is gone, with its pages. What they had yet to show, or to review again, is the next one's to show. */
  async forgetSecretValues(): Promise<void> {
    const forPages = this.#idsWithProblem().filter((id) => this.#watched.value.has(id));
    this.#unwatch(forPages);
    await this.#secrets.forgetAllValues(forPages);
  }

  /** For signing out. The changes of an entry being written finish; nothing else is kept or run. */
  async discardAll(): Promise<void> {
    await Promise.all([
      this.#removeSecretsLeft(this.#secretsAfterChanges.value.map(({ id }) => id)),
      this.#remove(this.#entries.value.filter((entry) => entry.id !== this.#writing.value)),
      this.#dropUnrecorded([...this.#unrecorded.keys(), ...this.#writtenEarlier.keys()], { alsoNotYetTried: true }),
      this.forgetSecretValues(),
    ]);
  }

  async #dropUnrecorded(
    repositories: readonly string[],
    { alsoNotYetTried = false }: { readonly alsoNotYetTried?: boolean } = {},
  ): Promise<void> {
    const ids = repositories
      .flatMap((repository) => [
        this.#unrecorded.get(repository),
        alsoNotYetTried ? this.#writtenEarlier.get(repository)?.id : undefined,
      ])
      .filter((id) => id !== undefined);
    for (const repository of repositories) {
      this.#unrecorded.delete(repository);
      if (alsoNotYetTried) {
        this.#writtenEarlier.delete(repository);
      }
    }
    await Promise.all(ids.map((id) => rm(fileOf(id), { force: true })));
  }

  async #remove(entries: readonly Entry[]): Promise<void> {
    this.#entries.value = this.#entries.value.filter((entry) => !entries.includes(entry));
    for (const entry of entries) {
      this.#waiters.get(entry.id)?.reject(new Error('The apply was discarded before it was written.'));
      this.#waiters.delete(entry.id);
    }
    this.#unwatch(entries.map((entry) => entry.id));
    await this.#removeFilesOf(entries.map((entry) => entry.id));
  }

  /** The names of its secrets go first: without the entry they would tell a later visit that its changes are written. */
  async #removeFilesOf(entryIds: readonly string[]): Promise<void> {
    await this.#secrets.remove(entryIds);
    await Promise.all(entryIds.map((id) => rm(fileOf(id), { force: true })));
  }

  async #replace(entry: Entry): Promise<void> {
    this.#entries.value = this.#entries.value.map((other) => (other.id === entry.id ? entry : other));
    await this.#keep(entry);
  }

  /** Keeps the entry as the queue has it now, unless it has left the queue meanwhile. */
  async #keepIfQueued(id: string): Promise<void> {
    const entry = this.#entries.value.find((other) => other.id === id);
    if (entry !== undefined) {
      await this.#keep(entry);
    }
  }

  async #keep(entry: Entry): Promise<void> {
    const { id: _id, signInLost, ...saved } = entry;
    await mkdir(applyQueueFolder, { recursive: true });
    await writeFile(fileOf(entry.id), JSON.stringify({ ...saved, held: entry.held && signInLost }));
  }

  async #keepWritten({ id, ...written }: WrittenApply): Promise<void> {
    const kept: z.infer<typeof savedWrittenApply> = { ...written, account: this.#options.account, written: true };
    await writeFile(fileOf(id), JSON.stringify(kept));
  }

  #isStillToBeWritten(repository: string): boolean {
    return this.#entries.value.some(
      (entry) => entry.problem === undefined && entry.repository.toLowerCase() === repository,
    );
  }

  #leftToWrite(): readonly Entry[] {
    return this.#entries.value.filter((entry) => entry.problem === undefined && !entry.held);
  }

  #next(): Entry | undefined {
    return this.#leftToWrite()[0];
  }

  #nextToSetSecretsAgain(): string | undefined {
    return this.#secrets.applies.value.find((apply) => apply.waitsToTryAgain)?.id;
  }

  #hasNext(): boolean {
    return this.#nextToSetSecretsAgain() !== undefined || this.#next() !== undefined;
  }

  #run(): void {
    if (this.#running.value || !this.#hasNext()) {
      return;
    }
    this.#running.value = true;
    // An entry's failure is kept with the entry, so nothing is left to say of one here.
    this.#drain()
      .catch(() => undefined)
      .then(() => {
        this.#running.value = false;
        this.#writing.value = undefined;
        this.#finished.value = new Map();
        this.#sayApplied();
        // One added as the last entry ended found the queue still running.
        this.#run();
      })
      .catch(() => undefined);
  }

  async #drain(): Promise<void> {
    // A failed read leaves the profiles as they are known, which an entry's check then refuses if they differ.
    await this.#options.assignmentsLoaded.catch(() => undefined);
    let isFirst = true;
    while (this.#hasNext()) {
      const again = this.#nextToSetSecretsAgain();
      if (again !== undefined) {
        await this.#takeTurn((secretsTried) => this.#setSecretsAgain(again, secretsTried));
        isFirst = false;
        continue;
      }
      await this.#options.profilesMoved();
      const entry = this.#next();
      if (entry !== undefined) {
        const isOnlyApply = isFirst && this.#leftToWrite().length === 1;
        await this.#takeTurn((secretsTried) => this.#write(entry, isOnlyApply, secretsTried));
        isFirst = false;
      }
    }
  }

  /** The turn is given when all of its apply's secrets have been tried, so what it records can go in one commit. */
  async #takeTurn(turn: (secretsTried: Promise<unknown>) => Promise<void>): Promise<void> {
    const secretsTried = Promise.withResolvers<undefined>();
    try {
      await turn(secretsTried.promise);
    } finally {
      secretsTried.resolve(undefined);
    }
  }

  async #write(entry: Entry, isOnlyApply: boolean, secretsTried: Promise<unknown>): Promise<void> {
    this.#writing.value = entry.id;
    const waiter = this.#waiters.get(entry.id);
    this.#waiters.delete(entry.id);
    const queued = this.#queued(entry);
    const writes = writesOf(queued);
    const recordAfter = queued.fillersToSet > 0 ? secretsTried : undefined;
    const outcome = await this.#writeChanges(entry, { isOnlyApply, writes, waiter, recordAfter });
    if (outcome === undefined) {
      return;
    }
    try {
      const notAllSet = await this.#setSecrets(entry.id, writes, secretsTried);
      if (notAllSet !== undefined) {
        throw new SecretsNotSetError(notAllSet, this.#secrets.whyNotSet(notAllSet));
      }
    } catch (error) {
      waiter?.reject(error);
      return;
    }
    const page = this.#watched.value.get(entry.id);
    if (page === undefined) {
      this.#finishedWithoutWaiter = [...this.#finishedWithoutWaiter, writes];
    } else {
      this.#writtenUnshown.set(page, [...(this.#writtenUnshown.get(page) ?? []), writes]);
    }
    this.#unwatch([entry.id]);
    waiter?.resolve(outcome);
  }

  /** Answers with what is left of the apply when some aren't set. Throws only GitHub's refusal of the sign-in, once what that ends is put away. */
  async #setSecrets(id: string, writes: number, secretsTried: Promise<unknown>): Promise<SecretsOfApply | undefined> {
    try {
      await this.#secrets.write(id, secretsTried);
    } catch (error) {
      await this.#signInEnded(error);
      throw error;
    } finally {
      this.#writing.value = undefined;
      this.#finished.value = new Map([...this.#finished.value, [id, writes]]);
    }
    return this.#secrets.of(id);
  }

  async #setSecretsAgain(id: string, secretsTried: Promise<unknown>): Promise<void> {
    this.#writing.value = id;
    const again = this.#secrets.of(id);
    const writes = again === undefined ? 0 : this.#secrets.toSetOf(again).length;
    try {
      if ((await this.#setSecrets(id, writes, secretsTried)) === undefined) {
        this.#finishedWithoutWaiter = [...this.#finishedWithoutWaiter, writes];
      }
    } catch {
      // The sign-in ended, which has been said, and what is left is kept.
    }
  }

  /** Writes the entry's changes and records them. Answers undefined when that failed, which is then kept with the entry. */
  async #writeChanges(
    entry: Entry,
    {
      isOnlyApply,
      writes,
      waiter,
      recordAfter,
    }: {
      readonly isOnlyApply: boolean;
      readonly writes: number;
      readonly waiter: Waiter | undefined;
      readonly recordAfter: Promise<unknown> | undefined;
    },
  ): Promise<AppliedOutcome | undefined> {
    try {
      // Kept before GitHub is asked for anything, so an entry that is cut off is known to have begun.
      await this.#replace({ ...entry, hasBegun: true });
      await this.#options.filesKept();
      const plan = waiter?.plan ?? entry.plan;
      const apply = (github: GitHub): Promise<Plan['changes']> =>
        (entry.hasBegun ? resumeApply : applyPlan)(github, plan, () => {
          checkAssignment(
            this.#options.assignments,
            entry.repository,
            entry.assignmentKey,
            entry.record?.kind === 'added' ? entry.record.profile : undefined,
          );
        });
      const { github } = this.#options;
      const applied = await (isOnlyApply ? apply(github) : withReadLimit(github, 1, apply));
      const repository = entry.repository.toLowerCase();
      const written: WrittenApply | undefined =
        entry.record === undefined
          ? undefined
          : {
              id: entry.id,
              position: entry.position,
              repository: entry.repository,
              record: entry.record,
              authoritative: entry.plan.authoritative ?? [],
              savedStateWhenWritten: this.#options.assignments.savedStateOf(entry.repository),
            };
      // The plan leaves the file at once. A file that can't be changed goes, since a later visit would write it again.
      const markedAsWritten =
        written === undefined
          ? Promise.resolve()
          : this.#keepWritten(written)
              .catch(() => rm(fileOf(entry.id), { force: true }))
              .catch(() => undefined);
      // What an earlier apply of the repository has yet to record is behind what this one wrote.
      this.#lastWritten.set(repository, entry.position);
      const earlierDropped = this.#dropUnrecorded([repository], { alsoNotYetTried: true }).catch(() => undefined);
      this.#options.assignments.fillers.forgetThoseSetSince(entry.repository, entry.plan.secrets, recordAfter);
      const recorded =
        written === undefined ? Promise.resolve(true) : this.#record(written, { commitAfter: recordAfter });
      this.#recording.add(entry.id);
      this.#entries.value = this.#entries.value.filter((other) => other.id !== entry.id);
      // The file goes once the record is saved, so an entry cut off before then is recorded by the next visit.
      recorded
        .then(async (saved) => {
          await Promise.all([markedAsWritten, earlierDropped]);
          if (saved || this.#lastWritten.get(repository) !== entry.position) {
            await rm(fileOf(entry.id), { force: true });
            return;
          }
          this.#unrecorded.set(repository, entry.id);
          const fileIsStillKept = await succeeds(readFile(fileOf(entry.id)));
          if (written !== undefined && fileIsStillKept) {
            // A change that was being saved while the apply was written may have been saved since.
            await this.#keepWritten({
              ...written,
              savedStateWhenWritten: this.#options.assignments.savedStateOf(entry.repository),
            });
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.#recording.delete(entry.id);
        });
      return { applied, recorded };
    } catch (error) {
      // Only a write that failed partway can have left something written by this try.
      const hasBegun = entry.hasBegun || error instanceof ApplyError;
      if (isSignedOut(error) || (error instanceof ApplyError && isSignedOut(error.cause))) {
        waiter?.reject(error);
        await this.#signInEnded(error, { id: entry.id, hasBegun });
        return undefined;
      }
      // Kept until a page that waits has shown it, so a page that moves on first loses nothing.
      const kept = this.#replace({ ...entry, hasBegun, problem: problemOf(entry, error) });
      this.#finished.value = new Map([...this.#finished.value, [entry.id, writes]]);
      this.#forgetValuesNoReviewTakesBack();
      waiter?.reject(error);
      await kept;
      return undefined;
    }
  }

  /** What is left stays queued, and is kept as waiting to be asked for, so the next sign-in doesn't write it unasked. */
  async #signInEnded(error: unknown, cutOff?: Pick<Entry, 'id' | 'hasBegun'>): Promise<void> {
    const left = this.#entries.value.filter((entry) => entry.problem === undefined);
    this.#entries.value = this.#entries.value.map((entry) =>
      entry.problem === undefined
        ? {
            ...entry,
            hasBegun: entry.id === cutOff?.id ? cutOff.hasBegun : entry.hasBegun,
            held: true,
            signInLost: true,
          }
        : entry,
    );
    const valuesForgotten = this.forgetSecretValues();
    this.#options.onSignedOut();
    for (const waiting of this.#waiters.values()) {
      waiting.reject(error);
    }
    this.#waiters.clear();
    // Signing out takes the pages away, so the problems they waited to show are the next sign-in's to show.
    this.#watched.value = new Map();
    await Promise.all([valuesForgotten, ...left.map((entry) => this.#keepIfQueued(entry.id))]).catch(() => undefined);
  }

  /** With `onlyOverSavedState`, a repository whose saved profiles are no longer that is left as it is, which counts as saved. */
  async #record(
    { record, repository, authoritative }: WrittenApply,
    { commitAfter, onlyOverSavedState }: Pick<RecordOptions, 'commitAfter' | 'onlyOverSavedState'>,
  ): Promise<boolean> {
    const { assignments } = this.#options;
    if (record.kind === 'compared') {
      return assignments
        .recordNothingToApply(new Map([[repository.toLowerCase(), record]]), { commitAfter })
        .catch(() => false);
    }
    const options = { notify: record.notify, commitAfter, onlyOverSavedState };
    try {
      return await (record.kind === 'applied'
        ? assignments.recordApplied(repository, record.versions, authoritative, options)
        : assignments.recordAdded(repository, record.profile, record.version, record.ownSettings, options));
    } catch {
      return false;
    }
  }
}

/** A queue nothing shares, for an apply that is given none: it runs only that apply's plans. */
export function pageQueue(github: GitHub, onSignedOut: () => void, assignments: ProfileAssignments): ApplyQueue {
  return new ApplyQueue({
    github,
    account: '',
    onSignedOut,
    assignments,
    now: Date.now,
    filesKept: () => Promise.resolve(),
    assignmentsLoaded: Promise.resolve(),
    profilesMoved: () => Promise.resolve(),
    hasUnsavedRecords: signal(false),
    onApplied: () => undefined,
  });
}
