import { computed, signal } from '@preact/signals';
import { createPlan, type GitHub, GitHubError, parseRepo } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { responseError } from '../../../core/src/github/client.js';
import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered, FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { holdRequests } from '../../../core/tests/support/hold-requests.js';
import { ApplyQueue, type ApplyQueueOptions, type ApplyRequest } from '../../src/app/apply/apply-queue.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { assignmentKey, noAssignments, type ProfileAssignments } from '../../src/app/repositories/assignment-review.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { mkdir, readFile, writeFile } from '../../src/engine/files.js';
import { namesIn, writes } from '../support/applies.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { memory } from '../support/preferences.js';

const minute = 60_000;
const queuedAt = Date.UTC(2026, 0, 1, 12);
const desired = { repository: { has_wiki: false }, labels: [{ name: 'triage', color: 'ededed' }] };

async function requestFor(fake: FakeGitHub, extra: Partial<ApplyRequest> = {}): Promise<ApplyRequest> {
  return {
    repository: fake.fullName,
    profileName: 'web',
    plan: await createPlan(fake, parseRepo(fake.fullName), desired),
    assignmentKey: undefined,
    record: undefined,
    ...extra,
  };
}

function queueFor(github: GitHub, options: Partial<ApplyQueueOptions> = {}) {
  const applied: number[] = [];
  const signedOut = vi.fn();
  const queue = new ApplyQueue({
    github,
    account: 'trae',
    onSignedOut: signedOut,
    assignments: noAssignments,
    now: () => queuedAt,
    filesKept: () => Promise.resolve(),
    assignmentsLoaded: Promise.resolve(),
    profilesMoved: () => Promise.resolve(),
    hasUnsavedRecords: signal(false),
    onApplied: (repositories) => applied.push(repositories),
    ...options,
  });
  return { queue, applied, signedOut };
}

function statuses(queue: ApplyQueue): string[] {
  return queue.applies.value.map((apply) => `${apply.repository} ${apply.status}`);
}

/**
 * A tab that queued an apply of each repository and closed while it wrote the
 * first: after `writesBeforeClosing` of its writes landed, no request of that
 * tab's is answered again. The second repository's apply never began.
 */
async function closedTab(
  fakes: readonly FakeGitHub[],
  writesBeforeClosing: number,
  requests?: readonly ApplyRequest[],
  assignments: ProfileAssignments = noAssignments,
) {
  const fleet = new FakeFleet(fakes);
  let written = 0;
  const closing: GitHub = {
    request: (method, path, body) => {
      if (method !== 'GET' && written >= writesBeforeClosing) {
        return new Promise(() => undefined);
      }
      written += method === 'GET' ? 0 : 1;
      return fleet.request(method, path, body);
    },
  };
  const { queue } = queueFor(closing, { assignments });
  for (const request of requests ?? (await Promise.all(fakes.map((fake) => requestFor(fake))))) {
    queue.add(request).catch(() => undefined);
  }
  await vi.waitFor(async () => {
    expect(fakes.flatMap(writes)).toHaveLength(writesBeforeClosing);
    expect(await namesIn('/queue')).toHaveLength(fakes.length);
    expect(statuses(queue)[0]).toContain('writing');
  });
  return fleet;
}

class GitHubCountingOpenReads extends FakeGitHub {
  #open = 0;
  mostReadsOpen = 0;

  override async request(...args: Parameters<FakeGitHub['request']>): Promise<unknown> {
    if (args[0] !== 'GET') {
      return super.request(...args);
    }
    this.#open += 1;
    this.mostReadsOpen = Math.max(this.mostReadsOpen, this.#open);
    await Promise.resolve();
    this.#open -= 1;
    return super.request(...args);
  }
}

test('an apply alone in the queue reads side by side, and one queued with others reads one at a time', async () => {
  const github = (name: string) => new GitHubCountingOpenReads({}, name);
  const alone = github('lunch/alone');
  const { queue: one } = queueFor(alone);
  const request = await requestFor(alone);
  alone.mostReadsOpen = 0;
  await one.add(request);
  expect(alone.mostReadsOpen).toBeGreaterThan(1);

  const fakes = ['lunch/app', 'lunch/api'].map(github);
  const { queue: several } = queueFor(new FakeFleet(fakes));
  const requests = await Promise.all(fakes.map((fake) => requestFor(fake)));
  for (const fake of fakes) {
    fake.mostReadsOpen = 0;
  }
  fakes[0]?.fail(/^GET /u, answered(403, 'API rate limit exceeded'));
  const outcomes = await Promise.allSettled(requests.map((each) => several.add(each)));
  expect(outcomes.map((outcome) => outcome.status)).toEqual(['rejected', 'fulfilled']);
  expect(fakes.map((fake) => fake.mostReadsOpen)).toEqual([1, 1]);
});

test('queued plans are kept as files, written one repository at a time in order, and gone once written', async () => {
  const app = new GitHubWithHeldRequests({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const { queue, applied } = queueFor(new FakeFleet([app, api]));
  const [first, second] = [await requestFor(app), await requestFor(api)];

  app.hold();
  const outcomes = [queue.add(first), queue.add(second)];
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toHaveLength(2);
    expect(statuses(queue)).toEqual(['lunch/app writing', 'lunch/api waiting']);
  });
  expect(queue.progress.value).toMatchObject({ finished: 0, total: 2, current: { repository: 'lunch/app' } });
  expect(writes(api)).toEqual([]);
  await app.release();

  expect((await Promise.all(outcomes)).map((outcome) => outcome.applied.length)).toEqual([2, 2]);
  expect(writes(app)).toEqual(['PATCH /repos/lunch/app', 'POST /repos/lunch/app/labels']);
  expect(writes(api)).toEqual(['PATCH /repos/lunch/api', 'POST /repos/lunch/api/labels']);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
    expect(queue.running.value).toBe(false);
  });
  expect(queue.progress.value).toBeUndefined();
  // The pages that added them say so themselves.
  expect(applied).toEqual([]);
});

