import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from 'vitest';

import { parseRepo } from '../../src/github/client.js';
import { applyPlan, StalePlanError } from '../../src/plan/apply.js';
import { createPlan } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import { captureDefinition } from '../../src/profiles/definitions.js';
import { readProfileForEditing } from '../../src/profiles/editing.js';
import {
  editProfile,
  listProfiles,
  parseProfile,
  resolveProfile,
  resolveProfilesTogether,
} from '../../src/profiles/profile.js';
import { createStagedApply, planStagedApply } from '../../src/staging/staged.js';
import { FakeGitHub, liveRuleset } from '../support/fake-github.js';
import { holdRequests } from '../support/hold-requests.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory: folder, write } = await temporaryFolder();
const repo = parseRepo('lunch/app');
const policyText = (enforcement = 'active', name = 'Release'): string =>
  `kind: actions-policy\nactions_policies: [{ name: ${name}, enforcement: ${enforcement}, rules: [{ type: restrict_action_events, parameters: { allowed_events: [release, workflow_dispatch] } }] }]\n`;

test('several referenced policies compose with earlier profiles and whole inline overrides, retaining sources', async () => {
  const release = await write('release.yaml', policyText());
  const quality = await write('quality.yaml', policyText('active', 'Quality'));
  const base = await write(
    'base.yaml',
    'actions: { default_workflow_permissions: read }\nactions_policies: [{ name: Release, enforcement: disabled }]\n',
  );
  const file = await write('service.yaml', 'references: { actions_policies: [release.yaml, quality.yaml] }\n');
  const resolved = await resolveProfilesTogether([base, file]);
  expect(resolved.profile.actions_policies?.map((item) => item.name)).toEqual(['Release', 'Quality']);
  expect(resolved.sources.actions_policies).toEqual({ Release: release, Quality: quality });
  expect(resolved.sources.actions).toEqual({ default_workflow_permissions: base });
  await editProfile(file, [
    { list: 'actions_policies', name: 'Release', entry: { name: 'Release', enforcement: 'evaluate' } },
  ]);
  expect((await resolveProfile(file)).profile.actions_policies?.[0]).toEqual({
    name: 'Release',
    enforcement: 'evaluate',
  });
  expect((await resolveProfile(file)).references).toEqual({ actions_policies: ['release.yaml', 'quality.yaml'] });
  expect((await listProfiles(folder)).find((item) => item.file === file)).toMatchObject({
    references: [release, quality],
  });
});

test('direct, referenced, and inline-text definitions produce the same reviewed policy writes', async () => {
  const file = await write('standalone.yaml', policyText());
  const consumer = await write('consumer.yaml', 'references: { actions_policies: [standalone.yaml] }');
  const github = new FakeGitHub();
  const direct = await createPlan(github, repo, (await resolveProfile(file)).profile);
  expect((await createPlan(github, repo, (await resolveProfile(consumer)).profile)).changes).toEqual(direct.changes);
  expect(
    (
      await createPlan(
        github,
        repo,
        (await parseProfile('references: { actions_policies: [standalone.yaml] }', folder)).profile,
      )
    ).changes,
  ).toEqual(direct.changes);
  await applyPlan(github, parsePlan(JSON.parse(JSON.stringify(direct))));
  expect(github.writes).toEqual([
    {
      method: 'POST',
      path: '/repos/lunch/app/actions/policies',
      body: {
        name: 'Release',
        enforcement: 'active',
        rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['release', 'workflow_dispatch'] } }],
      },
    },
  ]);
  expect((await createPlan(github, repo, direct.desired)).changes).toEqual([]);
});

test('an explicitly repeated reference reapplies after an earlier inline override', async () => {
  await write('shared.yaml', policyText());
  const first = await write(
    'first.yaml',
    'references: { actions_policies: [shared.yaml] }\nactions_policies: [{ name: Release, enforcement: disabled }]',
  );
  const second = await write('second.yaml', 'references: { actions_policies: [shared.yaml] }');
  expect((await resolveProfilesTogether([first, second])).profile.actions_policies?.[0]).toMatchObject({
    enforcement: 'active',
  });
});

