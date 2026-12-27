import { signal } from '@preact/signals';
import { createGitHub, type GitHub, GitHubError, toBase64 } from '@repotted/core';
import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered, FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { fillerValue } from '../../src/app/apply/secret-values.js';
import { Notifications } from '../../src/app/notifications.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { watchFiles } from '../../src/engine/files.js';
import { namesIn } from '../support/applies.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';
import { secretsWritten } from '../support/sealed-box.js';
import {
  environmentSecret,
  repositorySecret,
  reviewBatchOn,
  tabOn,
  textWithSecrets,
} from '../support/secret-review.js';

const marker = 'mark/er+ value?&=é-7f3a9';
const separateMarker = 'other/mar+ker &=é?-5b8c2';
const putToken = 'PUT /repos/lunch/app/actions/secrets/NPM_TOKEN';

/** However many bytes come before it, one of these is in the base64 of a text that holds the marker. */
function base64Forms(text: string): string[] {
  return ['', 'x', 'xx'].map((before) => toBase64(new TextEncoder().encode(before + text)).slice(4, -4));
}

const forms = [marker, separateMarker].flatMap((text) => [
  text,
  encodeURI(text),
  encodeURIComponent(text),
  new URLSearchParams([['', text]]).toString().slice(1),
  Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  ...base64Forms(text),
  ...base64Forms(text).map((form) => form.replaceAll('+', '-').replaceAll('/', '_')),
]);

function holdsMarker(text: string): boolean {
  return forms.some((form) => text.includes(form));
}

/** Every string that can be reached from a value: hidden properties, keys, causes and stacks too. */
function* stringsIn(value: unknown, seen = new Set<unknown>()): Generator<string> {
  if (typeof value === 'string') {
    yield value;
  } else if (value instanceof Uint8Array) {
    yield new TextDecoder().decode(value);
  } else if (typeof value === 'object' && value !== null && !seen.has(value)) {
    seen.add(value);
    if (value instanceof Map || value instanceof Set) {
      yield* stringsIn([...value], seen);
    }
    for (const key of Reflect.ownKeys(value)) {
      yield String(key);
      const property = Object.getOwnPropertyDescriptor(value, key);
      yield* stringsIn(property !== undefined && 'value' in property ? property.value : undefined, seen);
    }
  }
}

const places = new Map<string, Set<string>>();

function look(where: string, value: unknown): void {
  const found = places.get(where) ?? new Set();
  places.set(where, found);
  for (const text of stringsIn(value)) {
    found.add(text);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  places.clear();
});

/** The app over GitHub's client and a config repository on GitHub, with everything that leaves its memory looked at. */
async function watchedTab() {
  const app = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at: '2026-10-04T08:30:00Z' }] });
  const api = new FakeGitHub({}, 'lunch/api');
  const config = new FakeGitRepository();
  const fleet = new FakeFleet([app, api, config]);
  let hangsAt: string | undefined;
  const hung = Promise.withResolvers<undefined>();
  let snapshot = (): void => undefined;
  const github = createGitHub(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    look('requests', [String(url), method, [...new Headers(init?.headers)], init?.body]);
    snapshot();
    if (`${method} ${url.pathname}` === hangsAt) {
      hung.resolve(undefined);
      return new Promise(() => undefined);
    }
    try {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the client sends only the methods the fake takes
      const answer = await fleet.request(method as Parameters<GitHub['request']>[0], url.pathname + url.search, body);
      return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
    } catch (error) {
      if (error instanceof GitHubError && error.receivedResponse) {
        return Response.json({ message: error.message }, { status: error.status });
      }
      throw new TypeError('Failed to fetch', { cause: error });
    }
  });

  watchFiles((file, content) => {
    look('files', [file, content]);
    snapshot();
  });
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      look('console', args);
    });
  }

  await writeFiles({ 'ios.yaml': textWithSecrets }, '/profiles');
  const browser = memory();
  const open = async () => {
    const notifications = new Notifications();
    const preferences = new SharedPreferences(github, browser, () => undefined);
    await preferences.use({ kind: 'repository', repository: 'lunch/config', path: 'profiles' });
    const assignments = new RepositoryProfiles(preferences, {
      listings: signal([]),
      listed: signal(true),
      folder: signal('/profiles'),
    });
    const tab = tabOn(github, {
      assignments,
      onApplied: (count) => {
        notifications.show({ message: `Applied to ${count}` });
      },
    });
    const add = tab.queue.add.bind(tab.queue);
    vi.spyOn(tab.queue, 'add').mockImplementation(async (...args) =>
      add(...args).catch((error: unknown) => {
        look('errors', error);
        throw error;
      }),
    );
    snapshot = () => {
      const { apply, batch, queue } = tab;
      look('state', [apply, batch, queue, notifications, preferences, browser]);
      look('json', JSON.stringify([apply.state, apply.secretsToSet, queue.applies, queue.held, apply.secretValues]));
      look('json', JSON.stringify([batch, batch.state, batch.ready, batch.secrets, batch.secrets.toSet]));
    };
    return { ...tab, assignments, preferences };
  };
  return {
    ...(await open()),
    app,
    api,
    open,
    hangAt: (request: string) => {
      hangsAt = request;
      return hung.promise;
    },
    expectNoTrace: () => {
      snapshot();
      look('commits', [config.files(), config.commits]);
      expect([...places.keys()]).toEqual(expect.arrayContaining(['requests', 'files', 'state', 'json', 'commits']));
      const leaks = [...places].flatMap(([where, texts]) =>
        [...texts].filter(holdsMarker).map((text) => `${where}: ${text}`),
      );
      expect(leaks).toEqual([]);
    },
  };
}