test('an entry is kept as begun before GitHub is asked for anything', async () => {
  const app = new FakeGitHub();
  const kept = Promise.withResolvers<undefined>();
  const { queue } = queueFor(app, { filesKept: () => kept.promise });
  const request = await requestFor(app);
  const readsToPlan = app.calls.length;

  const outcome = queue.add(request);
  await vi.waitFor(async () => {
    const [file = ''] = await namesIn('/queue');
    expect(JSON.parse(await readFile(`/queue/${file}`, 'utf8'))).toMatchObject({ hasBegun: true });
  });
  expect(app.calls).toHaveLength(readsToPlan);
  kept.resolve(undefined);

  expect((await outcome).applied).toHaveLength(2);
});

test('a reload within the hour carries on by itself: a cut-off apply writes only what is left, and one never begun is written as reviewed', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const fleet = await closedTab([app, api], 1);
  expect(writes(app)).toEqual(['PATCH /repos/lunch/app']);

  const { queue, applied } = queueFor(fleet, { now: () => queuedAt + 60 * minute });
  await queue.load();

  await vi.waitFor(() => {
    expect(applied).toEqual([2]);
  });
  expect(writes(app)).toEqual(['PATCH /repos/lunch/app', 'POST /repos/lunch/app/labels']);
  expect(writes(api)).toEqual(['PATCH /repos/lunch/api', 'POST /repos/lunch/api/labels']);
  expect(queue.applies.value).toEqual([]);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test('after an hour nothing is written until it is continued', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const fleet = await closedTab([app, api], 0);

  const { queue, applied } = queueFor(fleet, { now: () => queuedAt + 61 * minute });
  await queue.load();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(statuses(queue)).toEqual(['lunch/app held', 'lunch/api held']);
  expect(queue.held.value).toEqual({ repositories: 2, changes: 4, since: queuedAt, signInLost: false });
  expect(queue.running.value).toBe(false);
  expect([...writes(app), ...writes(api)]).toEqual([]);

  await queue.continueHeld();

  await vi.waitFor(() => {
    expect(applied).toEqual([2]);
  });
  expect(queue.held.value).toBeUndefined();
  expect(writes(api)).toEqual(['PATCH /repos/lunch/api', 'POST /repos/lunch/api/labels']);
});

test('what waits to be continued can be discarded, and a clock set back since asks too', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const fleet = await closedTab([app], 0);

  const { queue } = queueFor(fleet, { now: () => queuedAt - minute });
  await queue.load();
  expect(statuses(queue)).toEqual(['lunch/app held']);
  await queue.discardHeld();

  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
  expect(writes(app)).toEqual([]);
});

test('a repository that changed while the tab was closed gets nothing written, and a new apply of it replaces the entry', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const fleet = await closedTab([app, api], 0);
  // Never begun, so it is written only if the repository still needs exactly the reviewed changes.
  api.state.repository['has_wiki'] = false;

  const { queue, applied } = queueFor(fleet);
  await queue.load();
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/api stale']);
  });

  expect(queue.applies.value[0]?.message).toContain('lunch/api changed since you reviewed this apply');
  expect(writes(api)).toEqual([]);
  expect(applied).toEqual([1]);
  expect(await namesIn('/queue')).toHaveLength(1);

  const fresh = queue.add(await requestFor(api));
  expect(statuses(queue)).toEqual(['lunch/api waiting']);
  expect((await fresh).applied).toHaveLength(1);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test('an apply GitHub refuses partway says what stays written, and trying again writes only the rest', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const fleet = await closedTab([app], 0);
  app.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);

  const { queue, applied } = queueFor(fleet);
  await queue.load();
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app failed']);
  });
  expect(queue.applies.value[0]?.message).toContain('1 change before it stays written');
  expect(queue.running.value).toBe(false);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');

  await vi.waitFor(() => {
    expect(applied).toEqual([1]);
  });
  expect(writes(app)).toEqual([
    'PATCH /repos/lunch/app',
    'POST /repos/lunch/app/labels',
    'POST /repos/lunch/app/labels',
  ]);
  expect(app.state.labels.map((label) => label.name)).toContain('triage');
});

