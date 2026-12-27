import { computed, signal } from '@preact/signals';
import {
  type BatchPlan,
  createBatch,
  createStagedApply,
  type GitHub,
  permissionsInProse,
  permissionsMissingForProfilePart,
  type Plan,
  planBatch,
  sameName,
  variableOrSecretKey,
} from '@repotted/core';

import { mkdir, rm } from '../../engine/files.js';
import { messageOf } from '../failure.js';
import type { ProfileAssignments } from '../repositories/assignment-review.js';
import type { ComparedVersions } from '../repositories/repository-profiles.js';
import type { ReachedPlace, ReachedRepository, SavedVariable, VariablePlace } from '../repositories/variable-reach.js';
import { until } from '../until.js';
import type { ApplyQueue, VariableUpdateScope } from './apply-queue.js';

type Change = Plan['changes'][number];

/** A place whose value on GitHub isn't the new one. */
export interface PlaceToUpdate extends ReachedPlace {
  readonly id: string;
  /** Undefined when GitHub has no such variable there, or couldn't be asked. */
  readonly valueOnGitHub: string | undefined;
  /** Undefined when the place can't be written, which `problem` then explains. */
  readonly change: Change | undefined;
  readonly problem: string | undefined;
  /** GitHub has the value from before the save, or the one Repotted last applied. */
  readonly hasEarlierValue: boolean;
}

interface ReadRepository {
  readonly reached: ReachedRepository;
  readonly toUpdate: readonly PlaceToUpdate[];
  /** Those of `toUpdate`, in the order that planning them again gives them. */
  readonly changes: readonly Change[];
  /** Those in an environment that GitHub doesn't have yet, which only a review makes. */
  readonly needsReview: readonly VariablePlace[];
  readonly upToDate: readonly VariablePlace[];
  /** To record once every place has the new value. */
  readonly record: ComparedVersions;
}

export type VariableUpdateState =
  /** For applies of its repositories that are still to be written, which can change the values to read. */
  | { readonly kind: 'waiting'; readonly variable: SavedVariable }
  | { readonly kind: 'reading'; readonly variable: SavedVariable }
  | {
      readonly kind: 'read';
      readonly variable: SavedVariable;
      readonly repositories: readonly ReadRepository[];
      readonly problem: string | undefined;
    };

type MemberPlan = BatchPlan['plans'][number];

/** The one-off edits that set the variable in these places and nothing else. */
function settingOnlyThe(
  { name, to: value }: SavedVariable,
  places: readonly VariablePlace[],
): Pick<Plan['desired'], 'variables' | 'environments'> {
  const variables = [{ name, value }];
  const environments = places.flatMap(({ environment }) =>
    environment === undefined ? [] : [{ name: environment, variables }],
  );
  return {
    ...(places.some(({ environment }) => environment === undefined) ? { variables } : {}),
    ...(environments.length > 0 ? { environments } : {}),
  };
}

function scopeOf({ name }: SavedVariable, { places }: ReachedRepository): VariableUpdateScope {
  return {
    variable: variableOrSecretKey(name),
    places: places.map(({ environment = '' }) => environment.toLowerCase()),
  };
}

const inTheWay = {
  held: 'An earlier apply to this repository is waiting. Continue or discard it in the header first.',
  failed: 'An earlier apply to this repository failed. Try it again or dismiss it in the header first.',
} as const;

function isAboutEnvironment({ environment }: VariablePlace, name: string | undefined): boolean {
  return environment !== undefined && name !== undefined && sameName(environment, name);
}

type FoundPlace =
  | { readonly kind: 'up-to-date' }
  | { readonly kind: 'needs-review' }
  | { readonly kind: 'can-write'; readonly change: Change }
  | { readonly kind: 'cannot-write'; readonly change: Change | undefined; readonly problem: string };

function findPlace(place: VariablePlace, { changes, warnings, locks, access }: MemberPlan): FoundPlace {
  const section = place.environment === undefined ? 'variables' : 'environments';
  const refusal = warnings.find(
    (warning) =>
      warning.section === section &&
      warning.cause !== undefined &&
      (place.environment === undefined || warning.key === undefined || isAboutEnvironment(place, warning.key)),
  );
  const ofPlace = changes.filter(
    (change) =>
      change.section === section && (place.environment === undefined || isAboutEnvironment(place, change.entry.name)),
  );
  const change = ofPlace.find((item) => place.environment === undefined || item.entry?.variable !== undefined);
  const missingPermissions = permissionsMissingForProfilePart(
    access.app,
    section,
    place.environment === undefined ? undefined : 'variables',
  );
  const problem =
    missingPermissions.length > 0
      ? `The Repotted App doesn't have the ${permissionsInProse(missingPermissions)} here.`
      : (refusal?.message ??
        locks.find((lock) => change !== undefined && lock.change === changes.indexOf(change))?.reason);
  if (problem !== undefined) {
    return { kind: 'cannot-write', change, problem };
  }
  if (ofPlace.some((item) => item !== change)) {
    return { kind: 'needs-review' };
  }
  return change === undefined ? { kind: 'up-to-date' } : { kind: 'can-write', change };
}

