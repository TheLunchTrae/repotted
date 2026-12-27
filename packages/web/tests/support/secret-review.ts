import { signal } from '@preact/signals';
import type { GitHub } from '@repotted/core';

import { ApplyQueue, type ApplyQueueOptions } from '../../src/app/apply/apply-queue.js';
import { Apply } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import { mkdir, writeFile } from '../../src/engine/files.js';

const profile = { file: '/profiles/ios.yaml', name: 'ios', folder: '/profiles' };

export const repositorySecret = { name: 'NPM_TOKEN' };
export const environmentSecret = { name: 'SIGNING_KEY', environment: 'production' };

/** A profile with one change, a secret, and an environment with a secret of its own. */
export const textWithSecrets = `repository:
  has_wiki: false
secrets:
  - name: NPM_TOKEN
environments:
  - name: production
    secrets:
      - name: SIGNING_KEY
`;

/** One tab of the app, with the pages that apply to one repository and to several, and the queue behind them. */
export function tabOn(github: GitHub, options: Partial<ApplyQueueOptions> = {}) {
  const applied: number[] = [];
  let signedOut = 0;
  const onSignedOut = (): void => {
    signedOut += 1;
  };
  const queue = new ApplyQueue({
    github,
    account: 'trae',
    onSignedOut,
    assignments: noAssignments,
    now: Date.now,
    filesKept: () => Promise.resolve(),
    assignmentsLoaded: Promise.resolve(),
    profilesMoved: () => Promise.resolve(),
    hasUnsavedRecords: signal(false),
    onApplied: (repositories) => applied.push(repositories),
    ...options,
  });
  const apply = new Apply(github, onSignedOut, (work) => work(), options.assignments ?? noAssignments, queue);
  const batch = new BatchApply(
    github,
    onSignedOut,
    options.assignments ?? noAssignments,
    (repositories) => applied.push(repositories),
    queue,
  );
  return { apply, batch, queue, applied, signedOut: () => signedOut };
}

export async function reviewBatchOn(
  batch: BatchApply,
  repositories: readonly string[],
  text = textWithSecrets,
): Promise<void> {
  await mkdir('/profiles', { recursive: true });
  await writeFile(profile.file, text);
  await batch.start(repositories, profile);
}

export async function reviewOn(apply: Apply, text = textWithSecrets): Promise<void> {
  await mkdir('/profiles', { recursive: true });
  await writeFile(profile.file, text);
  await apply.start('lunch/app', profile);
  await apply.review();
}