test('a failure tells GitHub’s reason once and what was written, by this try and by those before it', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  app.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed.'), 1);
  app.fail('POST /repos/lunch/app/labels', answered(403, 'Resource not accessible by integration'), 2);
  const { queue } = queueFor(app);
  const messageOnceFailed = async (): Promise<string | undefined> => {
    await vi.waitFor(() => {
      expect(queue.running.value).toBe(false);
      expect(statuses(queue)).toEqual(['lunch/app failed']);
    });
    return queue.applies.value[0]?.message;
  };
  const tryAgain = () => queue.tryAgain(queue.applies.value[0]?.id ?? '');

  const page = {};
  queue.add(await requestFor(app), page).catch(() => undefined);
  queue.letGo(page);
  expect(await messageOnceFailed()).toBe(
    'Failed to update repository settings: Validation Failed. Nothing was written.',
  );

  await tryAgain();
  expect(await messageOnceFailed()).toBe(
    'Failed to create triage: Needs Issues write. 1 change before it stays written, and nothing after it was.',
  );

  await tryAgain();
  expect(await messageOnceFailed()).toBe('Failed to create triage: Needs Issues write. Nothing more was written.');
});

test.each([
  ['whose answer was lost', new GitHubError(500, 'Failed to fetch', { receivedResponse: false }), 'Failed to fetch'],
  ['that a gateway gave up on', answered(504, 'Gateway Timeout'), 'Gateway Timeout'],
])('a write %s is not said to have written nothing', async (_name, failure, reason) => {
  const app = new FakeGitHub({}, 'lunch/app');
  app.fail('PATCH /repos/lunch/app', failure, 1);
  const { queue } = queueFor(app);
  const page = {};

  await expect(queue.add(await requestFor(app), page)).rejects.toThrow();
  queue.letGo(page);

  expect(queue.applies.value[0]?.message).toBe(
    `Failed to update repository settings: ${reason}. Nothing more was written.`,
  );
});

test('trying again while GitHub still limits requests keeps the apply', async () => {
  const app = new FakeGitHub({ repository: { has_wiki: false } }, 'lunch/app');
  const fleet = await closedTab([app], 0);
  const limited = responseError(403, { message: 'API rate limit exceeded for user ID 7.' }, { 'retry-after': '60' });
  app.fail('POST /repos/lunch/app/labels', limited);
  const { queue, applied } = queueFor(fleet);
  await queue.load();
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app failed']);
  });
  app.fail('GET /repos/lunch/app/labels', limited);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');

  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });
  expect(statuses(queue)).toEqual(['lunch/app failed']);
  expect(applied).toEqual([]);
});

test("another account's entries and unreadable ones are removed without being run", async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const fleet = await closedTab([app], 0);
  await mkdir('/queue', { recursive: true });
  await writeFile('/queue/broken.json', '{ not json');

  const { queue } = queueFor(fleet, { account: 'someone-else' });
  await queue.load();

  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
  expect(writes(app)).toEqual([]);
});

test('a lost sign-in stops the queue once, and what is left stays kept and waits to be continued', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const fleet = await closedTab([app, api], 0);
  app.fail('PATCH /repos/lunch/app', answered(401, 'Bad credentials'), 1);

  const { queue, signedOut } = queueFor(fleet);
  await queue.load();
  await vi.waitFor(() => {
    expect(signedOut).toHaveBeenCalledOnce();
  });

  expect(statuses(queue)).toEqual(['lunch/app held', 'lunch/api held']);
  expect(await namesIn('/queue')).toHaveLength(2);
  expect(writes(api)).toEqual([]);

  // The next sign-in, minutes later, opens the app afresh, and still writes nothing unasked.
  const requestsBefore = [...writes(app), ...writes(api)];
  const next = queueFor(fleet, { now: () => queuedAt + 5 * minute });
  await vi.waitFor(async () => {
    await next.queue.load();
    expect(statuses(next.queue)).toEqual(['lunch/app held', 'lunch/api held']);
  });
  expect(next.queue.held.value?.signInLost).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect([...writes(app), ...writes(api)]).toEqual(requestsBefore);

  // An apply of one of them reviewed since replaces the one that waits.
  const fresh = next.queue.add(await requestFor(api));
  expect(statuses(next.queue)).toEqual(['lunch/app held', 'lunch/api waiting']);
  expect((await fresh).applied).toHaveLength(2);
  expect(writes(app)).toEqual(requestsBefore);
});

test('a try that fails before it writes leaves the entry as never begun, so trying again still needs the reviewed plan exactly', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const fleet = await closedTab([app, api], 0);
  api.fail(/^GET /u, new Error('Failed to fetch'), 1);

  const { queue } = queueFor(fleet);
  await queue.load();
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/api failed']);
  });
  expect(writes(api)).toEqual([]);
  api.state.repository['has_wiki'] = false;

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');

  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/api stale']);
  });
  expect(writes(api)).toEqual([]);
});

test("nothing is written until the repositories' profiles are read", async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const loaded = Promise.withResolvers<undefined>();
  const { queue } = queueFor(app, { assignmentsLoaded: loaded.promise });
  const request = await requestFor(app);
  const readsToPlan = app.calls.length;

  const outcome = queue.add(request);
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(true);
  });
  expect(app.calls).toHaveLength(readsToPlan);
  loaded.resolve(undefined);

  expect((await outcome).applied).toHaveLength(2);
});

