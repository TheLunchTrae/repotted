import { computed, signal } from '@preact/signals';
import { type GitHub, GitHubError } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered, FakeFleet, FakeGitHub, record } from '../../../core/tests/support/fake-github.js';
import { resumeWindowMs } from '../../src/app/apply/apply-queue.js';
import type { BatchApply } from '../../src/app/apply/batch-apply.js';
import { type BatchSecret, lacksSecret } from '../../src/app/apply/batch-secrets.js';
import { Comparison } from '../../src/app/apply/comparison.js';
import { fillerValue } from '../../src/app/apply/secret-values.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { FillerSecrets, fillerSecretsKey } from '../../src/app/repositories/filler-secrets.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { mkdir, readFile, writeFile } from '../../src/engine/files.js';
import { namesIn } from '../support/applies.js';
import { memory, store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';
import { secretsWritten } from '../support/sealed-box.js';
import {
  environmentSecret,
  repositorySecret,
  reviewBatchOn,
  tabOn,
  textWithSecrets,
} from '../support/secret-review.js';

const [app, api, web] = ['lunch/app', 'lunch/api', 'lunch/web'] as const;
const putToken = `PUT /repos/${app}/actions/secrets/NPM_TOKEN`;
const getKey = `GET /repos/${app}/actions/secrets/public-key`;
const listTokens = `/repos/${app}/actions/secrets?`;
const updated_at = '2026-10-04T12:00:00Z';
const onlyToken = 'secrets: [{ name: NPM_TOKEN }]\n';

/** GitHub with three repositories and the one the profiles are kept in, which is all that a closed tab leaves besides the files. */
async function world(text = textWithSecrets, startOfApp: ConstructorParameters<typeof FakeGitHub>[0] = {}) {
  const fakes = [new FakeGitHub(startOfApp, app), new FakeGitHub({}, api), new FakeGitHub({}, web)] as const;
  const config = new FakeGitRepository();
  const github = new FakeFleet([...fakes, config]);
  await writeFiles({ 'ios.yaml': text }, '/profiles');
  /** `answering` stands between the tab and GitHub. */
  const open = async (answering: GitHub = github, options: { inBrowser?: boolean; now?: () => number } = {}) => {
    const kept = memory();
    const preferences = new SharedPreferences(answering, kept, () => undefined);
    if (options.inBrowser !== true) {
      await preferences.use({ kind: 'repository', repository: 'lunch/config', path: 'profiles' });
    }
    const assignments = new RepositoryProfiles(preferences, {
      listings: signal([]),
      listed: signal(true),
      folder: signal('/profiles'),
    });
    const tab = tabOn(answering, {
      assignments,
      hasUnsavedRecords: computed(() => preferences.savesToGitHub.value !== undefined),
      now: options.now ?? Date.now,
    });
    const review = async (): Promise<void> => {
      await tab.apply.startReview(app, ['/profiles/ios.yaml']);
    };
    return { ...tab, preferences, assignments, review, kept };
  };
  const saved = (): Record<string, unknown> => {
    const text = config.files()['profiles/.repotted-preferences.json'];
    return text === undefined ? {} : record(JSON.parse(text));
  };
  return { github, fakes, config, open, saved };
}

type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof world>>['open']>>;

async function assign({ assignments, preferences }: Tab, repositories: readonly string[]): Promise<void> {
  for (const repository of repositories) {
    assignments.setProfiles(repository, ['ios.yaml']);
  }
  await vi.waitFor(() => {
    expect(preferences.savesToGitHub.value).toBeUndefined();
  });
}

async function allKept({ preferences, queue }: Tab): Promise<void> {
  await vi.waitFor(async () => {
    expect(queue.running.value).toBe(false);
    expect(preferences.savesToGitHub.value).toBeUndefined();
    expect(await namesIn('/queue')).toEqual([]);
  });
}

function timeOf(github: FakeGitHub, name = 'NPM_TOKEN'): string | undefined {
  return github.state.secrets.find((secret) => secret.name === name)?.updated_at;
}

function reviewed(tab: Tab) {
  const state = tab.apply.state.value;
  return state.kind === 'reviewed' ? state.secretGroups.flatMap(({ secrets }) => secrets) : [];
}

function noticeOf(tab: Tab): string {
  const state = tab.apply.state.value;
  return state.kind === 'reviewed' ? (state.notice ?? '') : `not reviewed: ${state.kind}`;
}

function messages({ commits }: FakeGitRepository): string[] {
  return [...commits.values()].map(({ message }) => message);
}

/** GitHub as the tab sees it until it closes: from the request that matches on, nothing is answered. */
function closingAt(github: GitHub, isLast: (request: string) => boolean) {
  const reached = Promise.withResolvers<undefined>();
  let isClosed = false;
  return {
    reached: reached.promise,
    github: {
      request: (method, path, body) => {
        isClosed ||= isLast(`${method} ${path}`);
        if (isClosed) {
          reached.resolve(undefined);
          return new Promise(() => undefined);
        }
        return github.request(method, path, body);
      },
    } satisfies GitHub,
  };
}

test('filler is written like a value, and GitHub’s time of it is committed with the record of the apply, and nothing else is', async () => {
  const { open, fakes, config, saved } = await world();
  const tab = await open();
  await assign(tab, [app]);
  await tab.review();
  const commitsBefore = config.commits.size;
  tab.apply.secretValues.type(environmentSecret, 'a real key');
  tab.apply.secretValues.useFillerFor(repositorySecret, true);

  await tab.apply.apply();
  await allKept(tab);

  expect(secretsWritten(fakes[0].calls)).toEqual([
    'environments/production/secrets/SIGNING_KEY = a real key',
    `actions/secrets/NPM_TOKEN = ${fillerValue}`,
  ]);
  expect(saved()[fillerSecretsKey]).toEqual({ [app]: [{ name: 'NPM_TOKEN', setAt: timeOf(fakes[0]) }] });
  expect(record(record(saved()['repository-profiles'])[app])['applied']).toHaveLength(1);
  expect(config.commits.size).toBe(commitsBefore + 1);
  expect(messages(config).at(-1)).toContain('Mark secret as filler: NPM_TOKEN in lunch/app');

  await tab.review();
  expect(reviewed(tab)).toMatchObject([
    { name: 'SIGNING_KEY', state: 'set', holdsFiller: false },
    { name: 'NPM_TOKEN', state: 'set', holdsFiller: true },
  ]);
});

test('a real value typed over filler is written and clears the record, even one set in the same second', async () => {
  const { open, fakes, saved } = await world(onlyToken);
  const tab = await open();
  await tab.review();
  tab.apply.secretValues.useFillerFor(repositorySecret, true);
  await tab.apply.apply();
  await allKept(tab);
  const setAt = timeOf(fakes[0]) ?? '';

  await tab.review();
  tab.apply.secretValues.type(repositorySecret, 'a real token');
  await tab.apply.apply();
  await allKept(tab);
  fakes[0].state.secrets[0] = { name: 'NPM_TOKEN', updated_at: setAt };

  expect(secretsWritten(fakes[0].calls).at(-1)).toBe('actions/secrets/NPM_TOKEN = a real token');
  expect(saved()).not.toHaveProperty(fillerSecretsKey);
  await tab.review();
  expect(reviewed(tab)).toMatchObject([{ state: 'set', holdsFiller: false }]);
});

test('filler chosen for a secret that someone sets before its turn is not written, and that is said', async () => {
  const { open, fakes, saved } = await world(onlyToken);
  const tab = await open();
  await tab.review();
  tab.apply.secretValues.useFillerFor(repositorySecret, true);
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

  await tab.apply.apply();

  expect(noticeOf(tab)).toBe(
    'NPM_TOKEN was set on GitHub after you reviewed this apply, so it keeps that value and got no filler value. This is what is left.',
  );
  expect(secretsWritten(fakes[0].calls)).toEqual([]);
  expect(saved()).not.toHaveProperty(fillerSecretsKey);
  expect([tab.apply.secretValues.isEmpty, tab.apply.canApply.value]).toEqual([true, false]);
  await allKept(tab);
});

test('an apply’s record waits for its own filler, and not for another apply in the queue', async () => {
  const { open, github, config, saved } = await world(onlyToken);
  const reached = Promise.withResolvers<undefined>();
  const heldBack = Promise.withResolvers<undefined>();
  const tab = await open({
    request: async (method, path, body) => {
      if (`${method} ${path}` === `PUT /repos/${web}/actions/secrets/NPM_TOKEN`) {
        reached.resolve(undefined);
        await heldBack.promise;
      }
      return github.request(method, path, body);
    },
  });
  await assign(tab, [app]);
  await tab.batch.startFromProfiles([{ repository: app, files: ['/profiles/ios.yaml'] }]);
  await tab.apply.startReview(web, ['/profiles/ios.yaml']);
  const commitsBefore = config.commits.size;
  tab.batch.secrets.values.useFillerFor(repositorySecret, true);
  tab.apply.secretValues.useFillerFor(repositorySecret, true);

  const batchApplied = tab.batch.apply();
  const otherApplied = tab.apply.apply();
  await reached.promise;
  await batchApplied;

  expect(tab.batch.state.value.kind).toBe('applied');
  expect(tab.queue.running.value).toBe(true);
  expect(Object.keys(record(saved()[fillerSecretsKey]))).toEqual([app]);
  expect(record(record(saved()['repository-profiles'])[app])['applied']).toHaveLength(1);
  expect(config.commits.size).toBe(commitsBefore + 1);

  heldBack.resolve(undefined);
  await otherApplied;
  await allKept(tab);
  expect(Object.keys(record(saved()[fillerSecretsKey]))).toEqual([app, web]);
});

test('without its page, a secret that kept its value is only something to dismiss', async () => {
  const { open, fakes } = await world(onlyToken);
  const { apply, queue, review } = await open();
  await review();
  apply.secretValues.useFillerFor(repositorySecret, true);
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

  const outcome = apply.apply();
  queue.letGo(apply);
  await outcome;

  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([{ status: 'ended', secretsNotSet: 1, secretsToSet: 0 }]);
  });
  await queue.dismiss(queue.applies.value[0]?.id ?? '');
  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
});

