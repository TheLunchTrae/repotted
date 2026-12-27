import { signal } from '@preact/signals';
import {
  createStagedApply,
  editStagedApply,
  getIn,
  type GitHub,
  type NamedSecret,
  parseRepo,
  planStagedApply,
  repoPath,
  resolveProfilesTogether,
} from '@repotted/core';

import { mkdir, rm } from '../../engine/files.js';
import { dirname } from '../../engine/path.js';
import { cleaned } from '../apply/apply.js';
import { failureMessage } from '../failure.js';
import {
  assignedProfilesAround,
  noAssignments,
  type ProfileAssignments,
  refuseUnreadableOwnSettings,
  withOwnSettings,
} from '../repositories/assignment-review.js';
import { defaultRepositorySettingsFile, writeDefaultRepositorySettings } from './built-in-profile.js';
import { rulesetsThatBlockSyncs } from './rulesets-that-block-syncs.js';

export interface CheckedDefaults {
  readonly kind: 'checked';
  readonly repository: string;
  readonly changeCount: number;
  /** Listed in the repository's own settings, and not a change since only a review can take their values. */
  readonly missingSecretCount: number;
  /** Which of these hold the filler value can still change after the check, as when the records of that are read. */
  readonly secretsSet: readonly NamedSecret[];
  /** Why part of them can't be had there, such as a plan with no rulesets, or can't be checked. */
  readonly limits: readonly string[];
  /** Rulesets the user's own settings or profiles give the repository that would refuse a sync's commits. */
  readonly rulesetsThatBlockSyncs: readonly string[];
}

export type DefaultsState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking'; readonly repository: string }
  /** Repotted has no defaults for what owns the repository, so none are offered. */
  | { readonly kind: 'none'; readonly repository: string }
  | CheckedDefaults
  | { readonly kind: 'failed'; readonly repository: string; readonly message: string };

function isPersonalWithAdminAccess(repository: unknown): boolean {
  return getIn(repository, ['owner', 'type']) === 'User' && getIn(repository, ['permissions', 'admin']) === true;
}

/**
 * Repotted's default settings for the repository the profiles are kept in. The
 * repository's own settings are the user's changes to them, and apply on top.
 * Checking only reads; they are written only by an apply the user reviews.
 */
export class DefaultRepositorySettings {
  readonly state = signal<DefaultsState>({ kind: 'idle' });

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  readonly #assignments: ProfileAssignments;
  // So a check that lands after a later one changes nothing.
  #latestCheckTurn = 0;

  constructor(github: GitHub, onSignedOut: () => void, assignments: ProfileAssignments = noAssignments) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
    this.#assignments = assignments;
  }

  async check(repository: string): Promise<void> {
    const turn = (this.#latestCheckTurn += 1);
    this.state.value = { kind: 'checking', repository };
    const stagedFile = `/apply/${crypto.randomUUID()}/apply.yaml`;
    let next: DefaultsState;
    try {
      const answer = await this.#github.request('GET', repoPath(parseRepo(repository)));
      // Only an admin can read and change what they set, so no one else is offered them.
      next = isPersonalWithAdminAccess(answer)
        ? await this.#compare(repository, answer, stagedFile)
        : { kind: 'none', repository };
    } catch (error) {
      next = { kind: 'failed', repository, message: cleaned(failureMessage(error, this.#onSignedOut), stagedFile) };
    }
    if (turn === this.#latestCheckTurn) {
      this.state.value = next;
    }
  }

  /** Plans what an apply of them would, so both find the same changes. */
  async #compare(repository: string, onGitHub: unknown, stagedFile: string): Promise<DefaultsState> {
    refuseUnreadableOwnSettings(this.#assignments, repository);
    await writeDefaultRepositorySettings();
    const files = withOwnSettings(this.#assignments, repository, [defaultRepositorySettingsFile]);
    const assignedProfiles = assignedProfilesAround(this.#assignments, repository, files);
    await mkdir(dirname(stagedFile), { recursive: true });
    try {
      await createStagedApply(stagedFile, repository, files, []);
      await editStagedApply(stagedFile, [{ assignedProfiles }]);
      const { plan } = await planStagedApply(this.#github, stagedFile);
      const { profile } = await resolveProfilesTogether(assignedProfiles.length === 0 ? files : assignedProfiles);
      const branch = getIn(onGitHub, ['default_branch']);
      return {
        kind: 'checked',
        repository,
        changeCount: plan.changes.length,
        missingSecretCount: plan.secrets.filter(({ state }) => state === 'missing').length,
        secretsSet: plan.secrets.filter(({ state }) => state === 'set'),
        limits: [
          ...new Set(
            plan.warnings
              .filter((warning) => warning.cause === 'unavailable' || warning.cause === 'refused')
              .map((warning) => warning.message),
          ),
        ],
        rulesetsThatBlockSyncs: rulesetsThatBlockSyncs(profile, typeof branch === 'string' ? branch : undefined),
      };
    } finally {
      await rm(dirname(stagedFile), { recursive: true, force: true });
    }
  }

  forget(): void {
    this.#latestCheckTurn += 1;
    this.state.value = { kind: 'idle' };
  }
}
