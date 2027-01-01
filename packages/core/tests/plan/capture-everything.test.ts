import { expect, test } from 'vitest';

import { type GitHub, GitHubError, parseRepo } from '../../src/github/client.js';
import { captureEverything, captureProfile } from '../../src/plan/capture.js';
import { createPlan } from '../../src/plan/plan.js';
import { parseProfile, stringifyProfile } from '../../src/profiles/profile.js';
import { documentedRepository, documentedSettings } from '../support/documented-repository.js';
import { FakeGitHub, liveEnvironment, liveRuleset } from '../support/fake-github.js';

const repo = parseRepo('lunch/app');
const updated_at = '2026-12-01T00:00:00Z';
const refused = new GitHubError(403, 'Resource not accessible by integration');

function places(warnings: Awaited<ReturnType<typeof captureEverything>>['warnings']) {
  return warnings.map(({ section, key, field, cause }) => [section, key, field, cause]);
}

test('everything a repository has is loaded, and planning it back changes nothing', async () => {
  const github = new FakeGitHub({
    repository: { description: 'Lunch', homepage: null, visibility: 'private', has_wiki: true, topics: ['food'] },
    rulesets: [liveRuleset(1, 'Main')],
    variables: [{ name: 'REGION', value: 'us' }],
    secrets: [{ name: 'NPM_TOKEN', updated_at }],
    environments: [
      liveEnvironment('production', {
        variables: [{ name: 'URL', value: 'https://example.com' }],
        secrets: [{ name: 'KEY', updated_at }],
      }),
      liveEnvironment('empty'),
    ],
    settings: { '/pages': null },
  });

  const { profile } = await captureEverything(github, repo);

  expect(profile.repository).toMatchObject({
    description: 'Lunch',
    homepage: '',
    visibility: 'private',
    topics: ['food'],
  });
  expect(profile.variables).toEqual([{ name: 'REGION', value: 'us' }]);
  expect(profile.secrets).toEqual([{ name: 'NPM_TOKEN' }]);
  expect(profile.pages).toEqual({ absent: true });
  expect(profile.environments).toMatchObject([
    {
      name: 'production',
      variables: [{ name: 'URL', value: 'https://example.com' }],
      secrets: [{ name: 'KEY' }],
    },
    { name: 'empty' },
  ]);
  expect(
    (await createPlan(github, repo, (await parseProfile(stringifyProfile(profile), '.')).profile)).changes,
  ).toEqual([]);
});

test('a setting that is off for another one is loaded too, where a profile leaves it out', async () => {
  const github = new FakeGitHub();
  Object.assign(github.state.repository, { allow_merge_commit: false });

  expect((await captureEverything(github, repo)).profile.merge).toHaveProperty('merge_commit_title', 'MERGE_MESSAGE');
  expect((await captureProfile(github, repo)).profile.merge).not.toHaveProperty('merge_commit_title');
});

test('what could not be read is a warning, and never looks like something that is not there', async () => {
  const github = new FakeGitHub({
    environments: [liveEnvironment('production', { secrets: [{ name: 'KEY', updated_at }] })],
  })
    .fail('GET /repos/lunch/app/actions/variables', refused)
    .fail('GET /repos/lunch/app/actions/secrets', refused)
    .fail('GET /repos/lunch/app/environments/production/variables', refused)
    .fail('GET /repos/lunch/app/pages', new GitHubError(409, 'Not here'));

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile).not.toHaveProperty('variables');
  expect(profile).not.toHaveProperty('secrets');
  expect(profile).not.toHaveProperty('pages');
  expect(places(warnings)).toEqual(
    expect.arrayContaining([
      ['variables', undefined, undefined, 'refused'],
      ['secrets', undefined, undefined, 'refused'],
      ['environments', 'production', 'variables', 'refused'],
      ['pages', undefined, undefined, 'unavailable'],
    ]),
  );
});