test.each([
  ['can’t be read back', 'Server Error', false],
  ['can’t be kept', 'this browser refused to keep it', true],
])('filler whose time %s shows as set, and that is said', async (_what, reason, refusedByBrowser) => {
  const { open, fakes, github } = await world(onlyToken);
  let isWritten = false;
  const tab = await open(
    {
      request: async (method, path, body) => {
        if (isWritten && !refusedByBrowser && path.startsWith(listTokens)) {
          isWritten = false;
          throw answered(500, 'Server Error');
        }
        const answer = await github.request(method, path, body);
        isWritten ||= `${method} ${path}` === putToken;
        return answer;
      },
    },
    { inBrowser: true },
  );
  tab.kept.refuses = refusedByBrowser;
  await tab.review();
  tab.apply.secretValues.useFillerFor(repositorySecret, true);

  await tab.apply.apply();

  expect(secretsWritten(fakes[0].calls)).toEqual([`actions/secrets/NPM_TOKEN = ${fillerValue}`]);
  expect(noticeOf(tab)).toBe(
    `NPM_TOKEN got the filler value, but Repotted couldn't record that, so it shows as set: ${reason}. This is what is left.`,
  );
  expect(reviewed(tab)).toMatchObject([{ state: 'set', holdsFiller: false }]);
  expect((await namesIn('/queue')).filter((name) => name.endsWith('.secrets.json'))).toEqual([]);
});

