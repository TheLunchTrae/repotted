import { GitHubError } from '@repotted/core';
import { expect, onTestFinished, test, vi } from 'vitest';

import {
  answered,
  FakeGitHub,
  installedAccount,
  liveEnvironment,
  record,
} from '../../../core/tests/support/fake-github.js';
import type { ApplyQueue } from '../../src/app/apply/apply-queue.js';
import type { Apply } from '../../src/app/apply/apply.js';
import { SecretValues } from '../../src/app/apply/secret-values.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import { readFile, watchFiles, writeFile } from '../../src/engine/files.js';
import { namesIn, writes } from '../support/applies.js';
import { secretsWritten } from '../support/sealed-box.js';
import { environmentSecret, repositorySecret, reviewOn, tabOn } from '../support/secret-review.js';

const updated_at = '2026-10-04T08:30:00Z';
const putRepositorySecret = 'PUT /repos/lunch/app/actions/secrets/NPM_TOKEN';
const putEnvironmentSecret = 'PUT /repos/lunch/app/environments/production/secrets/SIGNING_KEY';
const lost = new GitHubError(500, 'Failed to fetch', { receivedResponse: false });

function typeBoth(apply: Apply): void {
  apply.secretValues.type(repositorySecret, 'token');
  apply.secretValues.type(environmentSecret, 'key');
}

function noticeOf(apply: Apply): string {
  const state = apply.state.value;
  return state.kind === 'reviewed' ? (state.notice ?? '') : `not reviewed: ${state.kind}`;
}

/** The page has moved on, so the queue is what says how the apply ends. */
async function appliedWithoutPage(apply: Apply, queue: ApplyQueue): Promise<void> {
  const outcome = apply.apply();
  queue.letGo(apply);
  await outcome;
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });
}

function rows(queue: ApplyQueue) {
  return queue.applies.value.map(({ status, message }) => ({ status, message }));
}

async function keptFiles(): Promise<Record<string, unknown>[]> {
  const names = await namesIn('/queue');
  return Promise.all(names.map(async (name) => record(JSON.parse(await readFile(`/queue/${name}`, 'utf8')))));
}

test('secrets are set after the changes and the record, each sealed with its own place’s key, and nothing is left', async () => {
  const github = new FakeGitHub();
  const steps: string[] = [];
  const { apply, queue } = tabOn(github, {
    assignments: {
      ...noAssignments,
      profilesOf: () => ['ios.yaml'],
      pathOf: () => 'ios.yaml',
      recordApplied: () => {
        steps.push(...writes(github), 'record');
        return Promise.resolve(true);
      },
    },
  });
  await reviewOn(apply);
  typeBoth(apply);

  await apply.apply();

  expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 2 });
  expect(writes(github)).toEqual([
    'PATCH /repos/lunch/app',
    'PUT /repos/lunch/app/environments/production',
    putEnvironmentSecret,
    putRepositorySecret,
  ]);
  expect(steps).toEqual([...writes(github).slice(0, 2), 'record']);
  expect(secretsWritten(github.calls)).toEqual([
    'environments/production/secrets/SIGNING_KEY = key',
    'actions/secrets/NPM_TOKEN = token',
  ]);
  expect([apply.secretValues.isEmpty, queue.holdsSecretValues.value]).toEqual([true, false]);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test('GitHub is asked whether a secret is as reviewed right before it is written, with the key at hand', async () => {
  const github = new FakeGitHub();
  const { apply } = tabOn(github);
  await reviewOn(apply, 'secrets: [{ name: NPM_TOKEN }]\n');
  apply.secretValues.type(repositorySecret, 'token');
  const callsOfReview = github.calls.length;

  await apply.apply();

  const calls = github.calls.slice(callsOfReview).map(({ method, path }) => `${method} ${path.split('?')[0]}`);
  expect(calls.slice(-3)).toEqual([
    'GET /repos/lunch/app/actions/secrets/public-key',
    'GET /repos/lunch/app/actions/secrets',
    putRepositorySecret,
  ]);
});

test('several lines are written as typed, without the line breaks at the end', async () => {
  const github = new FakeGitHub();
  const { apply } = tabOn(github);
  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, '-----BEGIN KEY-----\n\nzażółć 🔑\n-----END KEY-----\n\n');

  await apply.apply();

  expect(secretsWritten(github.calls)).toEqual([
    'actions/secrets/NPM_TOKEN = -----BEGIN KEY-----\n\nzażółć 🔑\n-----END KEY-----',
  ]);
});