test('one value that no profile takes leaves out only itself, and the name of a secret is never repeated', async () => {
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const github = new FakeGitHub({
    variables: [
      { name: 'FINE', value: 'x' },
      { name: '9LIVES', value: 'y' },
    ],
    secrets: [{ name: token, updated_at }],
    environments: [
      liveEnvironment('production', {
        variables: [
          { name: '9LIVES', value: 'y' },
          { name: 'FINE', value: 'x' },
        ],
        secrets: [{ name: token, updated_at }],
      }),
    ],
  });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.variables).toEqual([{ name: 'FINE', value: 'x' }]);
  expect(profile.secrets).toEqual([]);
  expect(profile.environments).toMatchObject([{ name: 'production', variables: [{ name: 'FINE', value: 'x' }] }]);
  expect(places(warnings)).toEqual(
    expect.arrayContaining([
      ['variables', '9LIVES', undefined, 'unloadable'],
      ['secrets', undefined, undefined, 'unloadable'],
      ['environments', 'production', 'variables', 'unloadable'],
      ['environments', 'production', 'secrets', 'unloadable'],
    ]),
  );
  expect(JSON.stringify(warnings)).not.toContain(token);
});

test('two rulesets of one name are both left out, since neither could be told from the other', async () => {
  const github = new FakeGitHub({
    rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Main', { enforcement: 'disabled' }), liveRuleset(3, 'Tags')],
  });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.rulesets?.map(({ name }) => name)).toEqual(['Tags']);
  expect(warnings).toContainEqual({
    section: 'rulesets',
    key: 'Main',
    cause: 'unloadable',
    message: 'Ruleset "Main" appears more than once',
  });
});

test('a personal repository keeps its security features but those only an organization has', async () => {
  const github = new FakeGitHub();
  Object.assign(github.state.repository, {
    owner: { type: 'User' },
    security_and_analysis: {
      secret_scanning: { status: 'enabled' },
      secret_scanning_non_provider_patterns: { status: 'disabled' },
    },
  });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.owner_type).toBe('user');
  expect(profile.security?.security_and_analysis).toEqual({ secret_scanning: { status: 'enabled' } });
  expect(warnings).toContainEqual(
    expect.objectContaining({
      section: 'security',
      key: 'security_and_analysis',
      field: 'secret_scanning_non_provider_patterns',
    }),
  );
});

test('a setting that GitHub leaves out of its answer is a warning of its own', async () => {
  const github = new FakeGitHub();
  Reflect.deleteProperty(github.state.repository, 'allow_auto_merge');
  Reflect.deleteProperty(github.state.repository, 'allow_squash_merge');
  Object.assign(github.state.repository, { security_and_analysis: { secret_scanning: { status: 'enabled' } } });

  const { warnings } = await captureEverything(github, repo);

  expect(places(warnings)).toEqual(
    expect.arrayContaining([
      ['repository', 'allow_auto_merge', undefined, 'unavailable'],
      ['merge', 'allow_squash_merge', undefined, 'unavailable'],
      ['security', 'security_and_analysis', 'secret_scanning_push_protection', 'unavailable'],
    ]),
  );
  expect(places(warnings)).not.toContainEqual(['security', 'security_and_analysis', 'secret_scanning', 'unavailable']);
});

test('a Pages site is loaded with its custom domain and who may see it, which a profile leaves out', async () => {
  const site = {
    build_type: 'legacy',
    source: { branch: 'main', path: '/' },
    cname: 'lunch.example.com',
    https_enforced: true,
    public: true,
  };
  const github = new FakeGitHub({ settings: { '/pages': site } });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.pages).toEqual(site);
  expect(places(warnings).filter(([section]) => section === 'pages')).toEqual([]);
  expect((await captureProfile(github, repo)).profile.pages).toEqual({
    build_type: 'legacy',
    source: site.source,
    https_enforced: true,
  });
});

test('what GitHub reports only while another setting is on is said to be that, and not left out without a word', async () => {
  const github = new FakeGitHub({
    settings: { '/actions/permissions': { enabled: false }, '/pages': { build_type: 'workflow', cname: null } },
  });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.actions).toMatchObject({ enabled: false });
  expect(places(warnings).filter(([section, , , cause]) => section === 'pages' || cause === 'not_applicable')).toEqual([
    ['actions', 'allowed_actions', undefined, 'not_applicable'],
    ['actions', 'sha_pinning_required', undefined, 'not_applicable'],
    ['actions', 'selected_actions', undefined, 'not_applicable'],
    ['pages', 'https_enforced', undefined, 'unavailable'],
    ['pages', 'public', undefined, 'unavailable'],
  ]);
});

