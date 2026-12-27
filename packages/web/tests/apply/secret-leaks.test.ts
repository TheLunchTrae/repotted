import { signal } from '@preact/signals';
import { createGitHub, type GitHub, GitHubError, toBase64 } from '@repotted/core';
import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered, FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { Notifications } from '../../src/app/notifications.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { watchFiles } from '../../src/engine/files.js';
import { namesIn } from '../support/applies.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';
import { secretsWritten } from '../support/sealed-box.js';
import { environmentSecret, repositorySecret, tabOn, textWithSecrets } from '../support/secret-review.js';

const marker = 'mark/er+ value?&=é-7f3a9';
const putToken = 'PUT /repos/lunch/app/actions/secrets/NPM_TOKEN';

/** However many bytes come before it, one of these is in the base64 of a text that holds the marker. */
function base64Forms(text: string): string[] {
  return ['', 'x', 'xx'].map((before) => toBase64(new TextEncoder().encode(before + text)).slice(4, -4));
}

const forms = [
  marker,
  encodeURI(marker),
  encodeURIComponent(marker),
  new URLSearchParams([['', marker]]).toString().slice(1),
  Array.from(new TextEncoder().encode(marker), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  ...base64Forms(marker),
  ...base64Forms(marker).map((form) => form.replaceAll('+', '-').replaceAll('/', '_')),
];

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
async function watchedApp() {
  const app = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at: '2026-10-04T08:30:00Z' }] });
  const config = new FakeGitRepository();
  const fleet = new FakeFleet([app, config]);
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
      const { apply, queue } = tab;
      look('state', [apply, queue, notifications, preferences, browser]);
      look('json', JSON.stringify([apply.state, apply.secretsToSet, queue.applies, queue.held, apply.secretValues]));
    };
    return { ...tab, assignments, preferences };
  };
  const first = await open();
  first.assignments.setProfiles('lunch/app', ['ios.yaml']);
  await vi.waitFor(() => {
    expect(first.preferences.savesToGitHub.value).toBeUndefined();
  });
  await first.apply.startReview('lunch/app', ['/profiles/ios.yaml']);
  first.apply.secretValues.type(repositorySecret, `${marker}\n`);
  first.apply.secretValues.type(environmentSecret, marker);
  snapshot();
  return {
    ...first,
    app,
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