test('an apply finished after a reload records it, and one whose repository profiles changed since is refused', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const profilesByRepository: Record<string, string[]> = { 'lunch/app': ['web.yaml'], 'lunch/api': ['web.yaml'] };
  const recordApplied = vi.fn<ProfileAssignments['recordApplied']>(() => Promise.resolve(true));
  const assignments: ProfileAssignments = {
    ...noAssignments,
    profilesOf: (repository) => profilesByRepository[repository] ?? [],
    recordApplied,
  };
  const versions = [{ profile: 'web.yaml', version: 'reviewed' }];
  const fleet = await closedTab(
    [app, api],
    0,
    await Promise.all(
      [app, api].map((fake) =>
        requestFor(fake, {
          assignmentKey: assignmentKey(assignments, fake.fullName),
          record: { kind: 'applied', versions, notify: false },
        }),
      ),
    ),
    assignments,
  );
  profilesByRepository['lunch/api'] = ['web.yaml', 'added-since.yaml'];

  const { queue, applied } = queueFor(fleet, { assignments });
  await queue.load();
  await vi.waitFor(() => {
    expect(applied).toEqual([1]);
  });

  expect(recordApplied.mock.calls).toEqual([['lunch/app', versions, [], { notify: false }]]);
  expect(statuses(queue)).toEqual(['lunch/api failed']);
  expect(queue.applies.value[0]?.message).toContain('assignment changed since review');
  expect(writes(api)).toEqual([]);

  await queue.dismiss(queue.applies.value[0]?.id ?? '');
  expect(queue.applies.value).toEqual([]);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test.each([
  { listed: ['web.yaml', 'added.yaml', 'own.yaml'], finishes: true },
  { listed: ['added.yaml', 'web.yaml', 'own.yaml'], finishes: false },
])('an apply cut off after the profile it adds was saved finishes only with it last: $listed', async (reloaded) => {
  const app = new FakeGitHub({}, 'lunch/app');
  let profiles = ['web.yaml', 'own.yaml'];
  const assignments: ProfileAssignments = {
    ...noAssignments,
    profilesOf: () => profiles,
    ownSettingsOf: () => ['own.yaml'],
  };
  const fleet = await closedTab(
    [app],
    0,
    [
      await requestFor(app, {
        assignmentKey: assignmentKey(assignments, app.fullName),
        record: { kind: 'added', profile: 'added.yaml', version: 'reviewed', notify: false },
      }),
    ],
    assignments,
  );
  profiles = reloaded.listed;

  const { queue } = queueFor(fleet, { assignments });
  await queue.load();
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(reloaded.finishes ? [] : ['lunch/app failed']);
  });

  expect(writes(app).length > 0).toBe(reloaded.finishes);
});

const reviewedVersions = [{ profile: 'web.yaml', version: 'reviewed' }];

/** An apply of lunch/app that is written whole, while saving what it records fails. */
async function writtenWithoutItsRecord(
  options: Partial<ApplyQueueOptions> = {},
  savedState = '{"profiles":["web.yaml"]}',
) {
  const app = new FakeGitHub({ repository: { has_wiki: true } }, 'lunch/app');
  const saves = { value: false };
  const recordApplied = vi.fn<ProfileAssignments['recordApplied']>(() => Promise.resolve(saves.value));
  const assignments: ProfileAssignments = { ...noAssignments, savedStateOf: () => savedState, recordApplied };
  const { queue } = queueFor(app, { assignments, ...options });
  const outcome = await queue.add(
    await requestFor(app, { record: { kind: 'applied', versions: reviewedVersions, notify: true } }),
  );
  expect(await outcome.recorded).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(await namesIn('/queue')).toHaveLength(1);
  return { app, saves, recordApplied, assignments, queue, written: writes(app) };
}

test('an apply whose record could not be saved is recorded after a reload, and never written again', async () => {
  const { app, saves, recordApplied, assignments, written } = await writtenWithoutItsRecord();
  app.state.repository['has_wiki'] = true;

  saves.value = true;
  const { queue: reloaded, applied } = queueFor(app, { assignments });
  await reloaded.load();
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });

  expect(recordApplied.mock.calls).toEqual([
    ['lunch/app', reviewedVersions, [], { notify: true }],
    ['lunch/app', reviewedVersions, [], { notify: true, onlyOverSavedState: '{"profiles":["web.yaml"]}' }],
  ]);
  expect(writes(app)).toEqual(written);
  expect(app.state.repository['has_wiki']).toBe(true);
  expect(applied).toEqual([]);
  expect(reloaded.applies.value).toEqual([]);
});

async function visitWithSharedPreferences(config: GitHub, app: FakeGitHub) {
  const preferences = new SharedPreferences(config, memory(), () => undefined);
  await preferences.use({ kind: 'repository', repository: 'lunch/config', path: 'profiles' });
  const assignments = new RepositoryProfiles(preferences, {
    listings: signal([]),
    listed: signal(true),
    folder: signal('/profiles'),
  });
  const hasUnsavedRecords = computed(() => preferences.savesToGitHub.value !== undefined);
  return { preferences, assignments, queue: queueFor(app, { assignments, hasUnsavedRecords }).queue };
}