test('missing, wrong-kind, duplicate-target, and cross-section definitions block resolution', async () => {
  await expect(parseProfile('references: { actions_policies: [nonexistent.yaml] }', folder)).rejects.toThrow(
    'Cannot read reusable definition',
  );
  await write('ordinary.yaml', 'actions_policies: [{ name: Release }]');
  await expect(parseProfile('references: { actions_policies: [ordinary.yaml] }', folder)).rejects.toThrow(
    'not a reusable actions_policies definition',
  );
  await expect(parseProfile('kind: actions-policy\nactions: { enabled: true }', folder)).rejects.toThrow(
    'may only set that section',
  );
  await expect(
    parseProfile('kind: actions-policy\nactions_policies: [{ name: Release }, { name: Quality }]', folder),
  ).rejects.toThrow('exactly one target');
  await write('same-a.yaml', policyText());
  await write('same-b.yaml', policyText());
  await expect(parseProfile('references: { actions_policies: [same-a.yaml, same-b.yaml] }', folder)).rejects.toThrow(
    'supplied by both',
  );
  await expect(parseProfile('references: { action: missing.yaml }', folder)).rejects.toThrow('Unrecognized key');
});

test('saved and staged plans refuse changed or missing shared policies before writes', async () => {
  const policy = await write('changing.yaml', policyText());
  const file = await write('changing-profile.yaml', 'references: { actions_policies: [changing.yaml] }');
  const github = new FakeGitHub();
  const plan = parsePlan(
    JSON.parse(
      JSON.stringify({
        ...(await createPlan(github, repo, (await resolveProfile(file)).profile)),
        source: { profile: file },
      }),
    ),
  );
  const stagedFile = path.join(folder, 'apply.yaml');
  await createStagedApply(stagedFile, 'lunch/app', [policy]);
  const staged = (await planStagedApply(github, stagedFile)).plan;
  await writeFile(policy, policyText('disabled'));
  await expect(applyPlan(github, plan)).rejects.toBeInstanceOf(StalePlanError);
  await expect(applyPlan(github, staged)).rejects.toBeInstanceOf(StalePlanError);
  await rm(policy);
  await expect(applyPlan(github, plan)).rejects.toThrow('Cannot read reusable definition');
  expect(github.writes).toEqual([]);
});

test('a captured ruleset says why it leaves out what only organizations have', async () => {
  const github = new FakeGitHub({
    ownerType: 'User',
    rulesets: [liveRuleset(1, 'Main', { bypass_actors: [{ actor_id: 7, actor_type: 'Team', bypass_mode: 'always' }] })],
  });

  const captured = await captureDefinition(github, repo, 'ruleset', 'Main');

  expect(captured.profile.rulesets?.[0]).not.toHaveProperty('bypass_actors');
  expect(captured.warnings).toEqual([
    {
      section: 'rulesets',
      key: 'Main',
      cause: 'unloadable',
      message: 'Ruleset "Main" lets Team bypass it, which only organizations have, so it is left out',
    },
  ]);
});

test('a captured ruleset leaves out who can bypass it when GitHub does not report it, and says so', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] });
  github.state.viewer = { ...github.state.viewer, admin: false };

  const captured = await captureDefinition(github, repo, 'ruleset', 'Main');

  expect(captured.profile.rulesets?.[0]).not.toHaveProperty('bypass_actors');
  expect(captured.warnings).toEqual([
    expect.objectContaining({ section: 'rulesets', key: 'Main', field: 'bypass_actors', cause: 'refused' }),
  ]);
});

