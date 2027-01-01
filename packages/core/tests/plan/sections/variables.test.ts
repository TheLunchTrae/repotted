import { describe, expect, test } from 'vitest';

import { GitHubError, parseRepo } from '../../../src/github/client.js';
import { applyPlan } from '../../../src/plan/apply.js';
import { captureProfile } from '../../../src/plan/capture.js';
import { formatPlan } from '../../../src/plan/format.js';
import { createPlan } from '../../../src/plan/plan.js';
import { parsePlan } from '../../../src/plan/saved-plan.js';
import { captureDefinition } from '../../../src/profiles/definitions.js';
import { FakeGitHub, liveEnvironment } from '../../support/fake-github.js';

const repo = parseRepo('lunch/app');
const refused = new GitHubError(403, 'Resource not accessible by integration');

function numbered(count: number): { name: string; value: string }[] {
  return Array.from({ length: count }, (_, index) => ({ name: `V_${index + 1}`, value: String(index + 1) }));
}

describe('repository variables', () => {
  test('are created, changed and deleted by name in any case, and unlisted ones stay', async () => {
    const github = new FakeGitHub({
      variables: [
        { name: 'TEAM', value: 'old' },
        { name: 'SAME', value: '1' },
        { name: 'GONE', value: 'x' },
        { name: 'UNLISTED', value: 'y' },
      ],
    });

    const plan = await createPlan(github, repo, {
      variables: [
        { name: 'gone', absent: true },
        { name: 'NEVER_THERE', absent: true },
        { name: 'team', value: 'new' },
        { name: 'same', value: '1' },
        { name: 'Added', value: '' },
      ],
    });

    expect(plan.changes.map(({ target, action, fields, request }) => [target, action, fields, request])).toEqual([
      [
        'Added',
        'create',
        [{ field: 'value', to: '' }],
        { method: 'POST', path: '/repos/lunch/app/actions/variables', body: { name: 'Added', value: '' } },
      ],
      [
        'team',
        'update',
        [{ field: 'value', from: 'old', to: 'new' }],
        { method: 'PATCH', path: '/repos/lunch/app/actions/variables/TEAM', body: { value: 'new' } },
      ],
      [
        'gone',
        'delete',
        [{ field: 'value', from: 'x' }],
        { method: 'DELETE', path: '/repos/lunch/app/actions/variables/GONE' },
      ],
    ]);
    expect(formatPlan(plan)).toContain('~ update variable "team"\n      value: "old" -> "new"');
    await applyPlan(github, parsePlan(JSON.parse(JSON.stringify(plan))));
    expect(github.state.variables).toEqual([
      { name: 'TEAM', value: 'new' },
      { name: 'SAME', value: '1' },
      { name: 'UNLISTED', value: 'y' },
      { name: 'ADDED', value: '' },
    ]);
    expect((await createPlan(github, repo, plan.desired)).changes).toEqual([]);
  });

  test('are read past the 30 that GitHub gives at once', async () => {
    const github = new FakeGitHub({ variables: numbered(65) });

    const plan = await createPlan(github, repo, { variables: [{ name: 'V_65', value: 'changed' }] });

    expect(plan.changes.map((change) => change.action)).toEqual(['update']);
    expect(github.calls.map((call) => call.path)).toEqual(
      [1, 2, 3].map((page) => `/repos/lunch/app/actions/variables?per_page=30&page=${page}`),
    );
  });

  test('GitHub refuses to list are a warning, and the rest is planned', async () => {
    const github = new FakeGitHub().fail('GET /repos/lunch/app/actions/variables', refused);

    const plan = await createPlan(github, repo, {
      repository: { has_wiki: false },
      variables: [{ name: 'TEAM', value: 'new' }],
    });

    expect(plan.changes.map((change) => change.section)).toEqual(['repository']);
    expect(plan.warnings).toMatchObject([
      { section: 'variables', cause: 'refused', remedy: { kind: 'permission', permission: 'Variables read' } },
    ]);
  });

  test('that no profile lists are deleted only under full ownership, except excluded ones', async () => {
    const github = new FakeGitHub({
      variables: numbered(3),
      environments: [liveEnvironment('production', { variables: numbered(1) })],
    });

    const plan = await createPlan(
      github,
      repo,
      { variables: [{ name: 'v_1', value: '1' }], environments: [{ name: 'production' }] },
      [],
      { authoritative: ['variables', 'environments'], exclude: ['variables/v_3'] },
    );

    expect(plan.changes.map(({ section, action, target }) => [section, action, target])).toEqual([
      ['variables', 'delete', 'V_2'],
    ]);
  });
});

