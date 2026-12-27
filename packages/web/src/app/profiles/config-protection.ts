import { signal } from '@preact/signals';
import { createPlan, type GitHub, isRecord, parseProfile, parseRepo, repoPath } from '@repotted/core';

import { mkdir, writeFile } from '../../engine/files.js';
import type { ComparedProfile } from '../apply/comparison.js';
import { failureMessage } from '../failure.js';

/** Where the browser keeps the built-in protection an apply starts from, apart from the profiles. */
export const builtInFolder = '/built-in';

/**
 * The protection Repotted offers for the repository the profiles are kept
 * in, when a personal account owns it. It leaves the default branch open to
 * the direct commits a sync makes: it never requires pull requests, and blocks
 * only what a sync never does. It turns off the features Repotted has no use
 * for there, but not pull requests, since a branch preview is made for them.
 */
const builtIn = {
  name: 'config repository protection',
  text: `# Repotted's built-in protection for a personal config repository.
owner_type: user

# The repository only has to hold files. Pull requests stay as they are, since
# a change to the profiles can come as one.
repository:
  has_issues: false
  has_projects: false
  has_wiki: false
  has_discussions: false

pages:
  absent: true

# Should Actions be turned on again, workflows get a read-only token by
# default and can't approve pull requests.
actions:
  enabled: false
  default_workflow_permissions: read
  can_approve_pull_request_reviews: false

# A sync commits straight to the default branch and only fast-forwards it,
# so these block nothing Repotted does. Nobody bypasses them.
rulesets:
  - name: 'Main: Block Deletion'
    bypass_actors: []
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: deletion

  - name: 'Main: Block Force Pushes'
    bypass_actors: []
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: non_fast_forward
`,
};

export type ProtectionState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking'; readonly repository: string }
  /** No built-in protection fits what owns the repository, so none is offered. */
  | { readonly kind: 'none'; readonly repository: string }
  | {
      readonly kind: 'checked';
      readonly repository: string;
      readonly changeCount: number;
      /** Why part of the protection can't be had there, such as a plan with no rulesets, or can't be checked. */
      readonly limits: readonly string[];
    }
  | { readonly kind: 'failed'; readonly repository: string; readonly message: string };

function isPersonalWithAdminAccess(repository: unknown): boolean {
  if (!isRecord(repository)) {
    return false;
  }
  const { owner, permissions } = repository;
  return isRecord(owner) && owner['type'] === 'User' && isRecord(permissions) && permissions['admin'] === true;
}

// Checking only reads; the protection is written only by an apply the user
// reviews, from `profile`.
export class ConfigProtection {
  readonly state = signal<ProtectionState>({ kind: 'idle' });

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  // So a check that lands after a later one changes nothing.
  #latestCheckTurn = 0;

  constructor(github: GitHub, onSignedOut: () => void) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
  }

  async check(repository: string): Promise<void> {
    const turn = (this.#latestCheckTurn += 1);
    this.state.value = { kind: 'checking', repository };
    let next: ProtectionState;
    try {
      const repo = parseRepo(repository);
      const answer = await this.#github.request('GET', repoPath(repo));
      // Only an admin can read and change what the protection sets, so no one else is offered it.
      if (!isPersonalWithAdminAccess(answer)) {
        next = { kind: 'none', repository };
      } else {
        const { profile } = await parseProfile(builtIn.text, builtInFolder);
        const plan = await createPlan(this.#github, repo, profile);
        next = {
          kind: 'checked',
          repository,
          changeCount: plan.changes.length,
          limits: plan.warnings
            .filter((warning) => warning.cause === 'unavailable' || warning.cause === 'refused')
            .map((warning) => warning.message),
        };
      }
    } catch (error) {
      next = { kind: 'failed', repository, message: failureMessage(error, this.#onSignedOut) };
    }
    if (turn === this.#latestCheckTurn) {
      this.state.value = next;
    }
  }

  forget(): void {
    this.#latestCheckTurn += 1;
    this.state.value = { kind: 'idle' };
  }

  // Written afresh each time, so an apply starts from the protection this
  // version of Repotted has.
  async writeProfileForApply(): Promise<ComparedProfile | undefined> {
    if (this.state.value.kind !== 'checked') {
      return undefined;
    }
    const file = `${builtInFolder}/${builtIn.name}.yaml`;
    await mkdir(builtInFolder, { recursive: true });
    await writeFile(file, builtIn.text);
    return { file, name: builtIn.name, folder: builtInFolder };
  }
}
