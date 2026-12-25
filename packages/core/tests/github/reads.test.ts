import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as nextRound } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';

import { type GitHub, GitHubError, parseRepo, responseError } from '../../src/github/client.js';
import { withReadLimit } from '../../src/github/reads.js';
import { applyPlan } from '../../src/plan/apply.js';
import { captureProfile } from '../../src/plan/capture.js';
import { createPlan, OwnerMismatchError } from '../../src/plan/plan.js';
import type { Profile } from '../../src/profiles/schema.js';
import { applyBatch, createBatch, parseBatchPlan, planBatch } from '../../src/staging/batch.js';
import { FakeFleet, FakeGitHub } from '../support/fake-github.js';

const repo = parseRepo('lunch/app');
const base = '/repos/lunch/app';

function repositoryWithEverySection(fullName = 'lunch/app'): FakeGitHub {
  const customBranches = { protected_branches: false, custom_branch_policies: true };
  return new FakeGitHub(
    {
      actions: { enabled: true, allowed_actions: 'selected' },
      selected: { github_owned_allowed: true },
      rulesets: Array.from({ length: 8 }, (_, index) => ({
        id: index + 1,
        name: `Ruleset ${index}`,
        target: 'branch',
        enforcement: 'active',
        bypass_actors: [],
        rules: [{ type: 'deletion' }],
      })),
      policies: [1, 2].map((id) => ({
        id,
        name: `Policy ${id}`,
        target: 'actions',
        enforcement: 'active',
        rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['release'] } }],
      })),
      environments: ['production', 'staging', 'preview'].map((name, index) => ({
        name,
        wait_timer: 0,
        prevent_self_review: false,
        reviewers: [],
        deployment_branch_policy: customBranches,
        branch_policies: [{ id: index + 1, name: 'main', type: 'branch' }],
      })),
      labels: [{ id: 1, name: 'bug', color: 'ff0000', description: null, default: false }],
      autolinks: [{ id: 1, key_prefix: 'X-', url_template: 'https://x.test/<num>', is_alphanumeric: true }],
      settings: {
        '/properties/values': [{ property_name: 'team', value: 'web' }],
        '/pages': { build_type: 'workflow', cname: null, https_enforced: true },
        '/vulnerability-alerts': true,
      },
    },
    fullName,
  );
}

const everySection: Profile = {
  repository: { has_wiki: false },
  merge: { allow_merge_commit: false },
  security: { vulnerability_alerts: true, private_vulnerability_reporting: true },
  actions: { enabled: true, default_workflow_permissions: 'read', max_cache_size_gb: 5 },
  custom_properties: { team: 'core' },
  pages: { build_type: 'legacy', source: { branch: 'main', path: '/' } },
  autolinks: [{ key_prefix: 'Y-', url_template: 'https://y.test/<num>' }],
  actions_policies: [{ name: 'Policy 1', enforcement: 'disabled' }],
  rulesets: [{ name: 'Ruleset 1', target: 'branch', enforcement: 'disabled' }],
  environments: [{ name: 'production', wait_timer: 5 }],
  labels: [{ name: 'bug', color: '00ff00' }],
};
const ownsEverything = { authoritative: ['rulesets', 'environments', 'labels'] } as const;

interface RoundTrips extends GitHub {
  readonly count: number;
  readonly sent: number;
  readonly mostOpen: number;
}

/** Answers every open request together, a round trip at a time. */
function roundTrips(github: GitHub): RoundTrips {
  const open: (() => void)[] = [];
  const trips = {
    count: 0,
    sent: 0,
    mostOpen: 0,
    async request(...[method, requestPath, body]: Parameters<GitHub['request']>): Promise<unknown> {
      trips.sent += 1;
      await new Promise<void>((resolve) => {
        if (open.push(resolve) === 1) {
          setImmediate(() => {
            trips.count += 1;
            for (const answer of open.splice(0)) {
              answer();
            }
          });
        }
        trips.mostOpen = Math.max(trips.mostOpen, open.length);
      });
      return github.request(method, requestPath, body);
    },
  };
  return trips;
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) / 2 ** 24;
  };
}

/** Fails the paths in `failures` and answers in a random order. */
function unreliable(github: GitHub, failures: ReadonlyMap<string, Error>, random: () => number): GitHub {
  return {
    async request(method, requestPath, body) {
      for (let rounds = Math.floor(random() * 4); rounds > 0; rounds -= 1) {
        await nextRound();
      }
      const failure = failures.get(requestPath);
      if (failure !== undefined) {
        throw failure;
      }
      return github.request(method, requestPath, body);
    },
  };
}

function outcome(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
}

const connectionDropped = (): GitHubError => new GitHubError(500, 'fetch failed', { receivedResponse: false });
const rateLimit = (): GitHubError =>
  responseError(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });

