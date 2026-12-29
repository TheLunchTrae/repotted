import { computed, signal } from '@preact/signals';
import { type CompanionFile, type ConfigChange, configCommitMessage, type GitHub, GitHubError } from '@repotted/core';
import * as z from 'zod/mini';

import { join } from '../../engine/path.js';
import { isSignedOut } from '../account/account.js';
import { messageOf } from '../failure.js';
import type { ProfilesSource } from '../profiles/profiles.js';
import { type IsVariable, isVariablePath } from '../repositories/assigned-variables.js';
import { readRepositoryFile, writeRepositoryFile } from '../storage/repository-files.js';
import { SerialQueue } from '../storage/serial-queue.js';
import { preferenceChanges } from './preference-changes.js';
import type { BrowserPreferences, Preferences } from './preferences.js';
import {
  assertNothingUnreadableIsReplaced,
  withEveryUnreadableEntryKept,
  withUnreadableEntriesKept,
} from './unreadable-entries.js';

/** Hidden, so a profile sync and the profile list leave it out. */
export const preferencesFile = '.repotted-preferences.json';

/** Returning undefined deletes the preference. */
export type Change = (current: unknown) => unknown;

const saved = z.record(z.string(), z.unknown());
// A save that loses to another one, here or elsewhere, reads the file again and tries again.
const maximumSaveAttempts = 3;

interface Place {
  readonly repository: string;
  readonly file: string;
}

export interface SaveOptions {
  readonly notify?: boolean;
  /** The commit waits for it, and takes every change made until then. The change shows at once all the same. */
  readonly commitAfter?: Promise<unknown> | undefined;
}

interface Pending {
  readonly place: Place;
  readonly key: string;
  readonly change: Change;
  readonly notify: boolean;
}

export interface PreferenceSaves {
  readonly repository: string;
  readonly changes: readonly ConfigChange[];
  /** Why they aren't saved, until they are tried again. */
  readonly problem: string | undefined;
}

interface Remote {
  /** Undefined when the repository lacks the file. */
  readonly sha: string | undefined;
  readonly values: Record<string, unknown>;
}

function placeOf(source: ProfilesSource): Place | undefined {
  return source.kind === 'repository'
    ? { repository: source.repository, file: join(source.path, preferencesFile) }
    : undefined;
}

/** Throws for a file it can't read, since a save made over it as if it were empty would lose what it holds. */
export function valuesIn(text = ''): Record<string, unknown> {
  if (text.trim() === '') {
    return {};
  }
  try {
    return saved.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(
      `Repotted can't read ${preferencesFile}, which should hold one JSON object. Correct or delete it there, then try again.`,
      { cause: error },
    );
  }
}

function samePlace(left: Place | undefined, right: Place | undefined): boolean {
  return left?.repository === right?.repository && left?.file === right?.file;
}