test.each([
  ['set', [], [{ name: 'NPM_TOKEN', updated_at }]],
  ['changed', [{ name: 'NPM_TOKEN', updated_at }], [{ name: 'NPM_TOKEN', updated_at: '2026-12-24T10:00:00Z' }]],
  ['deleted', [{ name: 'NPM_TOKEN', updated_at }], []],
])('a secret %s on GitHub since the review is left alone until the person tries again', async (what, before, after) => {
  const github = new FakeGitHub({ secrets: before });
  const { apply, queue, applied } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);
  github.state.secrets = [...after];

  await appliedWithoutPage(apply, queue);

  expect(rows(queue)).toEqual([
    {
      status: 'failed',
      message: `NPM_TOKEN was ${what} on GitHub after you reviewed this apply, so your value wasn't written. Try again to write it anyway.`,
    },
  ]);
  expect(queue.applies.value[0]).toMatchObject({ changes: 2, changesWritten: true, secretsSet: 1, secretsNotSet: 1 });
  expect(secretsWritten(github.calls)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);
  expect(applied).toEqual([]);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(github.calls)[1]).toBe('actions/secrets/NPM_TOKEN = token');
  await vi.waitFor(() => {
    expect(applied).toEqual([1]);
  });
  expect(await namesIn('/queue')).toEqual([]);
});

test.each([
  ['whose answer never came', lost, 'Failed to fetch'],
  ['GitHub failed at', answered(502, 'Server Error'), 'Server Error'],
])('a write %s is not said to have failed, and the next try writes without a comparison', async (_what, error, why) => {
  const github = new FakeGitHub();
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, 'token');
  github.fail(putRepositorySecret, error, 1);

  await appliedWithoutPage(apply, queue);
  expect(rows(queue)).toEqual([
    {
      status: 'failed',
      message: `GitHub didn't confirm NPM_TOKEN, so it may or may not be set: ${why}.`,
    },
  ]);

  github.state.secrets = [{ name: 'NPM_TOKEN', updated_at }];
  github.fail(putRepositorySecret, answered(422, 'Not now'), 1);
  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(rows(queue)).toEqual([
      { status: 'failed', message: "This try didn't set NPM_TOKEN: Not now. An earlier one may have." },
    ]);
  });

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(writes(github).filter((write) => write === putRepositorySecret)).toHaveLength(3);
});

test('one GitHub refuses leaves the others to be set, and a rate limit stops the rest from being asked', async () => {
  const github = new FakeGitHub();
  github.fail(putRepositorySecret, answered(403, 'Resource not accessible by integration'), 1);
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);

  await apply.apply();

  expect(noticeOf(apply)).toBe(
    "2 changes are written. NPM_TOKEN wasn't set: Needs Secrets write. This is what is left.",
  );
  expect(secretsWritten(github.calls)).toContain('environments/production/secrets/SIGNING_KEY = key');
  expect(apply.secretValues.valueFor(repositorySecret)).toBe('token');
  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);

  // What is left has no change, so the value alone turns Apply on.
  expect(apply.canApply.value).toBe(true);
  apply.secretValues.type(environmentSecret, 'newer key');
  github.fail(putEnvironmentSecret, answered(429, 'API rate limit exceeded'), 1);
  const askedSoFar = github.writes.length;
  await apply.apply();

  expect(github.writes.slice(askedSoFar).map((call) => call.path)).toEqual([
    '/repos/lunch/app/environments/production/secrets/SIGNING_KEY',
  ]);
  expect(noticeOf(apply)).toBe(
    "SIGNING_KEY for production wasn't set: API rate limit exceeded. NPM_TOKEN wasn't set: API rate limit exceeded. This is what is left.",
  );
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
});

test('a key GitHub gives that no value can be sealed with stops the write', async () => {
  const github = new FakeGitHub();
  const { apply } = tabOn({
    request: async (method, path, body) =>
      path.endsWith('/public-key') ? { key_id: '1', key: btoa('short') } : github.request(method, path, body),
  });
  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, 'token');

  await apply.apply();

  expect(noticeOf(apply)).toContain("NPM_TOKEN wasn't set: Expected a public key of 32 bytes, got 5.");
  expect(secretsWritten(github.calls)).toEqual([]);
});