test('a record that GitHub refuses to take waits in the header’s card, and goes from the file once it is saved', async () => {
  const { open, config, saved } = await world(onlyToken);
  const tab = await open();
  await tab.review();
  tab.apply.secretValues.useFillerFor(repositorySecret, true);
  config.refuseWrites = new GitHubError(403, 'Write refused');

  await tab.apply.apply();
  await vi.waitFor(() => {
    expect(tab.preferences.savesToGitHub.value).toMatchObject({
      problem: "Couldn't save your preferences to lunch/config: Write refused",
      changes: [{ action: 'Mark', nounQualifier: 'as filler', name: 'NPM_TOKEN in lunch/app' }, { name: 'lunch/app' }],
    });
  });
  expect(tab.queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toHaveLength(2);

  config.refuseWrites = undefined;
  await tab.preferences.trySavingAgain();
  await allKept(tab);
  expect(saved()).toHaveProperty(fillerSecretsKey);
});

test.each([
  ['before its changes', (request: string) => request.startsWith('PATCH '), 1],
  ['before its filler', (request: string) => request === getKey, 1],
  ['before the record of its filler was saved', (request: string) => request.startsWith('PUT /repos/lunch/config'), 1],
])('an apply whose tab closed %s is finished by the next visit', async (_when, isLast, writes) => {
  const { open, fakes, github, saved } = await world(
    'repository: { has_wiki: false }\nsecrets: [{ name: NPM_TOKEN }]\n',
  );
  let reviewIsOver = false;
  const closing = closingAt(github, (request) => reviewIsOver && isLast(request));
  const first = await open(closing.github);
  await first.review();
  first.apply.secretValues.useFillerFor(repositorySecret, true);
  reviewIsOver = true;
  first.apply.apply().catch(() => undefined);
  await closing.reached;

  const next = await open();
  await next.queue.load();
  await allKept(next);

  expect(next.queue.applies.value).toEqual([]);
  expect(secretsWritten(fakes[0].calls)).toEqual(
    Array.from({ length: writes }, () => `actions/secrets/NPM_TOKEN = ${fillerValue}`),
  );
  expect(saved()[fillerSecretsKey]).toEqual({ [app]: [{ name: 'NPM_TOKEN', setAt: timeOf(fakes[0]) }] });
});

/** A tab that closes as it asks which secrets there are, with the one secret to get filler. */
async function closedBeforeFiller(isLast = (request: string) => request === getKey) {
  const made = await world(onlyToken);
  let reviewIsOver = false;
  const closing = closingAt(made.github, (request) => reviewIsOver && isLast(request));
  const first = await made.open(closing.github);
  await first.review();
  first.apply.secretValues.useFillerFor(repositorySecret, true);
  reviewIsOver = true;
  first.apply.apply().catch(() => undefined);
  await closing.reached;
  return made;
}

test('the next visit looks again, and never writes filler over a value set meanwhile', async () => {
  const { open, fakes, saved } = await closedBeforeFiller();
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

  const { queue } = await open();
  await queue.load();
  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([
      {
        status: 'ended',
        message:
          'NPM_TOKEN was set on GitHub after you reviewed this apply, so it keeps that value and got no filler value.',
      },
    ]);
  });
  expect(secretsWritten(fakes[0].calls)).toEqual([]);
  expect(saved()).not.toHaveProperty(fillerSecretsKey);
});

