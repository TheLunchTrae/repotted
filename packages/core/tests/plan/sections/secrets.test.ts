import { inspect } from 'node:util';

import { describe, expect, test } from 'vitest';

import { GitHubError, parseRepo } from '../../../src/github/client.js';
import { applyPlan } from '../../../src/plan/apply.js';
import { captureProfile } from '../../../src/plan/capture.js';
import { formatPlan } from '../../../src/plan/format.js';
import { createPlan } from '../../../src/plan/plan.js';
import { parsePlan } from '../../../src/plan/saved-plan.js';
import {
  readSecrets,
  readSecretsPublicKey,
  secretLockReason,
  SecretWriteError,
  writeSealedSecret,
} from '../../../src/plan/sections/secrets.js';
import { captureDefinition } from '../../../src/profiles/definitions.js';
import { FakeGitHub, keyForSecrets, liveEnvironment } from '../../support/fake-github.js';

const repo = parseRepo('lunch/app');
const refused = new GitHubError(403, 'Resource not accessible by integration');
const updated_at = '2026-11-02T08:30:00Z';

function secretReads(github: FakeGitHub): string[] {
  return github.calls.map((call) => call.path).filter((path) => path.includes('/secrets'));
}

describe('the secrets of a plan', () => {
  test('are each set or missing, by name in any case, and are never a change', async () => {
    const github = new FakeGitHub({
      secrets: [
        { name: 'DEPLOY_KEY', updated_at },
        { name: 'UNLISTED', updated_at },
      ],
      environments: [liveEnvironment('Production', { secrets: [{ name: 'SIGNING_KEY', updated_at }] })],
    });

    const plan = await createPlan(github, repo, {
      secrets: [{ name: 'deploy_key' }, { name: 'NPM_TOKEN' }],
      environments: [{ name: 'production', secrets: [{ name: 'SIGNING_KEY' }, { name: 'STORE_PASSWORD' }] }],
    });

    expect(plan.secrets).toEqual([
      { name: 'deploy_key', state: 'set', updated_at },
      { name: 'NPM_TOKEN', state: 'missing' },
      { name: 'SIGNING_KEY', environment: 'production', state: 'set', updated_at },
      { name: 'STORE_PASSWORD', environment: 'production', state: 'missing' },
    ]);
    expect(plan.changes).toEqual([]);
    expect(plan.warnings).toEqual([]);
    expect(formatPlan(plan)).toBe(
      [
        'lunch/app matches the profile.',
        '  ? missing secrets, which Repotted leaves for you to set:',
        '      gh secret set NPM_TOKEN --repo lunch/app',
        '      gh secret set STORE_PASSWORD --repo lunch/app --env production',
      ].join('\n'),
    );
  });

  test('get a command only where the name of the environment needs no quotes', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, {
      environments: ['eu/live-1', '-e', "it's", 'a b'].map((name) => ({ name, secrets: [{ name: 'KEY' }] })),
    });

    expect(formatPlan(plan).split('\n').slice(-4)).toEqual([
      '      gh secret set KEY --repo lunch/app --env eu/live-1',
      '      KEY in the environment "-e"',
      `      KEY in the environment "it's"`,
      '      KEY in the environment "a b"',
    ]);
  });

  test('are read from a saved plan only by names a profile could give', async () => {
    const plan = await createPlan(new FakeGitHub(), repo, { secrets: [{ name: 'KEY' }] });
    const saved = (name: string): unknown => ({ ...plan, secrets: [{ name, state: 'missing' }] });

    expect(parsePlan(saved('KEY')).secrets).toEqual([{ name: 'KEY', state: 'missing' }]);
    expect(() => parsePlan(saved('KEY 2'))).toThrow('A secret name is letters, digits and underscores');
  });

  test('of an environment the plan creates are all missing, without a request for them', async () => {
    const github = new FakeGitHub();

    const plan = await createPlan(github, repo, {
      environments: [{ name: "app store's", secrets: [{ name: 'SIGNING_KEY' }] }],
    });

    expect(plan.changes.map(({ action, target }) => [action, target])).toEqual([['create', "app store's"]]);
    expect(plan.secrets).toEqual([{ name: 'SIGNING_KEY', environment: "app store's", state: 'missing' }]);
    expect(secretReads(github)).toEqual([]);
    expect(formatPlan(plan)).toContain('\n      SIGNING_KEY in the environment "app store\'s"');
  });

  test('are read only from the places whose list names some', async () => {
    const github = new FakeGitHub({ environments: ['app store', 'preview'].map((name) => liveEnvironment(name)) });

    await createPlan(github, repo, {
      secrets: [],
      environments: [
        { name: 'app store', secrets: [{ name: 'SIGNING_KEY' }] },
        { name: 'preview', secrets: [] },
      ],
    });

    expect(secretReads(github)).toEqual(['/repos/lunch/app/environments/app%20store/secrets?per_page=100&page=1']);
  });

  test('are read past the 100 that GitHub gives at once', async () => {
    const github = new FakeGitHub({
      secrets: Array.from({ length: 101 }, (_, index) => ({ name: `KEY_${index + 1}`, updated_at })),
    });

    const plan = await createPlan(github, repo, { secrets: [{ name: 'KEY_101' }] });

    expect(plan.secrets).toEqual([{ name: 'KEY_101', state: 'set', updated_at }]);
    expect(secretReads(github)).toHaveLength(2);
  });

  test('GitHub refuses to list are left out with a warning, and the rest is planned', async () => {
    const github = new FakeGitHub({ environments: [liveEnvironment('production')] })
      .fail('GET /repos/lunch/app/actions/secrets', refused)
      .fail('GET /repos/lunch/app/environments/production/secrets', refused);

    const plan = await createPlan(
      github,
      repo,
      {
        repository: { has_wiki: false },
        secrets: [{ name: 'NPM_TOKEN' }],
        environments: [{ name: 'production', wait_timer: 5, secrets: [{ name: 'SIGNING_KEY' }] }],
      },
      [],
      { authoritative: ['environments'] },
    );

    expect(plan.changes.map((change) => change.target)).toEqual(['repository settings', 'production']);
    expect(plan.secrets).toEqual([]);
    expect(plan.warnings).toMatchObject([
      { section: 'secrets', cause: 'refused', remedy: { permission: 'Secrets read' } },
      { section: 'environments', key: 'production', field: 'secrets', remedy: { permission: 'Environments read' } },
    ]);
    expect(formatPlan(plan)).toContain('! Skipped secrets of environment "production": ');
  });

  test('that differ from the reviewed ones leave the plan as fresh as it was', async () => {
    const github = new FakeGitHub();
    const plan = await createPlan(github, repo, { repository: { has_wiki: false }, secrets: [{ name: 'NPM_TOKEN' }] });
    const saved = parsePlan(JSON.parse(JSON.stringify(plan)));
    github.state.secrets = [{ name: 'NPM_TOKEN', updated_at }];

    expect(saved.secrets).toEqual([{ name: 'NPM_TOKEN', state: 'missing' }]);
    expect(await applyPlan(github, saved)).toHaveLength(1);
    expect(github.writes.map((call) => call.path)).toEqual(['/repos/lunch/app']);
  });

  test('are none in a plan saved before profiles could name them', async () => {
    const { secrets: _secrets, ...older } = await createPlan(new FakeGitHub(), repo, { repository: {} });

    expect(parsePlan(older).secrets).toEqual([]);
  });

  test('stay out of a capture, which reads none', async () => {
    const github = new FakeGitHub({
      secrets: [{ name: 'NPM_TOKEN', updated_at }],
      environments: [liveEnvironment('production', { secrets: [{ name: 'SIGNING_KEY', updated_at }] })],
    });

    const { profile, warnings } = await captureProfile(github, repo);
    const definition = await captureDefinition(github, repo, 'environment', 'production');

    expect(profile.secrets).toBeUndefined();
    expect(JSON.stringify([profile, definition, warnings])).not.toContain('_KEY');
    expect(secretReads(github)).toEqual([]);
  });
});