test('a page left while its apply is written leaves what fails to the queue, with the value still held', async () => {
  const github = new FakeGitHub();
  github.fail(putRepositorySecret, answered(422, 'Not now'), 1);
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);

  const outcome = apply.apply();
  await apply.close();
  await outcome;

  expect(apply.state.value.kind).toBe('idle');
  expect(apply.secretValues.isEmpty).toBe(true);
  expect(rows(queue)).toEqual([{ status: 'failed', message: "NPM_TOKEN wasn't set: Not now." }]);
  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(github.calls).at(-1)).toBe('actions/secrets/NPM_TOKEN = token');
  expect(await namesIn('/apply')).toEqual([]);
});

test.each([
  ['the secret failed', undefined, "NPM_TOKEN wasn't set: Not now.", true],
  ['the secret failed, and it can’t be read,', answered(500, 'Server Error'), "NPM_TOKEN wasn't set: Not now.", true],
  ['the apply was out of date', undefined, 'lunch/app changed since you reviewed this apply', false],
])(
  'a page left while it reads what is left, after %s leaves that to the queue',
  async (_what, readError, message, holdsValue) => {
    const github = new FakeGitHub();
    const isOutOfDate = !holdsValue;
    const readsWhatIsLeft = Promise.withResolvers<undefined>();
    const answer = Promise.withResolvers<undefined>();
    let hasEnded = false;
    const { apply, queue } = tabOn({
      request: async (method, path, body) => {
        if (hasEnded) {
          readsWhatIsLeft.resolve(undefined);
          await answer.promise;
          if (readError !== undefined) {
            throw readError;
          }
        }
        return github.request(method, path, body);
      },
    });
    const add = queue.add.bind(queue);
    vi.spyOn(queue, 'add').mockImplementation((...args) =>
      add(...args).finally(() => {
        hasEnded = true;
      }),
    );
    await reviewOn(apply);
    apply.secretValues.type(repositorySecret, 'token');
    if (isOutOfDate) {
      github.state.repository['has_wiki'] = false;
    } else {
      github.fail(putRepositorySecret, answered(422, 'Not now'), 1);
    }

    const outcome = apply.apply();
    await readsWhatIsLeft.promise;
    expect(queue.applies.value).toEqual([]);
    await apply.close();
    answer.resolve(undefined);
    await outcome;

    expect([apply.state.value.kind, apply.secretValues.isEmpty]).toEqual(['idle', true]);
    expect(queue.applies.value).toHaveLength(1);
    expect(queue.applies.value[0]?.message).toContain(message);
    expect(queue.holdsSecretValues.value).toBe(holdsValue);
    expect(await namesIn('/queue')).toHaveLength(1 + (isOutOfDate ? 1 : 0));
    expect(await namesIn('/apply')).toEqual([]);
  },
);

test('changes that fail leave the secrets unset, with their values held for another try', async () => {
  const github = new FakeGitHub();
  github.fail('PUT /repos/lunch/app/environments/production', answered(422, 'Validation Failed'), 1);
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);

  await appliedWithoutPage(apply, queue);
  expect(queue.applies.value[0]?.message).toContain('Failed to create production: Validation Failed.');
  expect(queue.applies.value[0]).toMatchObject({
    status: 'failed',
    changesWritten: false,
    secretsToSet: 2,
    secretsNotSet: 0,
  });
  expect(queue.holdsSecretValues.value).toBe(true);
  expect(secretsWritten(github.calls)).toEqual([]);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(github.calls)).toHaveLength(2);
});

test('an apply that is out of date gives its values back to the page, and forgets them once no page can take them', async () => {
  const github = new FakeGitHub();
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);
  github.state.repository['has_wiki'] = false;

  await apply.apply();
  expect(noticeOf(apply)).toContain('changed since you reviewed');
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['SIGNING_KEY', 'NPM_TOKEN']);

  github.state.environments = [liveEnvironment('production')];
  await appliedWithoutPage(apply, queue);
  const outOfDate = [
    {
      status: 'stale',
      message:
        'lunch/app changed since you reviewed this apply, so nothing was written. Review it again. Then enter its secrets again.',
    },
  ];
  expect(rows(queue)).toEqual(outOfDate);
  expect(queue.holdsSecretValues.value).toBe(false);
  expect(secretsWritten(github.calls)).toEqual([]);

  const { queue: next } = tabOn(github);
  await next.load();
  expect(rows(next)).toEqual(outOfDate);
});