test('of two applies of a repository whose records could not be saved, a reload records the later', async () => {
  const config = new FakeGitRepository();
  const app = new FakeGitHub({ repository: { has_wiki: true } }, 'lunch/app');
  const { preferences, assignments, queue } = await visitWithSharedPreferences(config, app);
  assignments.setProfiles('lunch/app', ['web.yaml']);
  await vi.waitFor(() => {
    expect(preferences.savesToGitHub.value).toBeUndefined();
  });

  config.refuseWrites = new GitHubError(403, 'Write refused');
  for (const version of ['first', 'second']) {
    app.state.repository['has_wiki'] = true;
    const record: ApplyRequest['record'] = {
      kind: 'applied',
      versions: [{ profile: 'web.yaml', version }],
      notify: false,
    };
    const outcome = await queue.add(await requestFor(app, { record }));
    expect(await outcome.recorded).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(await namesIn('/queue')).toHaveLength(1);

  config.refuseWrites = undefined;
  const reloaded = await visitWithSharedPreferences(config, app);
  await reloaded.queue.load();
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });

  expect(reloaded.assignments.assignment('lunch/app')?.applied).toEqual([{ profile: 'web.yaml', version: 'second' }]);
});

test('a record refused after the profiles chosen before it were saved is recorded after a reload', async () => {
  const config = new FakeGitRepository();
  const app = new FakeGitHub({ repository: { has_wiki: true } }, 'lunch/app');
  const firstSave = Promise.withResolvers<undefined>();
  let saves = 0;
  const savingOnce: GitHub = {
    request: async (method, path, body) => {
      if (method === 'PUT') {
        saves += 1;
        if (saves > 1) {
          throw new GitHubError(403, 'Write refused');
        }
        await firstSave.promise;
      }
      return config.request(method, path, body);
    },
  };
  const { assignments, queue } = await visitWithSharedPreferences(savingOnce, app);
  assignments.setProfiles('lunch/app', ['web.yaml']);
  await vi.waitFor(() => {
    expect(saves).toBe(1);
  });
  const versions = [{ profile: 'web.yaml', version: 'first' }];
  const outcome = await queue.add(await requestFor(app, { record: { kind: 'applied', versions, notify: false } }));
  firstSave.resolve(undefined);
  expect(await outcome.recorded).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const reloaded = await visitWithSharedPreferences(config, app);
  await reloaded.queue.load();
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });

  expect(reloaded.assignments.assignment('lunch/app')).toEqual({ profiles: ['web.yaml'], applied: versions });
});

test('a written apply that waits for its record keeps no plan, and is never held or shown, however old', async () => {
  const { app, assignments, written } = await writtenWithoutItsRecord();
  const [name = ''] = await namesIn('/queue');
  const kept: unknown = JSON.parse(await readFile(`/queue/${name}`, 'utf8'));
  expect(kept).toMatchObject({ written: true, repository: 'lunch/app' });
  expect(kept).not.toHaveProperty('plan');
  expect(kept).not.toHaveProperty('hasBegun');

  const { queue: reloaded } = queueFor(app, { assignments, now: () => queuedAt + 90 * minute });
  await reloaded.load();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(reloaded.held.value).toBeUndefined();
  expect(reloaded.applies.value).toEqual([]);
  expect(reloaded.running.value).toBe(false);
  expect(writes(app)).toEqual(written);
  expect(await namesIn('/queue')).toEqual([name]);

  await reloaded.continueHeld();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(writes(app)).toEqual(written);
});

test('a record left by an earlier visit waits for the profiles to be read, and goes when the repository is applied to again first', async () => {
  const { app, saves, recordApplied, assignments } = await writtenWithoutItsRecord();
  saves.value = true;
  const loaded = Promise.withResolvers<undefined>();
  const { queue: reloaded } = queueFor(app, { assignments, assignmentsLoaded: loaded.promise });
  await reloaded.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(recordApplied).toHaveBeenCalledTimes(1);

  app.state.repository['has_wiki'] = true;
  const again = reloaded.add(await requestFor(app, { record: { kind: 'applied', versions: [], notify: false } }));
  loaded.resolve(undefined);
  await (
    await again
  ).recorded;

  expect(recordApplied.mock.calls.slice(1)).toEqual([['lunch/app', [], [], { notify: false }]]);
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test('a record that could not be saved stays while a later apply of its repository fails, and goes once one is written', async () => {
  const { app, queue } = await writtenWithoutItsRecord({ hasUnsavedRecords: signal(true) });
  const [unrecorded = ''] = await namesIn('/queue');
  app.state.repository['has_wiki'] = true;
  app.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const record: ApplyRequest['record'] = { kind: 'applied', versions: [], notify: false };

  const page = {};
  await expect(queue.add(await requestFor(app, { record }), page)).rejects.toThrow(
    'Failed to update repository settings',
  );
  queue.letGo(page);
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app failed']);
  });
  const kept = await namesIn('/queue');
  expect(kept).toHaveLength(2);
  expect(kept).toContain(unrecorded);

  await queue.tryAgain(queue.applies.value[0]?.id ?? '');
  await vi.waitFor(async () => {
    expect(statuses(queue)).toEqual([]);
    expect(await namesIn('/queue')).not.toContain(unrecorded);
  });
});

