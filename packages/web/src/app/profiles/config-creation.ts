import { computed, signal } from '@preact/signals';
import { type GitHub, GitHubError } from '@repotted/core';
import * as z from 'zod/mini';

import { failureMessage } from '../failure.js';
import type { Profiles } from './profiles.js';

export type NewRepositoryVisibility = 'private' | 'public';

export interface NewConfigRepository {
  readonly name: string;
  readonly visibility: NewRepositoryVisibility;
  /** Copies the profiles kept now into it. */
  readonly addProfiles: boolean;
}

export interface CreatedRepository {
  readonly repository: string;
  readonly visibility: NewRepositoryVisibility;
  readonly addProfiles: boolean;
}

export type CreationProblem =
  | { readonly kind: 'failed'; readonly message: string }
  /** The account has a repository of that name, which the user may want to use. */
  | { readonly kind: 'name taken'; readonly repository: string }
  | { readonly kind: 'not allowed'; readonly message: string };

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
  readonly working = signal<'creating' | 'connecting' | undefined>(undefined);
  readonly created = signal<CreatedRepository | undefined>(undefined);
  readonly problem = signal<CreationProblem | undefined>(undefined);
  readonly unfinished = computed(() => this.working.value !== undefined || this.created.value !== undefined);

  readonly #github: GitHub;
  readonly #login: string;
  readonly #profiles: Profiles;
  readonly #onSignedOut: () => void;
  readonly #onCreated: () => void;

  /** `onCreated` hears of a new repository once the first try to move the profiles into it has ended. */
  constructor(github: GitHub, login: string, profiles: Profiles, onSignedOut: () => void, onCreated: () => void) {
    this.#github = github;
    this.#login = login;
    this.#profiles = profiles;
    this.#onSignedOut = onSignedOut;
    this.#onCreated = onCreated;
  }

  /** Answers the repository that the profiles are now in, if they are. */
  create(asked: NewConfigRepository): Promise<string | undefined> {
    return this.#work(async () => {
      const isFirstTry = this.created.value === undefined;
      if (isFirstTry) {
        this.working.value = 'creating';
        await this.#create({ ...asked, name: asked.name.trim() });
      }
      const created = this.created.value;
      if (created === undefined) {
        return undefined;
      }
      this.working.value = 'connecting';
      const message = await this.#profiles.connect(created.repository, '', created.addProfiles);
      if (isFirstTry) {
        this.#onCreated();
      }
      if (message !== undefined) {
        this.problem.value = { kind: 'failed', message };
        return undefined;
      }
      this.created.value = undefined;
      return created.repository;
    });
  }

  /** The repository, if one was created, stays on GitHub. */
  forget(): void {
    if (this.working.value === undefined) {
      this.created.value = undefined;
      this.problem.value = undefined;
    }
  }

  async #work(work: () => Promise<string | undefined>): Promise<string | undefined> {
    if (this.working.value !== undefined) {
      return undefined;
    }
    this.problem.value = undefined;
    try {
      return await work();
    } finally {
      this.working.value = undefined;
    }
  }

  async #create({ name, visibility, addProfiles }: NewConfigRepository): Promise<void> {
    const refused = nameProblem(name) ?? (await this.#profiles.whyHeldBack());
    if (refused !== undefined) {
      this.problem.value = { kind: 'failed', message: refused };
      return;
    }
    try {
      const answer = createdRepository.parse(
        await this.#github.request('POST', '/user/repos', { name, private: visibility === 'private' }),
      );
      this.created.value = {
        repository: answer.full_name,
        visibility: answer.private ? 'private' : 'public',
        addProfiles,
      };
    } catch (error) {
      this.problem.value = this.#problemOf(error, `${this.#login}/${name}`);
    }
  }

  #problemOf(error: unknown, repository: string): CreationProblem {
    const message = failureMessage(error, this.#onSignedOut);
    if (!(error instanceof GitHubError) || !error.receivedResponse || error.status >= 500) {
      return {
        kind: 'failed',
        message: `GitHub's answer didn't arrive, so ${repository} may have been created. Try again with the same name: if it is there, nothing more is created. (${message})`,
      };
    }
    if (error.status === 422 && /already exists/iu.test(message)) {
      return { kind: 'name taken', repository };
    }
    if ((error.status === 403 && !error.rateLimited) || error.status === 404) {
      return { kind: 'not allowed', message };
    }
    return { kind: 'failed', message: `Nothing was created: ${message}` };
  }
}