test('a tab that closed as filler was written can’t say what the secret holds, and says so', async () => {
  const { open, fakes, github } = await closedBeforeFiller((request) => request === putToken);
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

  const { queue } = await open(github);
  await queue.load();
  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([
      {
        status: 'ended',
        message:
          "NPM_TOKEN has a value on GitHub, and Repotted can't tell whether that is the filler value, so it shows as set.",
      },
    ]);
  });
  expect(secretsWritten(fakes[0].calls)).toEqual([]);
});

test('filler of an apply from more than an hour ago waits to be asked for', async () => {
  const { open, fakes } = await closedBeforeFiller();

  const tab = await open(undefined, { now: () => Date.now() + resumeWindowMs + 1000 });
  await tab.queue.load();
  expect(tab.queue.applies.value).toMatchObject([
    {
      status: 'failed',
      fillersToSet: 1,
      message: 'The page closed before Repotted could confirm the filler value of NPM_TOKEN.',
    },
  ]);
  expect(secretsWritten(fakes[0].calls)).toEqual([]);

  await tab.queue.tryAgain(tab.queue.applies.value[0]?.id ?? '');
  await allKept(tab);
  expect(secretsWritten(fakes[0].calls)).toEqual([`actions/secrets/NPM_TOKEN = ${fillerValue}`]);
});