test('a record left by an earlier visit is saved by the next one when a later apply of its repository failed', async () => {
  const { app, saves, recordApplied, assignments } = await writtenWithoutItsRecord();
  const loaded = Promise.withResolvers<undefined>();
  const { queue: second } = queueFor(app, { assignments, assignmentsLoaded: loaded.promise });
  await second.load();
  app.state.repository['has_wiki'] = true;
  app.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const failing = second.add(await requestFor(app, { record: { kind: 'applied', versions: [], notify: false } }));
  loaded.resolve(undefined);
  await expect(failing).rejects.toThrow('Failed to update repository settings');
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toHaveLength(2);
  });
  expect(recordApplied).toHaveBeenCalledTimes(1);

  saves.value = true;
  const { queue: third } = queueFor(app, { assignments });
  await third.load();
  await vi.waitFor(() => {
    expect(recordApplied.mock.calls.slice(1)).toEqual([
      ['lunch/app', reviewedVersions, [], { notify: true, onlyOverSavedState: '{"profiles":["web.yaml"]}' }],
    ]);
  });
  expect(statuses(third)).toEqual(['lunch/app failed']);
});

test('of the records two visits left for one repository, only the later is saved', async () => {
  await writtenWithoutItsRecord();
  const [earlier = ''] = await namesIn('/queue');
  const later = (await readFile(`/queue/${earlier}`, 'utf8'))
    .replace('"position":1', '"position":2')
    .replace(/"savedStateWhenWritten":"(?:[^"\\]|\\.)*"/u, '"savedStateWhenWritten":"later"');
  expect(later).toContain('"position":2');
  await writeFile('/queue/later.json', later);
  const recordApplied = vi.fn<ProfileAssignments['recordApplied']>(() => Promise.resolve(true));

  const { queue } = queueFor(new FakeGitHub({}, 'lunch/app'), { assignments: { ...noAssignments, recordApplied } });
  await queue.load();
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });

  expect(recordApplied.mock.calls.map((call) => call[3]?.onlyOverSavedState)).toEqual(['later']);
});

test('a record that fails after the repository was applied to again keeps no file', async () => {
  const app = new FakeGitHub({ repository: { has_wiki: true } }, 'lunch/app');
  const firstRecord = Promise.withResolvers<boolean>();
  const recordApplied = vi
    .fn<ProfileAssignments['recordApplied']>(() => Promise.resolve(true))
    .mockReturnValueOnce(firstRecord.promise);
  const { queue } = queueFor(app, { assignments: { ...noAssignments, recordApplied } });
  const record: ApplyRequest['record'] = { kind: 'applied', versions: reviewedVersions, notify: false };
  await queue.add(await requestFor(app, { record }));
  app.state.repository['has_wiki'] = true;
  const again = await queue.add(await requestFor(app, { record }));
  await again.recorded;

  firstRecord.resolve(false);

  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });
});

test('an apply cut off by a version that left its plan in the file is carried on as one cut off while it wrote', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const recordApplied = vi.fn<ProfileAssignments['recordApplied']>(() => Promise.resolve(true));
  const assignments = { ...noAssignments, recordApplied };
  const fleet = await closedTab(
    [app],
    1,
    [await requestFor(app, { record: { kind: 'applied', versions: reviewedVersions, notify: false } })],
    assignments,
  );
  const [name = ''] = await namesIn('/queue');
  expect(JSON.parse(await readFile(`/queue/${name}`, 'utf8'))).toMatchObject({ hasBegun: true });

  const { queue, applied } = queueFor(fleet, { assignments });
  await queue.load();
  await vi.waitFor(async () => {
    expect(applied).toEqual([1]);
    expect(await namesIn('/queue')).toEqual([]);
  });

  expect(writes(app)).toEqual(['PATCH /repos/lunch/app', 'POST /repos/lunch/app/labels']);
  expect(recordApplied.mock.calls).toEqual([['lunch/app', reviewedVersions, [], { notify: false }]]);
});

test('what an unsaved record keeps goes once it is saved or discarded, or the repository is applied to again', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const hasUnsavedRecords = signal(true);
  let saves = false;
  const { queue } = queueFor(app, {
    hasUnsavedRecords,
    assignments: { ...noAssignments, recordApplied: () => Promise.resolve(saves) },
  });
  const record: ApplyRequest['record'] = { kind: 'applied', versions: [], notify: true };
  const applyOnce = async (): Promise<void> => {
    app.state.repository['has_wiki'] = true;
    await (
      await queue.add(await requestFor(app, { record }))
    ).recorded;
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  await applyOnce();
  const [first] = await namesIn('/queue');
  await applyOnce();
  const second = await namesIn('/queue');
  expect(second).toHaveLength(1);
  expect(second).not.toContain(first);

  hasUnsavedRecords.value = false;
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toEqual([]);
  });

  hasUnsavedRecords.value = true;
  await applyOnce();
  expect(await namesIn('/queue')).toHaveLength(1);
  saves = true;
  await applyOnce();
  expect(await namesIn('/queue')).toEqual([]);
});

test('an apply that failed counts as done in how far the queue is', async () => {
  const fakes = ['lunch/app', 'lunch/api', 'lunch/web'].map((name) => new FakeGitHub({}, name));
  fakes[0]?.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const { queue } = queueFor(new FakeFleet(fakes));
  const page = {};
  const shown = new Set<string>();
  queue.progress.subscribe((progress) => {
    if (progress?.current !== undefined) {
      shown.add(`${progress.current.repository}: ${progress.finished + 1} of ${progress.total}`);
    }
  });

  for (const request of await Promise.all(fakes.map((fake) => requestFor(fake)))) {
    queue.add(request, page).catch(() => undefined);
  }
  queue.letGo(page);
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app failed']);
  });

  expect([...shown]).toEqual(['lunch/app: 1 of 3', 'lunch/api: 2 of 3', 'lunch/web: 3 of 3']);
});