/** A tab that closes as it waits for the answer to the first request that `isLast` holds for. */
async function closedAt(github: FakeGitHub, isLast: (request: string) => boolean): Promise<void> {
  const reached = Promise.withResolvers<undefined>();
  const { apply } = tabOn({
    request: (method, path, body) => {
      if (isLast(`${method} ${path}`)) {
        reached.resolve(undefined);
        return new Promise(() => undefined);
      }
      return github.request(method, path, body);
    },
  });
  await reviewOn(apply);
  typeBoth(apply);
  apply.apply().catch(() => undefined);
  await reached.promise;
}

test('a tab closed before the secrets carries on with the changes, and then names what to enter again', async () => {
  const github = new FakeGitHub();
  await closedAt(github, (request) => request.startsWith('PATCH '));
  const [kept] = (await keptFiles()).filter((file) => 'secrets' in file);
  expect(kept).toEqual({
    account: 'trae',
    repository: 'lunch/app',
    profileName: 'ios',
    position: 1,
    changes: 2,
    secretsSet: 0,
    signInLost: false,
    secrets: [
      { name: 'SIGNING_KEY', environment: 'production', mayBeWritten: false },
      { name: 'NPM_TOKEN', mayBeWritten: false },
    ],
  });

  const { queue, applied } = tabOn(github);
  await queue.load();
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });

  expect(rows(queue)).toEqual([
    {
      status: 'values-gone',
      message:
        "The page closed before SIGNING_KEY for production and NPM_TOKEN were set, and Repotted doesn't keep values. Enter them again.",
    },
  ]);
  expect(queue.applies.value[0]).toMatchObject({ changes: 2, changesWritten: true, secretsNotSet: 2, secretsToSet: 0 });
  expect(writes(github)).toEqual(['PATCH /repos/lunch/app', 'PUT /repos/lunch/app/environments/production']);
  expect(applied).toEqual([]);

  // Nothing to try again with, and the next visit says the same.
  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  const { queue: next } = tabOn(github);
  await next.load();
  expect(rows(next)).toEqual(rows(queue));
  await next.dismiss(next.applies.value[0]?.id ?? '');
  expect(next.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
  expect(github.writes).toHaveLength(2);
});

test('a tab closed while it set a secret says neither that it is set nor that it is not, and writes it no second time', async () => {
  const github = new FakeGitHub();
  await closedAt(github, (request) => request === putRepositorySecret);
  expect(secretsWritten(github.calls)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);

  const { queue } = tabOn(github);
  await queue.load();

  expect(rows(queue)).toEqual([
    {
      status: 'values-gone',
      message: "The page closed while NPM_TOKEN was being set, and Repotted doesn't keep values. Enter it again.",
    },
  ]);
  expect(queue.applies.value[0]).toMatchObject({ secretsSet: 1, secretsNotSet: 1 });
  expect(queue.running.value).toBe(false);
  expect(secretsWritten(github.calls)).toHaveLength(1);
});

test('a sign-in GitHub refuses while secrets are set drops the values, and what is left says so', async () => {
  const github = new FakeGitHub();
  github.fail(putRepositorySecret, answered(401, 'Bad credentials'), 1);
  const { apply, queue, signedOut } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);

  await apply.apply();

  expect(signedOut()).toBeGreaterThan(0);
  expect([apply.secretValues.isEmpty, queue.holdsSecretValues.value]).toEqual([true, false]);
  const expected = [
    {
      status: 'values-gone',
      message: "Your sign-in ended before NPM_TOKEN was set, and Repotted doesn't keep values. Enter it again.",
    },
  ];
  expect(rows(queue)).toEqual(expected);
  const { queue: next } = tabOn(github);
  await next.load();
  expect(rows(next)).toEqual(expected);
  expect(secretsWritten(github.calls).filter((written) => written.startsWith('environments'))).toHaveLength(1);
});

test('values forgotten while one is about to be written are not written', async () => {
  const github = new FakeGitHub();
  const asked = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const { apply, queue } = tabOn({
    request: async (method, path, body) => {
      if (path.endsWith('/public-key')) {
        asked.resolve(undefined);
        await answer.promise;
      }
      return github.request(method, path, body);
    },
  });
  await reviewOn(apply);
  typeBoth(apply);
  const outcome = apply.apply();
  await asked.promise;

  await queue.forgetSecretValues();
  answer.resolve(undefined);
  await outcome;

  expect(secretsWritten(github.calls)).toEqual([]);
  expect(noticeOf(apply)).toContain('Your sign-in ended before SIGNING_KEY for production and NPM_TOKEN were set');
});