describe('environment variables', () => {
  test('are written once their environment is there, and unlisted ones stay', async () => {
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('Production', {
          variables: [
            { name: 'KEY', value: 'old' },
            { name: 'GONE', value: 'x' },
            { name: 'UNLISTED', value: 'y' },
          ],
        }),
      ],
    });

    const plan = await createPlan(github, repo, {
      environments: [
        {
          name: 'production',
          variables: [
            { name: 'key', value: 'new' },
            { name: 'gone', absent: true },
          ],
        },
        { name: 'app store', wait_timer: 5, variables: [{ name: 'KEY', value: 'first' }] },
      ],
    });

    expect(plan.changes.map(({ target, action, entry, request }) => [target, action, entry, request.path])).toEqual([
      ['app store', 'create', { name: 'app store' }, '/repos/lunch/app/environments/app%20store'],
      [
        'Production: variable key',
        'update',
        { name: 'production', variable: { name: 'key' } },
        '/repos/lunch/app/environments/Production/variables/KEY',
      ],
      [
        'Production: variable gone',
        'delete',
        { name: 'production', variable: { name: 'gone' } },
        '/repos/lunch/app/environments/Production/variables/GONE',
      ],
      [
        'app store: variable KEY',
        'create',
        { name: 'app store', variable: { name: 'KEY' } },
        '/repos/lunch/app/environments/app%20store/variables',
      ],
    ]);
    await applyPlan(github, parsePlan(JSON.parse(JSON.stringify(plan))));
    expect(github.state.environments.map(({ name, variables }) => [name, variables])).toEqual([
      [
        'Production',
        [
          { name: 'KEY', value: 'new' },
          { name: 'UNLISTED', value: 'y' },
        ],
      ],
      ['app store', [{ name: 'KEY', value: 'first' }]],
    ]);
    expect((await createPlan(github, repo, plan.desired)).changes).toEqual([]);
  });

  test('are read only where the profile names some and the environment exists', async () => {
    const github = new FakeGitHub({ environments: ['one', 'two', 'three'].map((name) => liveEnvironment(name)) });

    await createPlan(github, repo, {
      environments: [
        { name: 'one', variables: [{ name: 'KEY', value: '1' }] },
        { name: 'two' },
        { name: 'new', variables: [{ name: 'KEY', value: '1' }] },
      ],
    });

    expect(
      github.calls.map((call) => call.path.split('?')[0]).filter((path) => path?.endsWith('/variables') === true),
    ).toEqual(['/repos/lunch/app/environments/one/variables']);
  });

  test.each([[undefined], [['environments'] as const]])(
    'GitHub refuses to list are a warning, and the environment is still planned, owned: %s',
    async (authoritative) => {
      const github = new FakeGitHub({ environments: [liveEnvironment('production')] }).fail(
        'GET /repos/lunch/app/environments/production/variables',
        refused,
      );

      const plan = await createPlan(
        github,
        repo,
        { environments: [{ name: 'production', wait_timer: 5, variables: [{ name: 'KEY', value: '1' }] }] },
        [],
        authoritative === undefined ? {} : { authoritative },
      );

      expect(plan.changes.map((change) => change.target)).toEqual(['production']);
      expect(formatPlan(plan)).toContain('! Skipped variables of environment "production": ');
      expect(plan.warnings).toMatchObject([
        { section: 'environments', key: 'production', field: 'variables', remedy: { permission: 'Environments read' } },
      ]);
    },
  );

  test('deleted from an owned section say nothing of the environment being deleted', async () => {
    const github = new FakeGitHub({ environments: [liveEnvironment('production', { variables: numbered(1) })] });

    const plan = await createPlan(
      github,
      repo,
      { environments: [{ name: 'production', variables: [{ name: 'V_1', absent: true }] }] },
      [{ section: 'environments', target: 'production' }],
      { authoritative: ['environments'] },
    );

    expect(plan.changes.map((change) => change.target)).toEqual(['production: variable V_1']);
    expect(plan.warnings).toEqual([]);
  });
});

test('a plan warns of each value that looks like a secret, once and without the value', async () => {
  const token = ['ghp', 'a1'.repeat(18)].join('_');

  const plan = await createPlan(new FakeGitHub(), repo, {
    environments: [{ name: 'production', variables: [{ name: 'KEY', value: token }] }],
    variables: [
      { name: 'TOKEN', value: token },
      { name: 'TEAM', value: 'A1B2C3D4E5' },
    ],
  });

  expect(plan.changes).toHaveLength(4);
  expect(plan.warnings).toEqual([
    {
      section: 'environments',
      key: 'production',
      message:
        'Variable "KEY" of environment "production" looks like a GitHub token. A variable isn\'t hidden in logs; use a secret instead.',
    },
    {
      section: 'variables',
      key: 'TOKEN',
      message: 'Variable "TOKEN" looks like a GitHub token. A variable isn\'t hidden in logs; use a secret instead.',
    },
  ]);
});

describe('capture', () => {
  test('of one variable gives a definition of it for any owner, by its name in any case', async () => {
    const github = new FakeGitHub({ variables: [{ name: 'TEAM', value: 'A1' }] });

    expect(await captureDefinition(github, repo, 'variable', 'team')).toEqual({
      profile: { kind: 'variable', variables: [{ name: 'TEAM', value: 'A1' }] },
      warnings: [],
    });
    await expect(captureDefinition(github, repo, 'variable', 'OTHER')).rejects.toThrow(
      'Cannot capture variable OTHER: the repository has no variable of that name',
    );
    github.fail('GET /repos/lunch/app/actions/variables/TEAM', refused);
    await expect(captureDefinition(github, repo, 'variable', 'TEAM')).rejects.toThrow('Variables read permission');
  });

  test('of a whole repository leaves its variables out without reading them', async () => {
    const github = new FakeGitHub({
      variables: numbered(1),
      environments: [liveEnvironment('production', { variables: numbered(1) })],
    });

    const { profile } = await captureProfile(github, repo);

    expect(profile.variables).toBeUndefined();
    expect(profile.environments?.[0]).not.toHaveProperty('variables');
    expect(github.calls.some((call) => call.path.includes('/variables'))).toBe(false);
  });
});