test('an apply with nothing to write counts in how far the queue is only when no other writes', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const web = new FakeGitHub({}, 'lunch/web');
  const { queue, applied } = queueFor(new FakeFleet([app, api, web]));
  await queue.add(await requestFor(app));
  await queue.add(await requestFor(web));
  await vi.waitFor(() => expect(queue.running.value).toBe(false));
  const shown = new Set<string>();
  queue.progress.subscribe((progress) => {
    if (progress?.current !== undefined) {
      shown.add(`${progress.current.repository}: ${progress.finished} of ${progress.total}`);
    }
  });
  const applyAndLetGo = async (fakes: readonly FakeGitHub[]): Promise<void> => {
    const confirmedBefore = applied.length;
    const page = {};
    for (const request of await Promise.all(fakes.map((fake) => requestFor(fake)))) {
      queue.add(request, page).catch(() => undefined);
    }
    queue.letGo(page);
    await vi.waitFor(() => expect(applied).toHaveLength(confirmedBefore + 1));
  };

  await applyAndLetGo([app, api, web]);
  expect([...shown]).toEqual(['lunch/app: 0 of 1', 'lunch/api: 0 of 1', 'lunch/web: 1 of 1']);

  shown.clear();
  await applyAndLetGo([app, web]);
  expect([...shown]).toEqual(['lunch/app: 0 of 2', 'lunch/web: 1 of 2']);
  expect(applied).toEqual([1, 2]);
});

test('signing out discards everything the queue holds', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const fleet = await closedTab([app], 0);
  const { queue } = queueFor(fleet, { now: () => queuedAt + 61 * minute });
  await queue.load();

  await queue.discardAll();

  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
});

test("entries a page lets go stay queued and end as no page's: a failure is kept, and the rest are confirmed", async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  app.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);
  const { queue, applied } = queueFor(new FakeFleet([app, api]));

  const requests = [await requestFor(app), await requestFor(api)] as const;
  const page = {};
  const first = queue.add(requests[0], page);
  const second = queue.add(requests[1], page);
  queue.letGo(page);

  // The page is told at once, since neither had its turn yet.
  await expect(first).rejects.toThrow('The page moved on');
  await expect(second).rejects.toThrow('The page moved on');
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app failed']);
  });
  expect(applied).toEqual([1]);
  expect(writes(api)).toHaveLength(2);
});

test('an entry let go while it is written tells its page how it ended, and keeps its failure', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  app.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);
  const github = holdRequests(app, (method) => method !== 'GET');
  const { queue } = queueFor(github);

  const page = {};
  const outcome = queue.add(await requestFor(app), page);
  await github.entered;
  queue.letGo(page);
  github.release();

  await expect(outcome).rejects.toThrow('Failed to create triage');
  expect(statuses(queue)).toEqual(['lunch/app failed']);
});

test('each page is told how many applies are written before its own', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const { queue } = queueFor(new FakeFleet([app, api]));
  const [onePage, otherPage] = [{}, {}];
  const requests = [await requestFor(app), await requestFor(api)] as const;

  const earlier = queue.add(requests[0], onePage);
  const later = queue.add(requests[1], otherPage);
  expect(queue.earlierThan(onePage)).toBe(0);
  expect(queue.earlierThan(otherPage)).toBe(1);

  await earlier;
  await later;
  expect(queue.earlierThan(otherPage)).toBe(0);
});

test("a page that lets go leaves another page's apply of the same repository alone", async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const { queue } = queueFor(app);
  const [movesOn, stays] = [{}, {}];
  const request = await requestFor(app);

  const letGo = queue.add(request, movesOn);
  const waitedFor = queue.add(request, stays);
  queue.letGo(movesOn);

  await expect(letGo).rejects.toThrow('The page moved on');
  // The apply let go is still written first, so the one waited for finds the repository changed.
  await expect(waitedFor).rejects.toThrow('changed since');
  expect(statuses(queue)).toEqual([]);
});

test('a failure is its page’s to say until the page moves on, and then the queue’s', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  app.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 2);
  const { queue } = queueFor(app);
  const [shows, movesOn] = [{}, {}];

  await expect(queue.add(await requestFor(app), shows)).rejects.toThrow('Failed to create triage');
  expect(statuses(queue)).toEqual([]);
  await queue.shownBy(shows);
  queue.letGo(shows);
  expect(statuses(queue)).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);

  await expect(queue.add(await requestFor(app), movesOn)).rejects.toThrow('Failed to create triage');
  queue.letGo(movesOn);
  expect(statuses(queue)).toEqual(['lunch/app failed']);
});

test('an apply written for a page that moves on before showing it is confirmed by the queue', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const { queue, applied } = queueFor(new FakeFleet([app, api]));
  const [shows, movesOn] = [{}, {}];
  const requests = [await requestFor(app), await requestFor(api)] as const;

  await queue.add(requests[0], shows);
  await queue.shownBy(shows);
  queue.letGo(shows);
  expect(applied).toEqual([]);

  await queue.add(requests[1], movesOn);
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });
  queue.letGo(movesOn);
  expect(applied).toEqual([1]);
});