/** The values with keys in order, so the file changes only where a value does. */
function stringify(values: Record<string, unknown>): string {
  const sorted = Object.fromEntries(Object.entries(values).sort(([left], [right]) => (left < right ? -1 : 1)));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

function withChanges(values: Record<string, unknown>, changes: readonly Pending[]): Record<string, unknown> {
  let next = values;
  for (const { key, change } of changes) {
    const value = change(next[key]);
    next = Object.fromEntries(Object.entries(next).filter(([other]) => other !== key));
    if (value !== undefined) {
      next[key] = value;
    }
  }
  return withEveryUnreadableEntryKept(values, next);
}

/**
 * While profiles are kept in a config repository, the preferences are
 * committed to `preferencesFile` beside them; otherwise they are kept in
 * this browser. Reading one inside a computed tracks it, so a value that
 * arrives from the repository updates what depends on it.
 *
 * A change made here is kept as the change, not its result, and is made again
 * onto the file as it is when it is saved. So a change to one name in a list
 * keeps the names another browser added since this one read the file, or
 * before it finished reading it.
 */
export class SharedPreferences implements Preferences {
  readonly error = signal<string | undefined>(undefined);

  readonly #github: GitHub;
  readonly #browser: BrowserPreferences;
  readonly #onSignedOut: () => void;
  readonly #onSaved: ((keys: readonly string[], destination: 'browser' | 'repository') => void) | undefined;
  #isVariable: IsVariable = isVariablePath;
  readonly #queue = new SerialQueue();
  /** Counts each change, so a read in a computed runs again after one. */
  readonly #version = signal(0);
  /** Undefined while the preferences are kept in this browser. */
  #place: Place | undefined;
  readonly #savesUnderWay = signal(0);
  #fileAsLastReadOrSaved: Record<string, unknown> = {};
  #fileWithPendingChanges: Record<string, unknown> = {};
  /** In the order they were made. A change for a file no longer used stays until it is saved there. */
  #pending: readonly Pending[] = [];
  #readUnderWay: Promise<void> | undefined;

  /** The changes the config repository doesn't have yet. This browser keeps them only while the tab is open. */
  readonly savesToGitHub = computed((): PreferenceSaves | undefined => {
    this.#rerunReaderOnChange();
    const problem = this.#savesUnderWay.value > 0 ? undefined : this.error.value;
    if (this.#place === undefined) {
      return undefined;
    }
    const changes = preferenceChanges(this.#fileAsLastReadOrSaved, this.#fileWithPendingChanges, this.#isVariable);
    return changes.length > 0 ? { repository: this.#place.repository, changes, problem } : undefined;
  });
  readonly savingToGitHub = computed(
    () => this.savesToGitHub.value !== undefined && this.savesToGitHub.value.problem === undefined,
  );

  constructor(
    github: GitHub,
    browser: BrowserPreferences,
    onSignedOut: () => void,
    onSaved?: (keys: readonly string[], destination: 'browser' | 'repository') => void,
  ) {
    this.#onSaved = onSaved;
    this.#github = github;
    this.#browser = browser;
    this.#onSignedOut = onSignedOut;
  }

  /** How a commit tells the variables from the profiles in what is assigned, better than by their places. */
  tellVariablesBy(isVariable: IsVariable): void {
    this.#isVariable = isVariable;
  }

  use(source: ProfilesSource): Promise<void> {
    const place = placeOf(source);
    if (samePlace(place, this.#place)) {
      return this.#readUnderWay ?? Promise.resolve();
    }
    this.#place = place;
    this.#fileAsLastReadOrSaved = {};
    this.#readUnderWay = undefined;
    this.error.value = undefined;
    this.#changed();
    return this.reload();
  }

  reload(): Promise<void> {
    const place = this.#place;
    if (place === undefined) {
      return Promise.resolve();
    }
    if (this.#readUnderWay !== undefined) {
      return this.#readUnderWay;
    }
    const reading: Promise<void> = this.#queue
      .run(async () => {
        try {
          const remote = await this.#fetch(place);
          if (samePlace(this.#place, place)) {
            this.#fileAsLastReadOrSaved = remote.values;
            this.#changed();
            if (this.#pending.some((pending) => samePlace(pending.place, place))) {
              // Changes a save failed to commit try again, and keep showing why until they are saved.
              this.#queueSave(place).catch(() => undefined);
            } else {
              this.error.value = undefined;
            }
          }
        } catch (error) {
          this.#failed(place, error, `Couldn't read your preferences from ${place.repository}`);
        }
      })
      .finally(() => {
        if (this.#readUnderWay === reading) {
          this.#readUnderWay = undefined;
        }
      });
    this.#readUnderWay = reading;
    return reading;
  }

  read(key: string): unknown {
    this.#rerunReaderOnChange();
    return this.#place === undefined ? this.#browser.read(key) : this.#fileWithPendingChanges[key];
  }

  /** As it was last read or saved, without the changes that wait to be saved. */
  readSaved(key: string): unknown {
    this.#rerunReaderOnChange();
    return this.#place === undefined ? this.#browser.read(key) : this.#fileAsLastReadOrSaved[key];
  }

  hasPending(key: string): boolean {
    this.#rerunReaderOnChange();
    return this.#pending.some((pending) => pending.key === key && samePlace(pending.place, this.#place));
  }

  /** Whether `saving`, a save of the key, went well. A commit goes on behind the page, and the header's card says how it ends. */
  wasKept(key: string, saving: Promise<boolean>): Promise<boolean> {
    return this.hasPending(key) ? Promise.resolve(true) : saving;
  }

  write(key: string, value: unknown): void {
    this.update(key, () => value);
  }

  update(key: string, change: Change): void {
    this.save(key, change).catch(() => undefined);
  }

  async save(key: string, change: Change, { notify = true, commitAfter }: SaveOptions = {}): Promise<boolean> {
    const place = this.#place;
    if (place === undefined) {
      const current = this.#browser.read(key);
      const value = withUnreadableEntriesKept(key, current, change(current));
      const written = this.#browser.write(key, value);
      if (written && notify) {
        this.#onSaved?.([key], 'browser');
      }
      this.#version.value += 1;
      return written;
    }
    this.#pending = [...this.#pending, { place, key, change, notify }];
    this.#changed();
    if (commitAfter !== undefined) {
      await commitAfter.catch(() => undefined);
    }
    // Changes made while one saves wait their turn and go in one commit. A save reports its own failure in error.
    return this.#queueSave(place);
  }

  async trySavingAgain(): Promise<void> {
    if (this.#place !== undefined) {
      await this.#queueSave(this.#place);
    }
  }

  /** Goes back to what the config repository has, where it couldn't get the changes. */
  async discardUnsaved(): Promise<void> {
    if (this.savesToGitHub.value?.problem !== undefined) {
      this.#pending = this.#pending.filter((pending) => !samePlace(pending.place, this.#place));
      this.error.value = undefined;
      this.#changed();
      // The file may never have been read, when what refused the changes refused that too.
      await this.reload();
    }
  }

  #queueSave(place: Place): Promise<boolean> {
    return this.#queueWrite(() => this.#save(place));
  }

  async #queueWrite<Result>(write: () => Promise<Result>): Promise<Result> {
    this.#savesUnderWay.value += 1;
    try {
      return await this.#queue.run(write);
    } finally {
      this.#savesUnderWay.value -= 1;
    }
  }

  /**
   * Makes a change that has to land in one commit with something else, which
   * `commit` makes with the file it is given. Unlike `save`, a commit that
   * fails leaves nothing to try again, and throws; the file shows as it is
   * then. The changes still waiting to be saved go with it.
   * `asIfAlreadySaved` makes the part of the change that the commit names in
   * another way, so its message doesn't list that part again. It is made
   * again after each change that was made here while the commit was under way,
   * since that one was made from what showed before the commit.
   */
  saveInCommit(
    source: ProfilesSource,
    change: (values: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>,
    commit: (file: CompanionFile) => Promise<void>,
    asIfAlreadySaved: typeof change = (values) => values,
    applyToLaterChange: typeof change = asIfAlreadySaved,
  ): Promise<void> {
    return this.#queueWrite(async () => {
      const place = placeOf(source);
      if (place === undefined || !samePlace(place, this.#place)) {
        throw new Error('Where profiles are kept changed. Try again.');
      }
      const waiting = this.#pending.filter((pending) => samePlace(pending.place, place));
      let read: Record<string, unknown> | undefined;
      let committed: Record<string, unknown> = {};
      try {
        await commit({
          file: preferencesFile,
          change: (text) => {
            const current = valuesIn(text);
            read = current;
            committed = withEveryUnreadableEntryKept(current, change(withChanges(current, waiting)));
            assertNothingUnreadableIsReplaced(preferencesFile, current, committed);
            const alreadySaved = withEveryUnreadableEntryKept(current, asIfAlreadySaved(current));
            return stringify(committed) === stringify(current)
              ? undefined
              : { text: stringify(committed), changes: preferenceChanges(alreadySaved, committed, this.#isVariable) };
          },
        });
      } catch (error) {
        // Read again, since a commit whose answer was lost may have landed.
        const now = isSignedOut(error)
          ? read
          : await this.#fetch(place).then(
              ({ values }) => values,
              () => read,
            );
        if (now !== undefined && samePlace(this.#place, place)) {
          this.#fileAsLastReadOrSaved = now;
          this.#changed();
        }
        throw error;
      }
      this.#pending = this.#pending.map((pending) =>
        waiting.includes(pending) || !samePlace(pending.place, place)
          ? pending
          : {
              ...pending,
              change: (current) => applyToLaterChange({ [pending.key]: pending.change(current) })[pending.key],
            },
      );
      this.#landed(place, waiting, committed);
    });
  }

  #landed(place: Place, changes: readonly Pending[], values: Record<string, unknown>): void {
    this.#pending = this.#pending.filter((pending) => !changes.includes(pending));
    if (samePlace(this.#place, place)) {
      this.#fileAsLastReadOrSaved = values;
      this.error.value = undefined;
      this.#changed();
      const keys = [...new Set(changes.filter((change) => change.notify).map((change) => change.key))];
      if (keys.length > 0) {
        this.#onSaved?.(keys, 'repository');
      }
    }
  }

  /** Called while a computed reads a preference, so that computed runs again when one changes. */
  #rerunReaderOnChange(): void {
    this.#version.valueOf();
  }

  #changed(): void {
    const place = this.#place;
    this.#fileWithPendingChanges = withChanges(
      this.#fileAsLastReadOrSaved,
      this.#pending.filter((pending) => samePlace(pending.place, place)),
    );
    this.#version.value += 1;
  }

  async #save(place: Place): Promise<boolean> {
    const changes = this.#pending.filter((pending) => samePlace(pending.place, place));
    if (changes.length === 0) {
      return samePlace(this.#place, place);
    }
    try {
      let merged: Record<string, unknown> | undefined;
      for (let attempt = 1; merged === undefined; attempt += 1) {
        const remote = await this.#fetch(place);
        const next = withChanges(remote.values, changes);
        assertNothingUnreadableIsReplaced(preferencesFile, remote.values, next);
        try {
          if (stringify(next) !== stringify(remote.values)) {
            await writeRepositoryFile(this.#github, place.repository, place.file, {
              text: stringify(next),
              sha: remote.sha,
              message: configCommitMessage(preferenceChanges(remote.values, next, this.#isVariable)),
            });
          }
          merged = next;
        } catch (error) {
          // GitHub answers 409 when the file changed since it was read, and 422 when it was made meanwhile.
          const lost = error instanceof GitHubError && (error.status === 409 || error.status === 422);
          if (!lost || attempt === maximumSaveAttempts) {
            throw error;
          }
        }
      }
      this.#landed(place, changes, merged);
      return samePlace(this.#place, place);
    } catch (error) {
      // The changes stay, so the next save tries them again.
      this.#failed(place, error, `Couldn't save your preferences to ${place.repository}`);
      return false;
    }
  }

  async #fetch(place: Place): Promise<Remote> {
    const file = await readRepositoryFile(this.#github, place.repository, place.file);
    return { sha: file?.sha, values: valuesIn(file?.text) };
  }

  #failed(place: Place, error: unknown, what: string): void {
    if (isSignedOut(error)) {
      this.#onSignedOut();
    } else if (samePlace(this.#place, place)) {
      this.error.value = `${what}: ${messageOf(error)}`;
    }
  }
}