test('capture selects exactly one repository policy and reads only policy endpoints and owner metadata', async () => {
  const github = new FakeGitHub({
    policies: [
      {
        id: 1,
        name: 'Release',
        enforcement: 'active',
        target: 'actions',
        rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['release'] } }],
      },
      { id: 2, name: 'Release', enforcement: 'active', target: 'actions', source_type: 'Organization', rules: [] },
    ],
  });
  const { profile: definition } = await captureDefinition(github, repo, 'actions-policy', 'Release');
  expect(definition).toEqual({
    kind: 'actions-policy',
    owner_type: 'organization',
    actions_policies: [
      {
        name: 'Release',
        enforcement: 'active',
        rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['release'] } }],
      },
    ],
  });
  expect(github.calls.map((call) => call.path)).toEqual([
    '/repos/lunch/app',
    '/repos/lunch/app/actions/policies?has_parents=false&per_page=100&page=1',
    '/repos/lunch/app/actions/policies/1',
  ]);
  await expect(captureDefinition(github, repo, 'actions-policy', 'missing')).rejects.toThrow('found 0');
  expect(github.writes).toEqual([]);
});

test('policy drafts retain a named target while staying outside the applying profile', async () => {
  const file = await write('draft-policy.yaml', policyText());
  await editProfile(file, [
    { list: 'actions_policies', name: 'Release', entry: { name: 'Release', draft: true, enforcement: 'unfinished' } },
  ]);
  const resolved = await resolveProfile(file);
  expect(resolved.profile.actions_policies).toBeUndefined();
  expect(resolved.drafts.actions_policies).toEqual([{ name: 'Release', draft: true, enforcement: 'unfinished' }]);
  await editProfile(file, [
    { list: 'actions_policies', name: 'Release', draft: true, entry: { name: 'Release', enforcement: 'active' } },
  ]);
  expect((await resolveProfile(file)).profile.actions_policies).toEqual([{ name: 'Release', enforcement: 'active' }]);
});

test.each([
  '/shared/main.yaml',
  '//files/shared/main.yaml',
  String.raw`\\files\shared\main.yaml`,
  String.raw`shared\main.yaml`,
  'C:/shared/main.yaml',
  'C:main.yaml',
  '',
])(
  'a reference that is not a relative path with forward slashes is refused as the file is parsed: "%s"',
  async (named) => {
    const quoted = JSON.stringify(named);
    const message = `"${named}" is not a path from this file's folder`;
    await expect(parseProfile(`references: { rulesets: [${quoted}] }`, folder)).rejects.toThrow(message);
    await expect(
      parseProfile(`environments: [{ name: qa, references: { variables: [${quoted}] } }]`, folder),
    ).rejects.toThrow(message);

    const file = await write('named-otherwise.yaml', `references: { rulesets: [${quoted}, main.yaml] }`);
    expect(await readProfileForEditing(file)).toMatchObject({
      references: { rulesets: ['main.yaml'] },
      problems: [{ file, path: ['references', 'rulesets', 0], message: expect.stringContaining(message) as unknown }],
    });
  },
);

test('a reference to something other than a regular file is not read', async () => {
  await mkdir(path.join(folder, 'folder.yaml'), { recursive: true });
  for (const target of [path.join(folder, 'folder.yaml'), '/dev/null']) {
    const reference = path.relative(folder, target).split(path.sep).join('/');
    await expect(parseProfile(`references: { rulesets: [${reference}] }`, folder)).rejects.toThrow(
      `Cannot read reusable definition ${target}`,
    );
  }
});

test('discovery retains references when unrelated invalid configuration prevents resolution', async () => {
  const policy = await write('referenced-by-invalid.yaml', policyText());
  const consumer = await write(
    'invalid-consumer.yaml',
    'references: { actions_policies: [referenced-by-invalid.yaml] }\nrepository: { has_wiki: broken }',
  );
  const listing = (await listProfiles(folder)).find((item) => item.file === consumer);
  expect(listing?.problem).not.toBeNull();
  expect(listing?.references).toEqual([policy]);
});