async function assign(tab: Awaited<ReturnType<typeof watchedTab>>, repositories: readonly string[]): Promise<void> {
  for (const repository of repositories) {
    tab.assignments.setProfiles(repository, ['ios.yaml']);
  }
  await vi.waitFor(() => {
    expect(tab.preferences.savesToGitHub.value).toBeUndefined();
  });
}

/** With the review of one repository open, and a value typed for each of its secrets. */
async function watchedApp() {
  const tab = await watchedTab();
  await assign(tab, ['lunch/app']);
  await tab.apply.startReview('lunch/app', ['/profiles/ios.yaml']);
  tab.apply.secretValues.type(repositorySecret, `${marker}\n`);
  tab.apply.secretValues.type(environmentSecret, marker);
  return tab;
}

/** With the review of two repositories open, one value typed for both of them and another for one alone. */
async function watchedBatch() {
  const tab = await watchedTab();
  const { batch } = tab;
  await reviewBatchOn(batch, ['lunch/app', 'lunch/api']);
  const secretNamed = (name: string) => {
    const found = batch.secrets.list.value.find((secret) => secret.name === name);
    if (found === undefined) {
      throw new Error(`The batch doesn't ask for ${name}.`);
    }
    return found;
  };
  batch.secrets.values.type(environmentSecret, marker);
  batch.secrets.separateValues(secretNamed('NPM_TOKEN'), true);
  batch.secrets.values.type({ ...repositorySecret, repository: 'lunch/api' }, `${separateMarker}\n`);
  return tab;
}

const lost = new GitHubError(500, 'Failed to fetch', { receivedResponse: false });

test('the look for a trace finds each form of the value, wherever it hides', () => {
  const encoded = `before ${encodeURIComponent(marker)} after`;
  const inBase64 = toBase64(new TextEncoder().encode(`{"value":"${marker}"}`));
  for (const text of [`a${marker}b`, encoded, inBase64, `secret=${new URLSearchParams([['v', marker]]).toString()}`]) {
    expect(holdsMarker(text), text).toBe(true);
  }
  const error = new Error('Safe', { cause: { request: new Map([['body', [marker]]]) } });
  expect([...stringsIn(error)].some(holdsMarker)).toBe(true);
  expect(holdsMarker('mark er value')).toBe(false);
});

test('a value that is set leaves no trace, and its record is committed without it', async () => {
  const { apply, app, assignments, expectNoTrace } = await watchedApp();

  await apply.apply();

  expect(apply.state.value.kind).toBe('applied');
  expect(secretsWritten(app.calls)).toEqual([
    `environments/production/secrets/SIGNING_KEY = ${marker}`,
    `actions/secrets/NPM_TOKEN = ${marker}`,
  ]);
  await vi.waitFor(async () => {
    expect(assignments.assignment('lunch/app')?.applied).toHaveLength(1);
    expect(await namesIn('/queue')).toEqual([]);
  });
  expectNoTrace();
});

test('a value beside filler, and one that takes its place, leave no trace', async () => {
  const { apply, api, assignments, open, preferences, expectNoTrace } = await watchedTab();
  const review = async (tab: { readonly apply: typeof apply }): Promise<void> => {
    await tab.apply.startReview('lunch/api', ['/profiles/ios.yaml']);
  };
  await review({ apply });
  apply.secretValues.type(environmentSecret, marker);
  apply.secretValues.useFillerFor(repositorySecret, true);
  await apply.apply();
  await vi.waitFor(() => {
    expect(preferences.savesToGitHub.value).toBeUndefined();
  });
  const [token] = api.state.secrets;
  expect(assignments.fillers.holds('lunch/api', { state: 'set', name: 'NPM_TOKEN', updated_at: '', ...token })).toBe(
    true,
  );

  const next = await open();
  await review(next);
  next.apply.secretValues.type(repositorySecret, marker);
  await next.apply.apply();
  expect(secretsWritten(api.calls)).toEqual([
    `environments/production/secrets/SIGNING_KEY = ${marker}`,
    `actions/secrets/NPM_TOKEN = ${fillerValue}`,
    `actions/secrets/NPM_TOKEN = ${marker}`,
  ]);
  await vi.waitFor(() => {
    expect(next.preferences.savesToGitHub.value).toBeUndefined();
  });
  expectNoTrace();
});