describe('reading one repository', () => {
  test('waits for a few round trips, with at most 16 reads open', async () => {
    const github = repositoryWithEverySection();
    const capture = roundTrips(github);
    await captureProfile(capture, repo);
    expect(github.calls.length).toBeGreaterThan(35);
    expect(capture).toMatchObject({ count: 3, mostOpen: 16 });

    const plan = roundTrips(repositoryWithEverySection());
    await createPlan(plan, repo, everySection);
    expect(plan.count).toBeLessThanOrEqual(3);
    expect(plan.mostOpen).toBeLessThanOrEqual(16);
  });

  test('gives what reading in turn gives, whichever reads fail and in whatever order they answer', async () => {
    const recorded = repositoryWithEverySection();
    await captureProfile(recorded, repo);
    await createPlan(recorded, repo, everySection, [], ownsEverything);
    const paths = [...new Set(recorded.calls.map((call) => call.path))];
    const failures = [
      ...[401, 402, 403, 404, 405, 409, 422, 500].map((status) => responseError(status, { message: `Is ${status}` })),
      connectionDropped(),
    ];

    for (let seed = 1; seed <= 150; seed += 1) {
      const random = seededRandom(seed);
      const failing = new Map<string, Error>();
      for (let count = Math.floor(random() * 6); count > 0; count -= 1) {
        const failure = failures[Math.floor(random() * failures.length)];
        const requestPath = paths[Math.floor(random() * paths.length)];
        if (failure !== undefined && requestPath !== undefined) {
          failing.set(requestPath, failure);
        }
      }
      const github = unreliable(repositoryWithEverySection(), failing, random);
      for (const work of [
        (reads: GitHub): Promise<unknown> => captureProfile(reads, repo),
        (reads: GitHub): Promise<unknown> => createPlan(reads, repo, everySection, [], ownsEverything),
      ]) {
        expect(await outcome(work(github)), `seed ${seed}`).toEqual(await outcome(withReadLimit(github, 1, work)));
      }
    }
  });

  test("reads nothing more once the profile is for another owner's type", async () => {
    const github = repositoryWithEverySection();
    await expect(createPlan(github, repo, { ...everySection, owner_type: 'user' })).rejects.toBeInstanceOf(
      OwnerMismatchError,
    );
    expect(github.calls).toHaveLength(1);
  });

  test('answers the reads that wait with the rate limit, and sends none of them', async () => {
    const sent: string[] = [];
    const github: GitHub = {
      request(_method, requestPath) {
        sent.push(requestPath);
        return requestPath === '/limited' ? Promise.reject(rateLimit()) : new Promise(() => undefined);
      },
    };
    await withReadLimit(github, 2, async (limited) => {
      const [first, , ...waiting] = ['/limited', '/slow', '/third', '/fourth'].map((each) =>
        limited.request('GET', each),
      );
      for (const read of [first, ...waiting]) {
        await expect(read).rejects.toMatchObject({ rateLimited: true });
      }
    });
    expect(sent).toEqual(['/limited', '/slow']);
  });

  test('fails at a rate limit on any read, rather than leave out what it could not read', async () => {
    const recorded = repositoryWithEverySection();
    await captureProfile(recorded, repo);
    for (const { path: limitedPath } of recorded.calls) {
      const capturing = unreliable(repositoryWithEverySection(), new Map([[limitedPath, rateLimit()]]), () => 0);
      await expect(captureProfile(capturing, repo), limitedPath).rejects.toMatchObject({ rateLimited: true });
    }
  });

  test('sends nothing more after the connection drops and the capture fails', async () => {
    const dropped = roundTrips(repositoryWithEverySection().fail(`GET ${base}`, connectionDropped()));
    await expect(captureProfile(dropped, repo)).rejects.toThrow('fetch failed');
    const { sent } = dropped;
    await nextRound();
    await nextRound();
    await nextRound();
    expect(dropped.sent).toBe(sent);
  });
});

describe('reading before a write, or for many repositories', () => {
  test('an apply reads again in a few round trips, then writes one at a time, or not at all when a read fails', async () => {
    const github = repositoryWithEverySection();
    const plan = await createPlan(github, repo, everySection);
    const applying = roundTrips(github);
    await applyPlan(applying, plan);
    expect(applying.count).toBeLessThanOrEqual(3 + plan.changes.length);
    expect(github.calls.slice(-plan.changes.length)).toEqual(github.writes);

    for (const failure of [connectionDropped(), rateLimit()]) {
      const failing = repositoryWithEverySection().fail(`GET ${base}/pages`, failure);
      await expect(applyPlan(roundTrips(failing), plan)).rejects.toBe(failure);
      expect(failing.writes).toEqual([]);
    }
  });

  test('a batch applies with one request at a time', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'repotted-reads-'));
    try {
      const profile = path.join(folder, 'profile.yaml');
      await writeFile(profile, JSON.stringify(everySection));
      const batch = path.join(folder, 'batch');
      await createBatch(batch, { profiles: [profile], repositories: ['lunch/app', 'lunch/api'] });
      const fleet = new FakeFleet(['lunch/app', 'lunch/api'].map((name) => repositoryWithEverySection(name)));
      const applying = roundTrips(fleet);
      const results = await applyBatch(applying, parseBatchPlan(await planBatch(fleet, batch)));
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(applying.mostOpen).toBe(1);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test('a batch reads four repositories at a time, one read each, and one that fails sends no more', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'repotted-reads-'));
    try {
      const repositories = Array.from({ length: 6 }, (_, index) => `lunch/app-${index}`);
      const profile = path.join(folder, 'profile.yaml');
      await writeFile(profile, JSON.stringify(everySection));
      const batch = path.join(folder, 'batch');
      await createBatch(batch, { profiles: [profile], repositories });
      const fakes = repositories.map((name) => repositoryWithEverySection(name));
      const github = roundTrips(new FakeFleet(fakes));
      expect((await planBatch(github, batch)).plans).toHaveLength(6);
      expect(github.mostOpen).toBe(4);

      const missing = repositories.map((name) =>
        repositoryWithEverySection(name).fail(/./u, responseError(404, { message: 'Not Found' })),
      );
      expect((await planBatch(new FakeFleet(missing), batch)).failures).toHaveLength(6);
      expect(missing.map((fake) => fake.calls.length)).toEqual([1, 1, 1, 1, 1, 1]);

      const limited = repositories.map((name) => repositoryWithEverySection(name).fail(/./u, rateLimit()));
      expect((await planBatch(roundTrips(new FakeFleet(limited)), batch)).failures).toHaveLength(6);
      expect(limited.map((fake) => fake.calls.length)).toEqual([1, 1, 1, 1, 1, 1]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
