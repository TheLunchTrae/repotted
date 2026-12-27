import { computed, signal } from '@preact/signals';
import { errorInCauseChain, type GitHub, GitHubError, sameName } from '@repotted/core';
import * as z from 'zod/mini';

import { SessionUnavailableError } from '../account/session.js';
import { failureMessage } from '../failure.js';
import type { Profiles } from './profiles.js';

type RepositoryVisibility = 'private' | 'public';

interface NewConfigRepository {
  readonly name: string;
  readonly visibility: RepositoryVisibility;
  /** Copies the profiles kept now into it. */
  readonly addProfiles: boolean;
}

interface CreatedRepository {
  readonly repository: string;
  readonly visibility: RepositoryVisibility;
}

export type CreationProblem =
  | { readonly kind: 'failed'; readonly message: string }
  /** `maybeByLastTry` when GitHub never confirmed a try with the same name, which then may have created it. */
  | { readonly kind: 'name taken'; readonly repository: string; readonly maybeByLastTry: boolean }
  | { readonly kind: 'not allowed'; readonly message: string };

const suggested: NewConfigRepository = { name: 'repotted-config', visibility: 'private', addProfiles: true };

const createdRepository = z.object({ full_name: z.string(), private: z.boolean() });

/** GitHub would put hyphens in place of anything else, and create a repository of another name. */
function nameProblem(name: string): string | undefined {
  return /^[\w.-]{1,100}$/u.test(name) && !/^\.+$|\.git$/iu.test(name)
    ? undefined
    : 'Name the repository with up to 100 letters, digits, hyphens, underscores, and periods, such as repotted-config.';
}

/**
 * Creates a repository in the user's own account and moves the profiles into
 * it. One that is created but can't take the profiles yet stays in `created`,
 * so trying again never creates a second.
 */
export class ConfigCreation {
  readonly asked = signal(suggested);
  readonly working = signal<'creating' | 'connecting' | undefined>(undefined);
  readonly created = signal<CreatedRepository | undefined>(undefined);
  readonly problem = signal<CreationProblem | undefined>(undefined);
  /** Something was asked for that the user hasn't seen through or put off, whatever page they looked at since. */
  readonly unfinished = computed(
    () => this.working.value !== undefined || this.created.value !== undefined || this.problem.value !== undefined,
  );

  readonly #github: GitHub;
  readonly #login: string;
  readonly #profiles: Profiles;
  readonly #onSignedOut: () => void;
  readonly #onCreated: () => void;
  /** The repository last asked for without an answer from GitHub. */
  #unconfirmed: string | undefined;

  /** `onCreated` hears of a new repository after the first try to move the profiles into it. */
  constructor(github: GitHub, login: string, profiles: Profiles, onSignedOut: () => void, onCreated: () => void) {
    this.#github = github;
    this.#login = login;
    this.#profiles = profiles;
    this.#onSignedOut = onSignedOut;
    this.#onCreated = onCreated;
  }

  ask(changes: Partial<NewConfigRepository>): void {
    this.asked.value = { ...this.asked.value, ...changes };
  }

  /** Answers the repository that the profiles are now in, if they are. */
  async create(): Promise<string | undefined> {
    if (this.working.value !== undefined) {
      return undefined;
    }
    this.problem.value = undefined;
    try {
      if (this.created.value !== undefined) {
        return await this.#connect(this.created.value.repository);
      }
      this.working.value = 'creating';
      const created = await this.#createOnGitHub();
      if (created === undefined) {
        return undefined;
      }
      this.#unconfirmed = undefined;
      this.created.value = created;
      const connected = await this.#connect(created.repository);
      this.#onCreated();
      return connected;
    } finally {
      this.working.value = undefined;
    }
  }

  /** A repository that was created stays on GitHub. */
  forget(): void {
    if (this.working.value === undefined) {
      this.asked.value = suggested;
      this.created.value = undefined;
      this.problem.value = undefined;
    }
  }

  async #connect(repository: string): Promise<string | undefined> {
    this.working.value = 'connecting';
    const message = await this.#profiles.connect(repository, '', this.asked.value.addProfiles);
    if (message !== undefined) {
      this.problem.value = { kind: 'failed', message };
      return undefined;
    }
    this.created.value = undefined;
    return repository;
  }

  async #createOnGitHub(): Promise<CreatedRepository | undefined> {
    const name = this.asked.value.name.trim();
    const { visibility } = this.asked.value;
    const heldBack = nameProblem(name) ?? (await this.#profiles.whyHeldBack());
    if (heldBack !== undefined) {
      this.problem.value = { kind: 'failed', message: heldBack };
      return undefined;
    }
    try {
      const answer = createdRepository.parse(
        await this.#github.request('POST', '/user/repos', { name, private: visibility === 'private' }),
      );
      return { repository: answer.full_name, visibility: answer.private ? 'private' : 'public' };
    } catch (error) {
      this.problem.value = this.#problemOf(error, `${this.#login}/${name}`);
      return undefined;
    }
  }

  #problemOf(error: unknown, repository: string): CreationProblem {
    const message = failureMessage(error, this.#onSignedOut);
    // Without a sign-in to use, nothing was sent.
    const reachedGitHub = errorInCauseChain(error, SessionUnavailableError) === undefined;
    if (reachedGitHub && (!(error instanceof GitHubError) || !error.receivedResponse || error.status >= 500)) {
      this.#unconfirmed = repository;
      return {
        kind: 'failed',
        message: `GitHub didn't confirm it, so ${repository} may have been created. Try again with the same name: if it is there, nothing more is created. (${message})`,
      };
    }
    if (error instanceof GitHubError && error.status === 422 && /already exists/iu.test(message)) {
      const maybeByLastTry = this.#unconfirmed !== undefined && sameName(this.#unconfirmed, repository);
      if (maybeByLastTry) {
        this.#onCreated();
      }
      return { kind: 'name taken', repository, maybeByLastTry };
    }
    if (error instanceof GitHubError && ((error.status === 403 && !error.rateLimited) || error.status === 404)) {
      return { kind: 'not allowed', message };
    }
    return { kind: 'failed', message: `Nothing was created: ${message}` };
  }
}
