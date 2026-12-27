import { signal } from '@preact/signals';
import { type GitHub, parseRepo, readRepositoryVariables, sameName, type Variable } from '@repotted/core';

import { failureMessage } from '../failure.js';

export type VariablesRead =
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly variables: readonly Variable[] }
  | { readonly kind: 'failed'; readonly problem: string };

/** What one repository has on GitHub, read only when asked for. Another repository's takes its place. */
export class VariablesOnGitHub {
  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  readonly #read = signal<{ readonly repository: string; readonly state: VariablesRead } | undefined>(undefined);

  constructor(github: GitHub, onSignedOut: () => void) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
  }

  of(repository: string): VariablesRead | undefined {
    const read = this.#read.value;
    return read !== undefined && sameName(read.repository, repository) ? read.state : undefined;
  }

  close(): void {
    this.#read.value = undefined;
  }

  async read(repository: string): Promise<void> {
    const asked = { repository, state: { kind: 'reading' } } as const;
    this.#read.value = asked;
    const state = await readRepositoryVariables(this.#github, parseRepo(repository)).then(
      (live): VariablesRead =>
        live.available ? { kind: 'read', variables: live.variables } : { kind: 'failed', problem: live.reason },
      (error: unknown): VariablesRead => ({ kind: 'failed', problem: failureMessage(error, this.#onSignedOut) }),
    );
    if (this.#read.peek() === asked) {
      this.#read.value = { repository, state };
    }
  }
}
