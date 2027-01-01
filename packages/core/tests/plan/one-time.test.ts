import { describe, expect, test } from 'vitest';

import { GitHubError, parseRepo } from '../../src/github/client.js';
import { applyPlan, StalePlanError } from '../../src/plan/apply.js';
import { formatPlan } from '../../src/plan/format.js';
import { type OneTimeChanges, oneTimeChanges } from '../../src/plan/one-time.js';
import { createPlan, type Plan } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import type { Profile } from '../../src/profiles/schema.js';
import { FakeGitHub, liveEnvironment, liveRuleset } from '../support/fake-github.js';

const repo = parseRepo('lunch/app');
const updated_at = '2026-12-01T00:00:00Z';

function plan(github: FakeGitHub, desired: Profile, oneTime: OneTimeChanges): Promise<Plan> {
  return createPlan(github, repo, desired, [], {}, oneTime);
}

function saved(made: Plan): Plan {
  return parsePlan(JSON.parse(JSON.stringify(made)));
}

describe('a rename', () => {
  test('changes the name of the ruleset there is, with what else the entry sets, and needs nothing once it is done', async () => {
    const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Tags')] });
    const desired: Profile = { rulesets: [{ name: 'Primary', enforcement: 'evaluate' }] };
    const oneTime: OneTimeChanges = { renames: [{ section: 'rulesets', from: 'Main', to: 'Primary' }] };

    const made = await plan(github, desired, oneTime);

    expect(made.changes).toMatchObject([
      {
        action: 'update',
        target: 'Primary',
        fields: [
          { field: 'name', from: 'Main', to: 'Primary' },
          { field: 'enforcement', from: 'active', to: 'evaluate' },
        ],
        request: { method: 'PUT', path: '/repos/lunch/app/rulesets/1' },
      },
    ]);
    await applyPlan(github, saved(made));
    expect(github.state.rulesets.map(({ id, name, rules }) => [id, name, rules])).toEqual(
      expect.arrayContaining([
        [1, 'Primary', [{ type: 'deletion' }]],
        [2, 'Tags', [{ type: 'deletion' }]],
      ]),
    );
    expect((await plan(github, desired, oneTime)).changes).toEqual([]);
  });

  test('of an Actions policy keeps its workflows and rules', async () => {
    const policy = {
      id: 5,
      name: 'Release',
      target: 'actions',
      enforcement: 'active',
      conditions: { workflow_path: { include: ['release.yml'], exclude: [] } },
      rules: [],
    };
    const github = new FakeGitHub({ policies: [policy] });

    const made = await plan(
      github,
      { actions_policies: [{ name: 'Publish' }] },
      { renames: [{ section: 'actions_policies', from: 'Release', to: 'Publish' }] },
    );

    expect(made.changes.map(({ fields }) => fields)).toEqual([[{ field: 'name', from: 'Release', to: 'Publish' }]]);
    await applyPlan(github, saved(made));
    expect(github.state.policies).toMatchObject([{ id: 5, name: 'Publish', conditions: policy.conditions }]);
  });

  test('of a variable sends only what changes, in the repository and in an environment', async () => {
    const github = new FakeGitHub({
      variables: [{ name: 'REGION', value: 'us' }],
      environments: [liveEnvironment('Production', { variables: [{ name: 'URL', value: 'old' }] })],
    });
    const desired: Profile = {
      variables: [{ name: 'AREA', value: 'us' }],
      environments: [{ name: 'production', variables: [{ name: 'ADDRESS', value: 'new' }] }],
    };
    const oneTime: OneTimeChanges = {
      renames: [
        { section: 'variables', from: 'REGION', to: 'AREA' },
        { section: 'variables', environment: 'production', from: 'URL', to: 'ADDRESS' },
      ],
    };

    const made = await plan(github, desired, oneTime);

    expect(made.changes.map(({ target, request }) => [target, request])).toEqual([
      [
        'Production: variable ADDRESS',
        {
          method: 'PATCH',
          path: '/repos/lunch/app/environments/Production/variables/URL',
          body: { name: 'ADDRESS', value: 'new' },
        },
      ],
      ['AREA', { method: 'PATCH', path: '/repos/lunch/app/actions/variables/REGION', body: { name: 'AREA' } }],
    ]);
    await applyPlan(github, saved(made));
    expect(github.state.variables).toEqual([{ name: 'AREA', value: 'us' }]);
    expect(github.state.environments[0]?.variables).toEqual([{ name: 'ADDRESS', value: 'new' }]);
    expect((await plan(github, desired, oneTime)).changes).toEqual([]);
  });

  test('is refused when the repository has both names, neither, or two of the old one', async () => {
    const desired: Profile = { rulesets: [{ name: 'Primary' }] };
    const oneTime: OneTimeChanges = { renames: [{ section: 'rulesets', from: 'Main', to: 'Primary' }] };

    await expect(
      plan(new FakeGitHub({ rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Primary')] }), desired, oneTime),
    ).rejects.toThrow('Cannot rename ruleset "Main" to "Primary", since the repository has both');
    await expect(plan(new FakeGitHub(), desired, oneTime)).rejects.toThrow('the repository no longer has it');
    await expect(
      plan(new FakeGitHub({ rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Main')] }), desired, oneTime),
    ).rejects.toThrow('the repository has more than one');
  });

  test.each<[string, Profile, OneTimeChanges]>([
    [
      'the old name is set again',
      { rulesets: [{ name: 'Primary' }, { name: 'Main' }] },
      { renames: [{ section: 'rulesets', from: 'Main', to: 'Primary' }] },
    ],
    [
      'two swap their names',
      { rulesets: [{ name: 'Primary' }, { name: 'Main' }] },
      {
        renames: [
          { section: 'rulesets', from: 'Main', to: 'Primary' },
          { section: 'rulesets', from: 'Primary', to: 'Main' },
        ],
      },
    ],
    [
      'the apply sets no entry of the new name',
      { rulesets: [{ name: 'Primary', absent: true }] },
      { renames: [{ section: 'rulesets', from: 'Main', to: 'Primary' }] },
    ],
    [
      'an environment is to rename a ruleset',
      { rulesets: [{ name: 'Primary' }] },
      { renames: [{ section: 'rulesets', environment: 'production', from: 'Main', to: 'Primary' }] },
    ],
  ])('is refused before anything is read when %s', async (_why, desired, oneTime) => {
    const github = new FakeGitHub();

    await expect(plan(github, desired, oneTime)).rejects.toThrow(/Cannot rename|has no ruleset to rename/u);
    expect(github.calls).toEqual([]);
  });
});

describe('deleting secrets', () => {
  const oneTime: OneTimeChanges = {
    deleted_secrets: [{ name: 'npm_token' }, { name: 'GONE' }, { name: 'KEY', environment: 'production' }],
  };
  const withSecrets = (): FakeGitHub =>
    new FakeGitHub({
      secrets: [
        { name: 'NPM_TOKEN', updated_at },
        { name: 'OTHER', updated_at },
      ],
      environments: [
        liveEnvironment('Production', {
          secrets: [
            { name: 'KEY', updated_at },
            { name: 'CERT', updated_at },
          ],
        }),
      ],
    });

  test('takes only those named, and one that is gone already needs nothing', async () => {
    const github = withSecrets();

    const made = await plan(github, {}, oneTime);

    expect(made.changes).toEqual([
      {
        section: 'secrets',
        action: 'delete',
        target: 'NPM_TOKEN',
        entry: { name: 'NPM_TOKEN' },
        fields: [],
        request: { method: 'DELETE', path: '/repos/lunch/app/actions/secrets/NPM_TOKEN' },
      },
      {
        section: 'environments',
        action: 'delete',
        target: 'Production: secret KEY',
        entry: { name: 'Production', secret: { name: 'KEY' } },
        fields: [],
        request: { method: 'DELETE', path: '/repos/lunch/app/environments/Production/secrets/KEY' },
      },
    ]);
    expect(formatPlan(made)).toContain('- delete secret "NPM_TOKEN"');
    await applyPlan(github, saved(made));
    expect(github.state.secrets.map(({ name }) => name)).toEqual(['OTHER']);
    expect(github.state.environments[0]?.secrets?.map(({ name }) => name)).toEqual(['CERT']);
    expect((await plan(github, {}, oneTime)).changes).toEqual([]);
  });

  test('deletes one that is named twice once, and never repeats a name that looks like a token', async () => {
    const github = withSecrets();
    const token = `ghp_${'a1B2'.repeat(9)}`;

    const made = await plan(github, {}, { deleted_secrets: [{ name: 'OTHER' }, { name: 'other' }] });

    expect(made.changes).toHaveLength(1);
    const parsed = oneTimeChanges.safeParse({ deleted_secrets: [{ name: token }] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.message).not.toContain(token);
  });

  test('is skipped with why where GitHub refuses to list them', async () => {
    const refused = new GitHubError(403, 'Resource not accessible by integration');
    const github = withSecrets()
      .fail('GET /repos/lunch/app/actions/secrets', refused)
      .fail('GET /repos/lunch/app/environments/Production/secrets', refused);

    const made = await plan(github, { environments: [{ name: 'Production', secrets: [{ name: 'CERT' }] }] }, oneTime);

    expect(made.changes).toEqual([]);
    expect(made.warnings.map(({ section, key, field, cause }) => [section, key, field, cause])).toEqual([
      ['secrets', undefined, undefined, 'refused'],
      ['environments', 'Production', 'secrets', 'refused'],
    ]);
  });

  test('warns once about an environment whose secrets have no address or are refused, whatever the case of its name', async () => {
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('..', { secrets: [{ name: 'KEY', updated_at }] }),
        liveEnvironment('Production', { secrets: [{ name: 'KEY', updated_at }] }),
      ],
    }).fail(
      'GET /repos/lunch/app/environments/Production/secrets',
      new GitHubError(403, 'Resource not accessible by integration'),
    );

    const made = await plan(
      github,
      { environments: [{ name: 'production', secrets: [{ name: 'NEW' }] }] },
      {
        deleted_secrets: [
          { name: 'KEY', environment: '..' },
          { name: 'KEY', environment: 'Production' },
        ],
      },
    );

    expect(made.changes).toEqual([]);
    expect(made.warnings.map(({ key, field, cause }) => [key, field, cause])).toEqual([
      ['production', 'secrets', 'refused'],
      ['..', 'secrets', 'not_applicable'],
    ]);
  });
});

describe('deleting an environment', () => {
  const desired: Profile = { environments: [{ name: 'staging', absent: true }] };
  const withStaging = (): FakeGitHub =>
    new FakeGitHub({
      environments: [
        liveEnvironment('staging', {
          variables: [{ name: 'URL', value: 'x' }],
          secrets: [{ name: 'KEY', updated_at }],
        }),
      ],
    });

  test('names the variables and secrets that go with it, and one added since the review stops it', async () => {
    const github = withStaging();

    const made = saved(await createPlan(github, repo, desired));

    expect(made.changes).toMatchObject([
      { action: 'delete', target: 'staging', also_deletes: { variables: ['URL'], secrets: ['KEY'] } },
    ]);
    expect(formatPlan(made)).toContain('      with its variables: URL\n      with its secrets: KEY');
    github.state.environments[0]?.secrets?.push({ name: 'NEW', updated_at });
    await expect(applyPlan(github, made)).rejects.toThrow(StalePlanError);
    expect(github.writes).toEqual([]);
  });

  test('leaves out a list that GitHub refuses, and deletes no secret of it first', async () => {
    const github = withStaging().fail(
      'GET /repos/lunch/app/environments/staging/secrets',
      new GitHubError(403, 'Resource not accessible by integration'),
    );

    const made = await plan(github, desired, { deleted_secrets: [{ name: 'KEY', environment: 'staging' }] });

    expect(made.changes.map((change) => change.also_deletes)).toEqual([{ variables: ['URL'] }]);
    expect(made.warnings.map(({ key, message }) => [key, message])).toEqual([
      ['staging', expect.stringContaining("also deletes its secrets, which this plan can't name: GitHub refused")],
    ]);
  });

  test('that full ownership deletes names what goes with it too', async () => {
    const github = withStaging();

    const made = await createPlan(github, repo, { environments: [] }, [], { authoritative: ['environments'] });

    expect(made.changes).toMatchObject([
      { action: 'delete', target: 'staging', also_deletes: { variables: ['URL'], secrets: ['KEY'] } },
    ]);
  });

  test('counts a secret whose name looks like a token without repeating the name', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const github = new FakeGitHub({
      environments: [
        liveEnvironment('staging', {
          secrets: [
            { name: token.toUpperCase(), updated_at },
            { name: token, updated_at },
          ],
        }),
      ],
    });

    const made = await createPlan(github, repo, desired);

    expect(made.changes[0]?.also_deletes?.secrets).toHaveLength(2);
    expect(JSON.stringify(made)).not.toContain(token);
  });
});