test.each([
  ['GitHub refuses', answered(422, 'Validation Failed')],
  ['a dropped connection loses', lost],
])('a value whose write %s leaves no trace, nor does trying it again', async (_name, failure) => {
  const { apply, queue, app, expectNoTrace } = await watchedApp();
  app.fail(putToken, failure, 2);

  await apply.apply();
  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.notice : state.kind).toContain('NPM_TOKEN');

  const outcome = apply.apply();
  queue.letGo(apply);
  await outcome;
  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([{ status: 'failed' }]);
  });
  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(app.calls).at(-1)).toBe(`actions/secrets/NPM_TOKEN = ${marker}`);
  expect(places.has('errors')).toBe(true);
  expectNoTrace();
});

test('a sign-out in the middle leaves no trace', async () => {
  const { apply, queue, app, expectNoTrace } = await watchedApp();
  app.fail(putToken, answered(401, 'Bad credentials'), 1);

  await apply.apply();
  expect(queue.applies.value).toMatchObject([{ status: 'values-gone' }]);
  expectNoTrace();

  await queue.discardAll();
  expect(await namesIn('/queue')).toEqual([]);
  expectNoTrace();
});

test('a reload in the middle leaves no trace, before or after', async () => {
  const { apply, app, open, hangAt, expectNoTrace } = await watchedApp();
  const hung = hangAt(putToken);
  apply.apply().catch(() => undefined);
  await hung;
  expectNoTrace();

  const { queue } = await open();
  await queue.load();
  expect(queue.applies.value).toMatchObject([{ status: 'values-gone', secretsNotSet: 1 }]);
  expect(secretsWritten(app.calls)).toEqual([`environments/production/secrets/SIGNING_KEY = ${marker}`]);
  expectNoTrace();
});

test('reviewing again keeps a value, and discarding the apply forgets it, without a trace', async () => {
  const { apply, app, expectNoTrace } = await watchedApp();

  await apply.reviewAgain();
  expect(apply.secretsToSet.value).toHaveLength(2);
  await apply.backToEdits();
  expect(apply.secretValues.isEmpty).toBe(false);
  await apply.review();
  expect(apply.secretsToSet.value).toHaveLength(2);
  expectNoTrace();

  await apply.close();
  expect(apply.secretValues.isEmpty).toBe(true);
  expect(app.writes).toEqual([]);
  expectNoTrace();
});

const putApiToken = 'PUT /repos/lunch/api/actions/secrets/NPM_TOKEN';
const writtenToApi = [
  `environments/production/secrets/SIGNING_KEY = ${marker}`,
  `actions/secrets/NPM_TOKEN = ${separateMarker}`,
];

test('one value for several repositories and one of its own are set without a trace', async () => {
  const { batch, app, api, applied, expectNoTrace } = await watchedBatch();
  await batch.reviewAgain();
  expectNoTrace();

  await batch.apply();

  expect(applied).toEqual([2]);
  expect(secretsWritten(app.calls)).toEqual(writtenToApi.slice(0, 1));
  expect(secretsWritten(api.calls)).toEqual(writtenToApi);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
  expect(batch.secrets.values.isEmpty).toBe(true);
  expectNoTrace();
});

test.each([
  ['GitHub refuses', answered(422, 'Validation Failed')],
  ['a dropped connection loses', lost],
])('a value of a batch whose write %s leaves no trace, on its page or after it is left', async (_name, failure) => {
  const { batch, queue, api, expectNoTrace } = await watchedBatch();
  api.fail(putApiToken, failure, 2);

  await batch.apply();
  const state = batch.state.value;
  expect(state.kind === 'applied' ? state.results[0]?.said : state.kind).toContain('NPM_TOKEN');
  expect(batch.secrets.values.isEmpty).toBe(false);
  expectNoTrace();

  await batch.reviewAgain();
  const applying = batch.apply();
  await batch.close();
  await applying;
  expect(batch.secrets.values.isEmpty).toBe(true);
  expect(queue.applies.value).toMatchObject([{ repository: 'lunch/api', status: 'failed', secretsNotSet: 1 }]);
  expectNoTrace();

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(api.calls).at(-1)).toBe(writtenToApi[1]);
  expect(places.has('errors')).toBe(true);
  expectNoTrace();
});

test('a sign-out in the middle of a batch leaves no trace', async () => {
  const { batch, queue, api, signedOut, expectNoTrace } = await watchedBatch();
  api.fail(putApiToken, answered(401, 'Bad credentials'), 1);

  await batch.apply();
  expect(signedOut()).toBe(1);
  expect(batch.secrets.values.isEmpty).toBe(true);
  expect(queue.holdsSecretValues.value).toBe(false);
  expect(queue.applies.value).toMatchObject([{ repository: 'lunch/api', status: 'values-gone' }]);
  expectNoTrace();

  await queue.discardAll();
  expect(await namesIn('/queue')).toEqual([]);
  expectNoTrace();
});

test('discarding a batch forgets its values without a trace', async () => {
  const { batch, app, api, expectNoTrace } = await watchedBatch();

  await batch.close();

  expect(batch.secrets.values.isEmpty).toBe(true);
  expect([...app.writes, ...api.writes]).toEqual([]);
  expectNoTrace();
});