test('a sign-in that ends stops filler too, which the next visit doesn’t write unasked', async () => {
  const { open, fakes } = await world();
  const tab = await open();
  await tab.review();
  tab.apply.secretValues.useFillerFor(environmentSecret, true);
  tab.apply.secretValues.useFillerFor(repositorySecret, true);
  fakes[0].fail(`PUT /repos/${app}/environments/production/secrets/SIGNING_KEY`, answered(401, 'Bad credentials'), 1);
  await tab.apply.apply();
  expect(tab.signedOut()).toBeGreaterThan(0);

  const next = await open();
  await next.queue.load();

  expect(next.queue.applies.value).toMatchObject([
    {
      status: 'failed',
      message:
        'Your sign-in ended before Repotted could confirm the filler value of SIGNING_KEY for production and NPM_TOKEN.',
    },
  ]);
  expect(next.queue.running.value).toBe(false);
  expect(fakes[0].state.secrets).toEqual([]);
});

test('beside typed values that went with the tab, filler is written and only those are asked for again', async () => {
  const { open, fakes, github } = await world();
  let reviewIsOver = false;
  const closing = closingAt(github, (request) => reviewIsOver && request.startsWith('PATCH '));
  const first = await open(closing.github);
  await first.review();
  first.apply.secretValues.type(environmentSecret, 'a real key');
  first.apply.secretValues.useFillerFor(repositorySecret, true);
  reviewIsOver = true;
  first.apply.apply().catch(() => undefined);
  await closing.reached;
  const files = await Promise.all((await namesIn('/queue')).map((name) => readFile(`/queue/${name}`, 'utf8')));
  expect(files.join('\n')).not.toContain('a real key');

  const { queue } = await open();
  await queue.load();
  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([
      {
        status: 'values-gone',
        secretsSet: 1,
        fillersSet: 1,
        secretsNotSet: 1,
        message:
          "The page closed before SIGNING_KEY for production was set, and Repotted doesn't keep values. Enter it again.",
      },
    ]);
  });
  expect(secretsWritten(fakes[0].calls)).toEqual([`actions/secrets/NPM_TOKEN = ${fillerValue}`]);
});

test('a file from before the filler value asks for its values, and writes nothing', async () => {
  const { open, fakes } = await world();
  await mkdir('/queue', { recursive: true });
  await writeFile(
    '/queue/old.secrets.json',
    JSON.stringify({
      account: 'trae',
      repository: app,
      profileName: 'ios',
      position: 1,
      changes: 0,
      secretsSet: 0,
      signInLost: false,
      secrets: [{ name: 'NPM_TOKEN', mayBeWritten: false }],
    }),
  );

  const { queue } = await open();
  await queue.load();

  expect(queue.applies.value).toMatchObject([{ status: 'values-gone', fillersToSet: 0 }]);
  expect(queue.running.value).toBe(false);
  expect(fakes[0].writes).toEqual([]);
});

function secretOf(batch: BatchApply, name: string): BatchSecret {
  const found = batch.secrets.list.value.find((secret) => secret.name === name);
  if (found === undefined) {
    throw new Error(`The batch doesn't ask for ${name}.`);
  }
  return found;
}

function selectedFor(batch: BatchApply, name: string): string[] {
  const secret = secretOf(batch, name);
  return secret.repositories.filter((item) => batch.secrets.isSelected(secret, item)).map((item) => item.repository);
}