test('all that GitHub documents for a personal repository is loaded, with what nobody has set as empty', async () => {
  const github = new FakeGitHub({
    ownerType: 'User',
    repository: documentedRepository(),
    settings: documentedSettings(),
    environments: [liveEnvironment('production')],
  });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.repository).toMatchObject({
    description: '',
    homepage: '',
    visibility: 'public',
    default_branch: 'main',
    is_template: false,
    pull_request_creation_policy: 'all',
  });
  expect(profile.pages).toEqual({
    build_type: 'legacy',
    source: { branch: 'main', path: '/' },
    cname: null,
    https_enforced: true,
  });
  expect(profile.security?.code_scanning_default_setup).toMatchObject({
    state: 'not-configured',
    runner_type: 'standard',
    runner_label: null,
  });
  expect(profile.security?.dependabot_runner_settings).toMatchObject({ runner_group: '', runner_labels: [] });
  expect(profile.environments).toEqual([
    {
      name: 'production',
      wait_timer: 0,
      prevent_self_review: false,
      can_admins_bypass: true,
      reviewers: [],
      deployment_branch_policy: null,
    },
  ]);
  expect(places(warnings).toSorted()).toEqual([
    ['actions', 'access_level', undefined, 'unavailable'],
    ['actions', 'fork_pr_workflows_private_repos', undefined, 'unavailable'],
    ['actions', 'selected_actions', undefined, 'not_applicable'],
    ['custom_properties', undefined, undefined, 'unavailable'],
    ['pages', 'public', undefined, 'unloadable'],
    ['repository', 'allow_forking', undefined, 'unloadable'],
    ['security', 'code_quality_setup', undefined, 'unavailable'],
    ['security', 'security_and_analysis', 'secret_scanning_non_provider_patterns', 'unloadable'],
    ['security', 'security_and_analysis', 'secret_scanning_validity_checks', 'unloadable'],
  ]);
  expect(
    (await createPlan(github, repo, (await parseProfile(stringifyProfile(profile), '.')).profile)).changes,
  ).toEqual([]);
});

test('a description or website that GitHub sends as null or as an empty string is loaded as empty', async () => {
  for (const empty of [null, '']) {
    const github = new FakeGitHub({ repository: documentedRepository({ description: empty, homepage: empty }) });

    const { profile, warnings } = await captureEverything(github, repo);

    expect(profile.repository).toMatchObject({ description: '', homepage: '' });
    expect(places(warnings).filter(([section]) => section === 'repository')).toEqual([
      ['repository', 'pull_request_creation_cap', undefined, 'unavailable'],
    ]);
  }
});

test('a Pages site with no build type is loaded without a warning, so that it can be given one', async () => {
  const pages = { build_type: null, source: { branch: 'main', path: '/' }, cname: null, https_enforced: true };
  const github = new FakeGitHub({ ownerType: 'User', settings: { '/pages': pages } });

  const { profile, warnings } = await captureEverything(github, repo);

  expect(profile.pages).toEqual({ source: pages.source, cname: null, https_enforced: true });
  expect(places(warnings).filter(([section, key]) => section === 'pages' && key !== 'public')).toEqual([]);
  expect((await createPlan(github, repo, { pages: { build_type: 'workflow' } })).changes).toMatchObject([
    { fields: [{ field: 'build_type', to: 'workflow' }], request: { body: { build_type: 'workflow' } } },
  ]);
});

test('a ruleset that GitHub sends without a target is one of branches, as GitHub documents the default', async () => {
  const { target: _target, ...ruleset } = liveRuleset(1, 'Main');
  const github = new FakeGitHub();
  const answering: GitHub = {
    request: async (method, path, body) =>
      path.startsWith('/repos/lunch/app/rulesets?')
        ? [{ id: 1, name: 'Main' }]
        : path === '/repos/lunch/app/rulesets/1'
          ? ruleset
          : github.request(method, path, body),
  };

  expect((await captureEverything(answering, repo)).profile.rulesets).toMatchObject([
    { name: 'Main', target: 'branch' },
  ]);
});