function valueReplacedBy(change: Change | undefined): string | undefined {
  const from = change?.fields.find(({ field }) => field === 'value')?.from;
  return typeof from === 'string' ? from : undefined;
}

async function placeToUpdate(
  place: ReachedPlace,
  found: Extract<FoundPlace, { readonly change: unknown }>,
  { from }: SavedVariable,
): Promise<PlaceToUpdate> {
  const valueOnGitHub = valueReplacedBy(found.change);
  return {
    ...place,
    id: `${place.repository}/${place.environment ?? ''}`,
    valueOnGitHub,
    change: found.change,
    problem: found.kind === 'cannot-write' ? found.problem : undefined,
    hasEarlierValue:
      valueOnGitHub !== undefined && (valueOnGitHub === from || (await place.wasLastAppliedWith(valueOnGitHub))),
  };
}

/** Each place the new value of a shared variable reaches, read from GitHub, to write that variable alone where it is selected. */
export class VariableUpdate {
  readonly state = signal<VariableUpdateState | undefined>(undefined);
  readonly selected = signal<ReadonlySet<string>>(new Set());

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  readonly #assignments: ProfileAssignments;
  readonly #queue: ApplyQueue;

  constructor(github: GitHub, onSignedOut: () => void, assignments: ProfileAssignments, queue: ApplyQueue) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
    this.#assignments = assignments;
    this.#queue = queue;
  }

  readonly #repositories = computed(() => {
    const state = this.state.value;
    return state?.kind === 'read' ? state.repositories : [];
  });

  readonly placesToUpdate = computed(() => this.#repositories.value.flatMap((repository) => repository.toUpdate));
  readonly placesUpToDate = computed(() => this.#repositories.value.flatMap((repository) => repository.upToDate));
  readonly placesNeedingReview = computed(() =>
    this.#repositories.value.flatMap((repository) => repository.needsReview),
  );

  readonly repositoriesSelected = computed(
    () =>
      this.#repositories.value.filter(({ toUpdate }) => toUpdate.some(({ id }) => this.selected.value.has(id))).length,
  );

  select(id: string, isSelected: boolean): void {
    const others = [...this.selected.value].filter((other) => other !== id);
    this.selected.value = new Set(isSelected ? [...others, id] : others);
  }

  async open(variable: SavedVariable): Promise<void> {
    this.selected.value = new Set();
    const names = variable.repositories.map(({ repository }) => repository);
    if (this.#queue.isToWriteTo(names)) {
      const waiting: VariableUpdateState = { kind: 'waiting', variable };
      this.state.value = waiting;
      await until(() => this.state.value !== waiting || !this.#queue.isToWriteTo(names));
      if (this.state.peek() !== waiting) {
        return;
      }
    }
    const reading: VariableUpdateState = { kind: 'reading', variable };
    this.state.value = reading;
    const read = await this.#read(variable).then(
      (repositories) => ({ repositories, problem: undefined }),
      (error: unknown) => ({ repositories: [], problem: messageOf(error) }),
    );
    if (this.state.peek() !== reading) {
      return;
    }
    this.selected.value = new Set(
      read.repositories.flatMap(({ toUpdate }) =>
        toUpdate.flatMap(({ id, change, problem, hasEarlierValue }) =>
          change !== undefined && problem === undefined && hasEarlierValue ? [id] : [],
        ),
      ),
    );
    this.state.value = { kind: 'read', variable, ...read };
    const upToDate = read.repositories.filter(
      ({ toUpdate, needsReview }) => toUpdate.length === 0 && needsReview.length === 0,
    );
    await Promise.all([
      ...upToDate.map(({ reached }) => this.#queue.dropSupersededBy(reached.repository, scopeOf(variable, reached))),
      this.#assignments.recordNothingToApply(
        new Map(upToDate.map(({ reached, record }) => [reached.repository.toLowerCase(), record] as const)),
      ),
    ]).catch(() => undefined);
  }

  close(): void {
    this.state.value = undefined;
  }

  /**
   * Queues one apply for each repository with a place selected. No page waits
   * for them, so the header's card and the queue's confirmation say how they end.
   * The question stays until its dialog closes, which gives the keyboard back its place.
   */
  update(): void {
    const state = this.state.peek();
    if (state?.kind !== 'read') {
      return;
    }
    const { variable, repositories } = state;
    for (const { reached, toUpdate, changes: plannedChanges, needsReview, record } of repositories) {
      const chosen = toUpdate.filter(({ id }) => this.selected.peek().has(id));
      const changes = plannedChanges.filter((change) => chosen.some((place) => place.change === change));
      if (changes.length > 0) {
        this.#queue
          .add(
            {
              repository: reached.repository,
              profileName: variable.name,
              plan: {
                repository: reached.repository,
                desired: settingOnlyThe(variable, chosen),
                changes,
                secrets: [],
                skipped: [],
                warnings: [],
              },
              assignmentKey: reached.assignmentKey,
              record:
                chosen.length === toUpdate.length && needsReview.length === 0
                  ? {
                      kind: 'compared',
                      appliedBefore: record.appliedBefore.map((versions) => [...versions]),
                      versions: [...record.versions],
                    }
                  : undefined,
              variableUpdate: scopeOf(variable, reached),
            },
            this,
          )
          .catch(() => undefined);
      }
    }
    this.#queue.letGo(this);
  }

  async #read(variable: SavedVariable): Promise<readonly ReadRepository[]> {
    const folder = `/apply/${crypto.randomUUID()}`;
    try {
      await mkdir(folder, { recursive: true });
      const files = await Promise.all(
        variable.repositories.map(async ({ repository, places }, index) => {
          const file = `${folder}/${index}.yaml`;
          await createStagedApply(file, repository, [], [], settingOnlyThe(variable, places));
          return file;
        }),
      );
      const batch = `${folder}/batch`;
      await createBatch(batch, { join: files });
      const plan = await planBatch(this.#github, batch);
      if (plan.failures.some(({ error }) => error.kind === 'signed_out')) {
        this.#onSignedOut();
      }
      return await Promise.all(variable.repositories.map((reached) => this.#readRepository(variable, reached, plan)));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  async #readRepository(
    variable: SavedVariable,
    reached: ReachedRepository,
    { plans, failures }: BatchPlan,
  ): Promise<ReadRepository> {
    const planned = plans.find((member) => sameName(member.repository, reached.repository));
    const failure = failures.find((member) => sameName(member.repository, reached.repository));
    const queued = this.#queue.inTheWayOf(reached.repository, scopeOf(variable, reached));
    const findIn = (place: ReachedPlace): FoundPlace => {
      const at: FoundPlace =
        planned === undefined
          ? {
              kind: 'cannot-write',
              change: undefined,
              problem: `Couldn't read it from GitHub: ${failure?.error.message ?? 'no answer'}`,
            }
          : findPlace(place, planned);
      const change = 'change' in at ? at.change : undefined;
      if (reached.isArchived && at.kind !== 'up-to-date') {
        return { kind: 'cannot-write', change, problem: 'This repository is archived.' };
      }
      return queued !== undefined && at.kind === 'can-write'
        ? { kind: 'cannot-write', change, problem: inTheWay[queued] }
        : at;
    };
    const found = reached.places.map((place) => ({ place, found: findIn(place) }));
    const toUpdate = await Promise.all(
      found.flatMap(({ place, found: at }) =>
        at.kind === 'can-write' || at.kind === 'cannot-write' ? [placeToUpdate(place, at, variable)] : [],
      ),
    );
    const earlierValues = new Set([
      variable.from,
      ...toUpdate.flatMap(({ valueOnGitHub }) => (valueOnGitHub === undefined ? [] : [valueOnGitHub])),
    ]);
    return {
      reached,
      changes: planned?.changes ?? [],
      toUpdate,
      needsReview: found.flatMap(({ place, found: at }) => (at.kind === 'needs-review' ? [place] : [])),
      upToDate: found.flatMap(({ place, found: at }) => (at.kind === 'up-to-date' ? [place] : [])),
      record: {
        appliedBefore: await Promise.all([...earlierValues].map((value) => reached.versionsWith(value))),
        versions: await reached.versionsWith(variable.to),
      },
    };
  }
}