test.each(['profile', 'staged'] as const)('a policy edit during %s revalidation refuses stale writes', async (kind) => {
  const file = await write(`race-${kind}.yaml`, policyText());
  const staged = path.join(folder, `race-${kind}-apply.yaml`);
  await createStagedApply(staged, 'lunch/app', [file]);
  const fake = new FakeGitHub();
  const planned = (await planStagedApply(fake, staged)).plan;
  const reviewed = kind === 'staged' ? planned : { ...planned, source: { profile: file } };
  const github = holdRequests(fake, (method) => method === 'GET');
  const applying = applyPlan(github, reviewed);
  await github.entered;
  await writeFile(file, policyText('disabled'));
  github.release();
  await expect(applying).rejects.toThrow('changed while');
  expect(fake.writes).toEqual([]);
});

test('a listed ruleset names its target, even with a problem, and not one it leaves out or that is no target', async () => {
  const targets = {
    'branch.yaml': 'kind: ruleset\nrulesets: [{ name: Main, target: branch }]\n',
    'draft.yaml':
      'kind: ruleset\nrulesets: [{ name: Releases, target: push, draft: true }, { name: Releases, target: tag }]\n',
    'draft-alone.yaml': 'kind: ruleset\nrulesets: [{ name: Releases, target: tag, draft: true }]\n',
    'left-out.yaml': 'kind: ruleset\nrulesets: [{ name: Main }]\n',
    'needs-repair.yaml': 'kind: ruleset\nrulesets: [{ name: Pushes, target: push, enforcement: sometimes }]\n',
    'no-list.yaml': 'kind: ruleset\nrulesets: Main\n',
    'no-target.yaml': 'kind: ruleset\nrulesets: [{ name: Main, target: branches }]\n',
    'profile.yaml': 'rulesets: [{ name: Main, target: branch }]\n',
    'removed.yaml': 'kind: ruleset\nrulesets: [{ name: Main, target: branch, absent: true }]\n',
  };
  await mkdir(path.join(folder, 'targets'));
  for (const [name, text] of Object.entries(targets)) {
    await write(`targets/${name}`, text);
  }
  const listings = await listProfiles(path.join(folder, 'targets'));
  expect(listings.map((listing) => [listing.name, listing.ruleset_target, listing.problem === null])).toEqual([
    ['branch', 'branch', true],
    ['draft-alone', 'tag', true],
    ['draft', 'tag', true],
    ['left-out', undefined, true],
    ['needs-repair', 'push', false],
    ['no-list', undefined, false],
    ['no-target', undefined, false],
    ['profile', undefined, true],
    ['removed', undefined, true],
  ]);
});

test('a listed variable names what it sets, even with a problem, and not one it only removes', async () => {
  const variables = {
    'draft.yaml': "kind: variable\nvariables: [{ name: TEAM, value: new, draft: true }, { name: TEAM, value: '42' }]\n",
    'needs-repair.yaml': 'kind: variable\nvariables: [{ name: GITHUB_TEAM, value: A1 }]\n',
    'no-value.yaml': 'kind: variable\nvariables: [{ name: TEAM, value: 42 }]\n',
    'profile.yaml': 'variables: [{ name: TEAM, value: A1 }]\n',
    'removed.yaml': 'kind: variable\nvariables: [{ name: TEAM, absent: true }]\n',
  };
  await mkdir(path.join(folder, 'variables'));
  for (const [name, text] of Object.entries(variables)) {
    await write(`variables/${name}`, text);
  }
  const listings = await listProfiles(path.join(folder, 'variables'));
  expect(listings.map((listing) => [listing.name, listing.variable, listing.problem === null])).toEqual([
    ['draft', { name: 'TEAM', value: '42' }, true],
    ['needs-repair', { name: 'GITHUB_TEAM', value: 'A1' }, false],
    ['no-value', undefined, false],
    ['profile', undefined, true],
    ['removed', undefined, true],
  ]);
});

test('a definition that no profile takes is refused in a sentence', async () => {
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main\u200B')] });

  await expect(captureDefinition(github, repo, 'ruleset', 'Main\u200B')).rejects.toThrow(
    /^Cannot capture ruleset Main\u200B: a profile cannot hold /u,
  );
});