test('a failure its page had yet to show is kept when the sign-in is lost', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  app.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);
  api.fail(/^(?!GET)/u, answered(401, 'Bad credentials'));
  const { queue } = queueFor(new FakeFleet([app, api]));
  const page = {};
  const requests = [await requestFor(app), await requestFor(api)] as const;

  const failed = queue.add(requests[0], page);
  const refused = queue.add(requests[1], page);
  await expect(failed).rejects.toThrow('Failed to create triage');
  await expect(refused).rejects.toThrow();
  // The page is gone with the sign-in, and what it does later removes nothing.
  await queue.shownBy(page);

  expect(statuses(queue)).toEqual(['lunch/app failed', 'lunch/api held']);
});

test('an entry waits for a move of profiles, and one still to finish tells which profiles it uses', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const moved = Promise.withResolvers<undefined>();
  const { queue } = queueFor(app, {
    profilesMoved: () => moved.promise,
    assignments: { ...noAssignments, profilesOf: () => ['base.yaml'] },
  });
  const request = await requestFor(app, {
    record: { kind: 'added', profile: 'web.yaml', version: 'one', notify: false },
  });
  const readsToPlan = app.calls.length;

  const outcome = queue.add(request);
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(true);
  });
  expect(app.calls).toHaveLength(readsToPlan);
  expect(queue.unfinishedWith(['base.yaml'])).toEqual(['lunch/app']);
  expect(queue.unfinishedWith(['web.yaml'])).toEqual(['lunch/app']);
  expect(queue.unfinishedWith(['other.yaml'])).toEqual([]);

  moved.resolve(undefined);
  await outcome;
  expect(queue.unfinishedWith(['base.yaml', 'web.yaml'])).toEqual([]);
});

test('a failed apply that adds a profile still uses it, until it is dismissed', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const { queue } = queueFor(app);
  const added = await requestFor(app, {
    record: { kind: 'added', profile: 'web.yaml', version: 'one', notify: false },
  });
  app.fail(/^GET /u, new Error('Failed to fetch'), 1);

  await expect(queue.add(added)).rejects.toThrow('Failed to fetch');
  expect(queue.unfinishedWith(['web.yaml'])).toEqual(['lunch/app']);

  queue.letGo(added);
  await queue.dismiss(queue.applies.value[0]?.id ?? '');
  expect(queue.unfinishedWith(['web.yaml'])).toEqual([]);
});

test('an update of one variable replaces only a kept update of that variable in its places, and says what is in its way', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const variables = (names: readonly string[]) => ({ variables: names.map((name) => ({ name, value: 'new' })) });
  const updateOf = async (variable: string, places: readonly string[]): Promise<ApplyRequest> => ({
    ...(await requestFor(app)),
    profileName: variable,
    plan: await createPlan(app, parseRepo('lunch/app'), variables([variable])),
    variableUpdate: { variable, places: [...places] },
  });
  await closedTab([app], 0, [await requestFor(app)]);
  const later = { now: () => queuedAt + 61 * minute };
  const { queue } = queueFor(app, later);
  await queue.load();
  expect(queue.inTheWayOf('Lunch/App', { variable: 'TEAM', places: [''] })).toBe('held');

  await queue.discardHeld();
  await closedTab([app], 0, [await updateOf('TEAM', ['', 'publish'])]);
  await queue.load();
  expect(queue.isToWriteTo(['lunch/app'])).toBe(false);
  expect(queue.inTheWayOf('lunch/app', { variable: 'TEAM', places: [''] })).toBe('held');
  expect(queue.inTheWayOf('lunch/app', { variable: 'TEAM', places: ['', 'publish'] })).toBeUndefined();
  expect(queue.inTheWayOf('lunch/app', { variable: 'OTHER', places: [''] })).toBeUndefined();

  const other = queue.add(await updateOf('OTHER', ['']));
  expect(queue.isToWriteTo(['LUNCH/app'])).toBe(true);
  expect(queue.applies.value.map(({ profileName, status }) => [profileName, status])).toEqual([
    ['TEAM', 'held'],
    ['OTHER', 'waiting'],
  ]);
  await other;
  const again = queue.add(await updateOf('TEAM', ['', 'publish']));
  expect(queue.applies.value.map(({ profileName, status }) => [profileName, status])).toEqual([['TEAM', 'waiting']]);
  await again;
  expect(app.state.variables.map(({ name }) => name).toSorted()).toEqual(['OTHER', 'TEAM']);
});

test('an update of one variable leaves an apply that needs a new review, which is not in its way', async () => {
  const app = new FakeGitHub({}, 'lunch/app');
  const { queue } = queueFor(app);
  const request = await requestFor(app);
  const page = {};
  app.state.repository['has_wiki'] = false;
  queue.add(request, page).catch(() => undefined);
  queue.letGo(page);
  await vi.waitFor(() => {
    expect(statuses(queue)).toEqual(['lunch/app stale']);
  });

  const variableUpdate = { variable: 'TEAM', places: [''] };
  expect(queue.inTheWayOf('lunch/app', variableUpdate)).toBeUndefined();
  const plan = await createPlan(app, parseRepo('lunch/app'), { variables: [{ name: 'TEAM', value: 'new' }] });
  await queue.add({ ...request, plan, variableUpdate });

  expect(statuses(queue)).toEqual(['lunch/app stale']);
});