test('a batch writes filler where the secret is missing, never over a value, and records each', async () => {
  const { open, fakes, saved } = await world(textWithSecrets, {
    secrets: [{ name: 'NPM_TOKEN', updated_at }],
  });
  const tab = await open();
  await assign(tab, [app, api, web]);
  const { batch } = tab;
  await reviewBatchOn(batch, [app, api, web]);
  await batch.startFromProfiles([app, api, web].map((repository) => ({ repository, files: ['/profiles/ios.yaml'] })));
  const token = secretOf(batch, 'NPM_TOKEN');
  batch.secrets.select(token, [app], true);
  batch.secrets.values.useFillerFor(repositorySecret, true);
  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([api, web]);
  expect(
    batch.secrets.keepsItsValue(
      token,
      token.repositories.find((item) => !lacksSecret(item))!,
    ),
  ).toBe(true);
  fakes[2].fail(`PUT /repos/${web}/actions/secrets/NPM_TOKEN`, answered(422, 'Not now'), 1);

  await batch.apply();

  const state = batch.state.value;
  expect(state.kind === 'applied' ? state.results : []).toEqual([
    { repository: web, finished: false, said: "2 changes written. NPM_TOKEN wasn't set: Not now." },
    { repository: app, finished: true, said: '2 changes written.' },
    { repository: api, finished: true, said: '2 changes written. 1 secret set with a filler value.' },
  ]);
  expect(secretsWritten(fakes[0].calls)).toEqual([]);
  await vi.waitFor(() => {
    expect(tab.preferences.savesToGitHub.value).toBeUndefined();
  });
  expect(saved()[fillerSecretsKey]).toEqual({ [api]: [{ name: 'NPM_TOKEN', setAt: timeOf(fakes[1]) }] });

  // What wasn't written is still chosen, for that repository alone.
  await batch.reviewAgain();
  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([web]);
  await batch.apply();
  await allKept(tab);
  expect(timeOf(fakes[2])).toBeDefined();
  expect(Object.keys(record(saved()[fillerSecretsKey]))).toEqual([api, web]);
});

test('a repository whose filler GitHub refused isn’t selected once someone has set the secret there', async () => {
  const { open, fakes } = await world(onlyToken);
  const { batch } = await open();
  await reviewBatchOn(batch, [app, api], onlyToken);
  batch.secrets.values.useFillerFor(repositorySecret, true);
  fakes[0].fail(`PUT /repos/${app}/actions/secrets/NPM_TOKEN`, answered(422, 'Not now'), 1);
  await batch.apply();
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

  await batch.reviewAgain();
  batch.secrets.values.useFillerFor(repositorySecret, false);
  batch.secrets.values.type(repositorySecret, 'made-up');

  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([]);
  expect(batch.secrets.toSet.value).toEqual([]);
});