test('a saved plan with a change to a secret is refused', async () => {
  const plan = await createPlan(new FakeGitHub(), repo, { secrets: [{ name: 'NPM_TOKEN' }] });
  const change = {
    section: 'secrets',
    action: 'delete',
    target: 'NPM_TOKEN',
    entry: { name: 'NPM_TOKEN' },
    fields: [],
    request: { method: 'DELETE', path: '/repos/lunch/app/actions/secrets/NPM_TOKEN' },
  };

  expect(() => parsePlan({ ...plan, changes: [change] })).toThrow('Invalid');
});

test('full ownership cannot name secrets', async () => {
  const github = new FakeGitHub({ secrets: [{ name: 'UNLISTED', updated_at }] });

  await expect(
    // @ts-expect-error -- a plan file or an agent can still ask for it
    createPlan(github, repo, { secrets: [] }, [], { authoritative: ['secrets'] }),
  ).rejects.toThrow('Invalid option');
  expect(github.calls).toEqual([]);
});

describe('a sealed value', () => {
  const sealed = { encrypted_value: 'c2VhbGVk', key_id: keyForSecrets.id };

  test('is written to the repository or an environment, new or in place of another', async () => {
    const github = new FakeGitHub({
      secrets: [{ name: 'NPM_TOKEN', updated_at }],
      environments: [liveEnvironment('app store')],
    });

    expect(await readSecretsPublicKey(github, repo, { name: 'NPM_TOKEN' })).toEqual({
      key_id: keyForSecrets.id,
      key: keyForSecrets.sealsValuesTo,
    });
    await readSecretsPublicKey(github, repo, { name: 'KEY', environment: 'app store' });
    await writeSealedSecret(github, repo, { name: 'NPM_TOKEN' }, sealed);
    await writeSealedSecret(github, repo, { name: 'KEY', environment: 'app store' }, sealed);

    expect(github.calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /repos/lunch/app/actions/secrets/public-key',
      'GET /repos/lunch/app/environments/app%20store/secrets/public-key',
      'PUT /repos/lunch/app/actions/secrets/NPM_TOKEN',
      'PUT /repos/lunch/app/environments/app%20store/secrets/KEY',
    ]);
    expect(github.writes.map((call) => call.body)).toEqual([sealed, sealed]);
    const live = await readSecrets(github, repo);
    expect(live.available ? live.secrets.map(({ name }) => name) : []).toEqual(['NPM_TOKEN']);
    expect(live.available ? live.secrets[0]?.updated_at : undefined).not.toBe(updated_at);
  });

  test.each([
    ['a missing permission', refused, 'Needs Secrets write'],
    ['any other reason', new GitHubError(422, 'Value is too large'), 'Value is too large'],
  ])(
    'GitHub refuses for %s says so by the secret and its place, without what was sent',
    async (_name, error, reason) => {
      const sent = Object.assign(error, { cause: { request: { body: sealed.encrypted_value } } });
      const github = new FakeGitHub().fail(/^PUT /u, sent);

      const failure = await writeSealedSecret(github, repo, { name: 'NPM_TOKEN' }, sealed).catch(
        (thrown: unknown) => thrown,
      );

      expect(failure).toBeInstanceOf(SecretWriteError);
      expect(failure).toMatchObject({
        reason,
        message: `Failed to set NPM_TOKEN: ${reason}`,
        cause: { status: error.status },
      });
      expect(inspect(failure, { depth: Infinity })).not.toContain(sealed.encrypted_value);
    },
  );

  test('is locked by the permission its own place needs', () => {
    const access = (permissions: Record<string, string>) =>
      ({ role: 'admin', app: { status: 'installed', permissions, settings_url: null } }) as const;
    const inEnvironment = { name: 'KEY', environment: 'production' };

    expect(secretLockReason(access({ secrets: 'read' }), repo, { name: 'KEY' })).toBe('Needs Secrets write');
    expect(secretLockReason(access({ secrets: 'write' }), repo, inEnvironment)).toBe('Needs Environments write');
    expect(secretLockReason(access({ environments: 'write' }), repo, inEnvironment)).toBeUndefined();
    expect(secretLockReason({ role: null, app: { status: 'unknown' } }, repo, { name: 'KEY' })).toBeUndefined();
  });
});
