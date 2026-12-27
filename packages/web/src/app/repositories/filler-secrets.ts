import { computed } from '@preact/signals';
import {
  changesWholeEntry,
  type ConfigChange,
  environmentKey,
  type NamedSecret,
  type Plan,
  type SecretPlace,
} from '@repotted/core';
import * as z from 'zod/mini';

import { secretInWords, secretPlaceKey } from '../apply/secret-values.js';
import { readableEntries } from '../preferences/readable-entries.js';
import type { SharedPreferences } from '../preferences/shared-preferences.js';

/**
 * By repository, in lower case, the secrets that Repotted set to the filler value. GitHub says when a secret was last
 * set and never what it holds, so one holds filler as long as GitHub's time is still the one here.
 */
export const fillerSecretsKey = 'filler-secrets';

const savedFillerSecret = z.object({
  name: z.string(),
  environment: z.optional(z.string()),
  /** GitHub's own time of the write. */
  setAt: z.string(),
});

export const savedFillerSecrets = z.array(savedFillerSecret);

export type FillerSecret = z.infer<typeof savedFillerSecret>;

type ByRepository = Readonly<Record<string, readonly FillerSecret[]>>;

function fillerSecretsIn(value: unknown): ByRepository {
  return readableEntries(savedFillerSecrets, value);
}

function isAt(place: SecretPlace): (filler: FillerSecret) => boolean {
  return (filler) => secretPlaceKey(filler) === secretPlaceKey(place);
}

function isSameRecord(left: FillerSecret, right: FillerSecret): boolean {
  return isAt(left)(right) && left.setAt === right.setAt;
}

function isAtLeastAsNew(other: FillerSecret, filler: FillerSecret): boolean {
  return isAt(filler)(other) && Date.parse(other.setAt) >= Date.parse(filler.setAt);
}

/** What saving `filler-secrets` changes, for the commit's message. */
export function fillerSecretChanges(beforeValue: unknown, afterValue: unknown): ConfigChange[] {
  const before = fillerSecretsIn(beforeValue);
  const after = fillerSecretsIn(afterValue);
  const repositories = [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted();
  return repositories.flatMap((repository) => {
    const [had, has] = [before[repository] ?? [], after[repository] ?? []];
    const named = (action: string, fillers: readonly FillerSecret[]): ConfigChange[] =>
      fillers.map((filler) => ({
        action,
        noun: 'secret',
        nouns: 'secrets',
        nounQualifier: 'as filler',
        name: `${secretInWords(filler)} in ${repository}`,
      }));
    return [
      ...named(
        'Mark',
        has.filter((filler) => !had.some((other) => isSameRecord(filler, other))),
      ),
      ...named(
        'Unmark',
        had.filter((filler) => !has.some(isAt(filler))),
      ),
    ];
  });
}

export interface FillerRecords {
  holds: (repository: string, secret: NamedSecret) => boolean;
  /**
   * `isKept` says whether the record counts from now on. While it is still on its way to GitHub, the header's card
   * says how that ends, and `saved` answers whether it got there.
   */
  record: (
    repository: string,
    filler: FillerSecret,
    commitAfter?: Promise<unknown>,
  ) => { readonly isKept: boolean; readonly saved: Promise<boolean> };
  /** For a secret that was given a real value, which could be in the same second as the filler. */
  forget: (repository: string, place: SecretPlace, commitAfter?: Promise<unknown>) => void;
  /** Goes by what an apply's plan found and changed, so it asks GitHub nothing. */
  forgetThoseGone: (
    repository: string,
    found: Pick<Plan, 'secrets' | 'changes'>,
    commitAfter?: Promise<unknown>,
  ) => void;
}

export const noFillerRecords: FillerRecords = {
  holds: () => false,
  record: () => ({ isKept: true, saved: Promise.resolve(true) }),
  forget: () => undefined,
  forgetThoseGone: () => undefined,
};

export class FillerSecrets implements FillerRecords {
  readonly #preferences: Pick<SharedPreferences, 'read' | 'save'>;

  constructor(preferences: Pick<SharedPreferences, 'read' | 'save'>) {
    this.#preferences = preferences;
  }

  readonly #byRepository = computed(() => fillerSecretsIn(this.#preferences.read(fillerSecretsKey)));

  #of(repository: string): readonly FillerSecret[] {
    return this.#byRepository.value[repository.toLowerCase()] ?? [];
  }

  holds(repository: string, secret: NamedSecret): boolean {
    return (
      secret.state === 'set' &&
      this.#of(repository).some((filler) => isSameRecord(filler, { ...secret, setAt: secret.updated_at }))
    );
  }

  /** Leaves a later record of the secret, as another browser may have made. */
  record(repository: string, filler: FillerSecret, commitAfter?: Promise<unknown>) {
    const saved = this.#change(repository, commitAfter, (fillers) =>
      fillers.some((other) => isAtLeastAsNew(other, filler))
        ? fillers
        : [...fillers.filter((other) => !isAt(filler)(other)), filler],
    );
    // A change shows as soon as it is made, unless the browser refused to keep it.
    return { isKept: this.#of(repository).some((other) => isAtLeastAsNew(other, filler)), saved };
  }

  forget(repository: string, place: SecretPlace, commitAfter?: Promise<unknown>): void {
    this.#drop(repository, isAt(place), commitAfter);
  }

  forgetThoseGone(
    repository: string,
    { secrets, changes }: Pick<Plan, 'secrets' | 'changes'>,
    commitAfter?: Promise<unknown>,
  ): void {
    const deletedEnvironments = new Set(
      changes.flatMap((change) =>
        change.section === 'environments' && change.action === 'delete' && changesWholeEntry(change)
          ? [environmentKey(change.entry.name)]
          : [],
      ),
    );
    this.#drop(
      repository,
      (filler) => {
        const found = secrets.find((secret) => isAt(secret)(filler));
        return (
          found?.state === 'missing' ||
          // A later record is of a write that the plan hasn't seen.
          (found?.state === 'set' && Date.parse(filler.setAt) < Date.parse(found.updated_at)) ||
          (filler.environment !== undefined && deletedEnvironments.has(environmentKey(filler.environment)))
        );
      },
      commitAfter,
    );
  }

  /** Saves nothing when there is nothing to drop, and leaves a record that another browser made since. */
  #drop(
    repository: string,
    isDropped: (filler: FillerSecret) => boolean,
    commitAfter: Promise<unknown> | undefined,
  ): void {
    const dropped = this.#of(repository).filter(isDropped);
    if (dropped.length > 0) {
      this.#change(repository, commitAfter, (fillers) =>
        fillers.filter((filler) => !dropped.some((other) => isSameRecord(filler, other))),
      ).catch(() => undefined);
    }
  }

  #change(
    repository: string,
    commitAfter: Promise<unknown> | undefined,
    change: (fillers: readonly FillerSecret[]) => readonly FillerSecret[],
  ): Promise<boolean> {
    const key = repository.toLowerCase();
    return this.#preferences.save(
      fillerSecretsKey,
      (saved) => {
        const { [key]: fillers = [], ...others } = fillerSecretsIn(saved);
        const changed = change(fillers);
        const all = changed.length === 0 ? others : { ...others, [key]: changed };
        return Object.keys(all).length === 0 ? undefined : all;
      },
      { commitAfter },
    );
  }
}