test('signing out leaves nothing of the secrets, and another account’s are never shown', async () => {
  const github = new FakeGitHub();
  await closedAt(github, (request) => request === putRepositorySecret);
  const files = await namesIn('/queue');
  expect(files.some((name) => name.endsWith('.secrets.json'))).toBe(true);

  const { queue } = tabOn(github);
  await queue.load();
  expect(queue.applies.value).toHaveLength(1);
  await queue.discardAll();
  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);

  await closedAt(new FakeGitHub(), (request) => request === putRepositorySecret);
  const { queue: another } = tabOn(github, { account: 'someone-else' });
  await another.load();
  expect(another.applies.value).toEqual([]);
  expect(github.writes).toHaveLength(3);
});

test('a new apply takes the place of the secrets left unset that its review lists, and leaves the others with their values', async () => {
  const github = new FakeGitHub();
  github.fail(/^PUT .*secrets\/(NPM_TOKEN|SIGNING_KEY)$/u, answered(422, 'Not now'), 2);
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);
  await appliedWithoutPage(apply, queue);
  expect(queue.applies.value).toMatchObject([{ secretsNotSet: 2 }]);

  await reviewOn(apply, 'repository:\n  has_projects: false\n');
  await apply.apply();
  expect(queue.applies.value).toMatchObject([{ secretsNotSet: 2, secretsToSet: 2, status: 'failed' }]);

  await reviewOn(apply, 'repository:\n  has_projects: false\nsecrets: [{ name: npm_token }]\n');
  const state = apply.state.value;
  if (state.kind !== 'reviewed') {
    throw new Error('Expected a review');
  }
  const request = {
    repository: 'lunch/app',
    profileName: 'web',
    plan: state.plan,
    assignmentKey: undefined,
    record: undefined,
  };
  // An update of a variable, which no page asked for values in.
  await queue.add(request);
  expect(queue.applies.value).toMatchObject([{ secretsNotSet: 2 }]);
  await queue.add({ ...request, secrets: { secrets: [], values: new SecretValues() } });
  expect(queue.applies.value).toMatchObject([{ secretsNotSet: 1, secretsToSet: 1, status: 'failed' }]);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(github.calls).slice(2)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);
  expect(queue.holdsSecretValues.value).toBe(false);
  expect(await namesIn('/queue')).toEqual([]);
});

test('a new apply leaves a secret that waits for another try to its turn', async () => {
  const github = new FakeGitHub();
  github.fail(putRepositorySecret, answered(422, 'Not now'), 1);
  const reached = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const { apply, queue } = tabOn({
    request: async (method, path, body) => {
      if (path.startsWith('/repos/lunch/other')) {
        reached.resolve(undefined);
        await answer.promise;
        throw answered(404, 'Not Found');
      }
      return github.request(method, path, body);
    },
  });
  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, 'token');
  await appliedWithoutPage(apply, queue);
  const failed = queue.applies.value[0]?.id ?? '';

  await reviewOn(apply, 'repository:\n  has_projects: false\n');
  const state = apply.state.value;
  if (state.kind !== 'reviewed') {
    throw new Error('Expected a review');
  }
  const { source: _source, ...plan } = state.plan;
  const elsewhere = queue
    .add({
      repository: 'lunch/other',
      profileName: 'web',
      plan: { ...plan, repository: 'lunch/other' },
      assignmentKey: undefined,
      record: undefined,
    })
    .catch(() => undefined);
  await reached.promise;
  await queue.tryAgain(failed);
  expect(queue.applies.value.find(({ id }) => id === failed)?.status).toBe('waiting');
  const outcome = apply.apply();
  expect(queue.applies.value.find(({ id }) => id === failed)?.status).toBe('waiting');

  answer.resolve(undefined);
  await Promise.all([elsewhere, outcome]);
  expect(apply.state.value.kind).toBe('applied');
  expect(secretsWritten(github.calls).at(-1)).toBe('actions/secrets/NPM_TOKEN = token');
  expect(queue.applies.value.some(({ id }) => id === failed)).toBe(false);
  expect(queue.holdsSecretValues.value).toBe(false);
});