test('a repository that was deselected stays so through a review with filler chosen', async () => {
  const { open } = await world(onlyToken, { secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { batch, assignments } = await open();
  await assignments.fillers.record(app, { name: 'NPM_TOKEN', setAt: updated_at }).saved;
  await reviewBatchOn(batch, [app, api], onlyToken);
  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([app, api]);
  batch.secrets.select(secretOf(batch, 'NPM_TOKEN'), [app], false);
  batch.secrets.values.useFillerFor(repositorySecret, true);

  await batch.reviewAgain();
  batch.secrets.values.useFillerFor(repositorySecret, false);
  batch.secrets.values.type(repositorySecret, 'made-up');

  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([api]);
});

test('without filler, what was selected to be replaced is selected again', async () => {
  const { open } = await world(onlyToken, { secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { batch } = await open();
  await reviewBatchOn(batch, [app, api], onlyToken);
  batch.secrets.select(secretOf(batch, 'NPM_TOKEN'), [app], true);

  batch.secrets.values.useFillerFor(repositorySecret, true);
  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([api]);
  batch.secrets.values.useFillerFor(repositorySecret, false);
  expect(selectedFor(batch, 'NPM_TOKEN')).toEqual([api, app]);
  batch.secrets.values.type({ ...repositorySecret, repository: app }, fillerValue);
  batch.secrets.separateValues(secretOf(batch, 'NPM_TOKEN'), true);
  expect(batch.secrets.toSet.value).toEqual([]);
});

test('an apply drops the record of a secret that its review found set since', async () => {
  const { open, saved, fakes } = await world(onlyToken);
  const tab = await open();
  await tab.review();
  tab.apply.secretValues.useFillerFor(repositorySecret, true);
  await tab.apply.apply();
  await allKept(tab);
  fakes[0].state.secrets = [{ name: 'NPM_TOKEN', updated_at: '2026-12-24T10:00:00Z' }];
  await writeFiles({ 'ios.yaml': `repository: { has_wiki: false }\n${onlyToken}` }, '/profiles');

  await tab.review();
  expect(reviewed(tab)).toMatchObject([{ state: 'set', holdsFiller: false }]);
  expect(saved()).toHaveProperty(fillerSecretsKey);
  await tab.apply.apply();
  await allKept(tab);

  expect(saved()).not.toHaveProperty(fillerSecretsKey);
});

test('an apply reviewed before the filler was written leaves the record of it', async () => {
  const { open, saved } = await world(onlyToken);
  const [reviewedEarlier, elsewhere] = [await open(), await open()];
  await elsewhere.review();
  await writeFiles({ 'no-wiki.yaml': `repository: { has_wiki: false }\n${onlyToken}` }, '/profiles');
  await reviewedEarlier.apply.startReview(app, ['/profiles/no-wiki.yaml']);
  expect(reviewed(reviewedEarlier)).toMatchObject([{ state: 'missing' }]);
  // Else the apply reviewed earlier would be refused for the profile that this one adds.
  elsewhere.apply.addToRepositoryProfiles.value = false;
  elsewhere.apply.secretValues.useFillerFor(repositorySecret, true);
  await elsewhere.apply.apply();
  await allKept(elsewhere);
  expect(saved()).toHaveProperty(fillerSecretsKey);

  await reviewedEarlier.preferences.reload();
  await reviewedEarlier.apply.apply();
  await allKept(reviewedEarlier);

  expect(reviewedEarlier.apply.state.value).toMatchObject({ kind: 'applied', changes: 1 });
  expect(saved()).toHaveProperty(fillerSecretsKey);
});

test('a record that a sync brings once the review is shown selects nothing, and marks the secret in the next one', async () => {
  const { open } = await world(onlyToken, { secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const [tab, elsewhere] = [await open(), await open()];
  await tab.review();
  await reviewBatchOn(tab.batch, [app, api], onlyToken);
  expect(reviewed(tab)).toMatchObject([{ holdsFiller: false }]);
  expect(selectedFor(tab.batch, 'NPM_TOKEN')).toEqual([api]);

  await elsewhere.assignments.fillers.record(app, { name: 'NPM_TOKEN', setAt: updated_at }).saved;
  await tab.preferences.reload();
  expect(selectedFor(tab.batch, 'NPM_TOKEN')).toEqual([api]);

  await tab.review();
  await reviewBatchOn(tab.batch, [app, api], onlyToken);
  expect(reviewed(tab)).toMatchObject([{ holdsFiller: true }]);
  expect(selectedFor(tab.batch, 'NPM_TOKEN')).toEqual([app, api]);
});

test('a comparison says that a secret holds filler, which is no difference and no match', async () => {
  const { github } = await world(onlyToken, { secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const fillers = new FillerSecrets(store());
  const comparison = new Comparison(github, () => undefined, fillers);

  await comparison.compare(app, { file: '/profiles/ios.yaml', name: 'ios', folder: '/profiles' });
  expect(comparison.counts.value).toMatchObject({ matches: 1, fillerSecrets: 0 });
  fillers.record(app, { name: 'npm_token', setAt: updated_at });

  expect(comparison.counts.value).toMatchObject({ differences: 0, matches: 0, missingSecrets: 0, fillerSecrets: 1 });
  expect(comparison.shown.value.flatMap(({ matches }) => matches)).toMatchObject([
    { label: 'NPM_TOKEN', secret: 'filler' },
  ]);
});

const [earlier, now, later] = ['2026-12-01T10:00:00Z', '2026-12-01T10:00:01Z', '2026-12-01T10:00:02Z'];

test('a record holds while GitHub’s time is the same, for its own place alone', () => {
  const preferences = store();
  const fillers = new FillerSecrets(preferences);
  fillers.record('Lunch/App', { name: 'NPM_TOKEN', setAt: now });

  const token = { name: 'npm_token', state: 'set', updated_at: now } as const;
  expect(fillers.holds(app, token)).toBe(true);
  expect(fillers.holds(app, { ...token, updated_at: later })).toBe(false);
  expect(fillers.holds(app, { ...token, environment: 'production' })).toBe(false);
  expect(fillers.holds(api, token)).toBe(false);
  expect(fillers.holds(app, { name: 'NPM_TOKEN', state: 'missing' })).toBe(false);
});

test('an older record made late, as by a visit after a closed tab, leaves the newer one', () => {
  const preferences = store();
  const fillers = new FillerSecrets(preferences);
  fillers.record(app, { name: 'NPM_TOKEN', setAt: later });

  expect(fillers.record(app, { name: 'NPM_TOKEN', setAt: now }).isKept).toBe(true);
  expect(preferences.kept).toEqual({ [fillerSecretsKey]: { [app]: [{ name: 'NPM_TOKEN', setAt: later }] } });
});

test('of what an apply finds, only a later time drops a record', () => {
  const at = (setAt: string, name: string, environment?: string) => ({ name, environment, setAt });
  const preferences = store({
    [fillerSecretsKey]: {
      [app]: [
        at(now, 'SET_SINCE'),
        at(now, 'MISSING_THEN'),
        at(now, 'STILL_FILLER'),
        at(later, 'FILLED_SINCE'),
        at(now, 'NOT_LISTED'),
        at(now, 'SET_SINCE', 'staging'),
      ],
      [api]: [at(now, 'SET_SINCE')],
    },
  });

  new FillerSecrets(preferences).forgetThoseSetSince(app, [
    { name: 'SET_SINCE', state: 'set', updated_at: later },
    { name: 'MISSING_THEN', state: 'missing' },
    { name: 'STILL_FILLER', state: 'set', updated_at: now },
    { name: 'FILLED_SINCE', state: 'set', updated_at: earlier },
  ]);

  const left = record(preferences.kept[fillerSecretsKey]);
  expect(left[app]).toEqual([
    at(now, 'MISSING_THEN'),
    at(now, 'STILL_FILLER'),
    at(later, 'FILLED_SINCE'),
    at(now, 'NOT_LISTED'),
    at(now, 'SET_SINCE', 'staging'),
  ]);
  expect(left[api]).toHaveLength(1);
});

test('two browsers’ records are both kept, and a record that can’t be read is put back as it was', async () => {
  const { open, saved, config } = await world();
  config.write({
    'profiles/.repotted-preferences.json': JSON.stringify({ [fillerSecretsKey]: { 'lunch/odd': 'by hand' } }),
  });
  const [here, elsewhere] = [await open(), await open()];

  await Promise.all([
    here.assignments.fillers.record(app, { name: 'NPM_TOKEN', setAt: now }).saved,
    elsewhere.assignments.fillers.record(app, { ...environmentSecret, setAt: now }).saved,
    elsewhere.assignments.fillers.record(api, { name: 'NPM_TOKEN', setAt: now }).saved,
  ]);

  expect(saved()[fillerSecretsKey]).toEqual({
    'lunch/odd': 'by hand',
    [app]: expect.arrayContaining([
      { name: 'NPM_TOKEN', setAt: now },
      { ...environmentSecret, setAt: now },
    ]) as unknown,
    [api]: [{ name: 'NPM_TOKEN', setAt: now }],
  });
});