test('a secret a newer apply sets is no longer an older one’s to try again, which keeps its others', async () => {
  const github = new FakeGitHub();
  const reached = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const { apply, queue } = tabOn({
    request: async (method, path, body) => {
      if (path.startsWith('/repos/lunch/other')) {
        reached.resolve(undefined);
        await answer.promise;
        throw answered(404, 'Not Found');
      }
      return github.request(method, path, body);
    },
  });
  github.fail(putRepositorySecret, answered(422, 'Not now'), 2);
  github.fail(putEnvironmentSecret, answered(422, 'Not now'), 2);
  await reviewOn(apply);
  typeBoth(apply);
  await appliedWithoutPage(apply, queue);
  const older = queue.applies.value[0]?.id ?? '';

  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, 'newer token');
  const state = apply.state.value;
  if (state.kind !== 'reviewed') {
    throw new Error('Expected a review');
  }
  const { source: _source, ...plan } = state.plan;
  const elsewhere = queue
    .add({
      repository: 'lunch/other',
      profileName: 'web',
      plan: { ...plan, repository: 'lunch/other' },
      assignmentKey: undefined,
      record: undefined,
    })
    .catch(() => undefined);
  await reached.promise;
  // Waiting for its turn, the older one isn't replaced by the newer, and then fails again.
  await queue.tryAgain(older);
  const newer = apply.apply();
  answer.resolve(undefined);
  await Promise.all([elsewhere, newer]);

  expect(apply.state.value.kind).toBe('applied');
  // After the two tries of the older one, which GitHub refused.
  expect(secretsWritten(github.calls).slice(4)).toEqual(['actions/secrets/NPM_TOKEN = newer token']);
  expect(queue.applies.value.find(({ id }) => id === older)).toMatchObject({
    status: 'failed',
    secretsNotSet: 1,
    message: "SIGNING_KEY for production wasn't set: Not now.",
  });

  await queue.tryAgain(older);
  await vi.waitFor(() => {
    expect(queue.applies.value.some(({ id }) => id === older)).toBe(false);
  });
  expect(secretsWritten(github.calls).slice(5)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);
});

test('names are never kept without an entry whose changes aren’t written, which would read as written', async () => {
  const github = new FakeGitHub();
  const kept = new Set<string>();
  let namesAlone = 0;
  onTestFinished(
    watchFiles((file, content) => {
      if (content === undefined) {
        kept.delete(file);
      } else {
        kept.add(file);
      }
      namesAlone += [...kept].filter(
        (name) => name.endsWith('.secrets.json') && !kept.has(name.replace('.secrets.json', '.json')),
      ).length;
    }),
  );
  github.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 2);
  const { apply, queue } = tabOn(github);
  for (let round = 0; round < 2; round += 1) {
    await reviewOn(apply);
    typeBoth(apply);
    await appliedWithoutPage(apply, queue);
  }
  expect(await namesIn('/queue')).toHaveLength(2);

  await queue.dismiss(queue.applies.value[0]?.id ?? '');

  expect(await namesIn('/queue')).toEqual([]);
  expect(namesAlone).toBe(0);
});

test('an entry that can’t be read goes with the names of its secrets, so nothing says that it was written', async () => {
  const github = new FakeGitHub();
  await closedAt(github, (request) => request.startsWith('PATCH '));
  const entryFile = (await namesIn('/queue')).find((name) => !name.endsWith('.secrets.json')) ?? '';
  await writeFile(`/queue/${entryFile}`, '{');

  const { queue } = tabOn(github);
  await queue.load();

  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
  expect(github.writes).toEqual([]);
});

test('a version of the app that knows no secrets finds nothing in their file that it could write or record', async () => {
  const github = new FakeGitHub();
  await closedAt(github, (request) => request === putRepositorySecret);

  const files = await keptFiles();
  expect(files).toHaveLength(1);
  // What its schemas for an apply, and for one written that waits for its record, both ask for.
  for (const field of ['plan', 'hasBegun', 'queuedAt', 'written', 'record']) {
    expect(files[0]).not.toHaveProperty(field);
  }
});

test('an installation that can’t write one place’s secrets still gets the rest', async () => {
  const github = new FakeGitHub({
    environments: [liveEnvironment('production')],
    account: installedAccount({ administration: 'write', actions: 'write', secrets: 'read', environments: 'write' }),
  });
  const { apply } = tabOn(github);
  await reviewOn(apply);
  typeBoth(apply);

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.secretGroups.flatMap(({ secrets }) => secrets) : []).toMatchObject([
    { name: 'SIGNING_KEY', lockReason: undefined },
    { name: 'NPM_TOKEN', lockReason: 'Needs Secrets write' },
  ]);
  expect([apply.secretsToSet.value.map(({ name }) => name), apply.canApply.value]).toEqual([['SIGNING_KEY'], true]);

  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
  expect(secretsWritten(github.calls)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);
});
