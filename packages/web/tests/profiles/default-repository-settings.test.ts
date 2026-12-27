import { signal } from '@preact/signals';
import { listProfiles } from '@repotted/core';
import { h, render } from 'preact';
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import { answered, FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { holdRequests } from '../../../core/tests/support/hold-requests.js';
import { Apply } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { defaultRepositorySettingsFile } from '../../src/app/profiles/built-in-profile.js';
import { DefaultRepositorySettings } from '../../src/app/profiles/default-repository-settings.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { readFile, rm } from '../../src/engine/files.js';
import { DefaultSettingsRow } from '../../src/views/settings/default-repository-settings.js';
import { stubDocument } from '../support/fake-document.js';
import { memory, store } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';
import { writeFiles } from '../support/profile-files.js';
import { secretsWritten } from '../support/sealed-box.js';

function personal(): FakeGitHub {
  return new FakeGitHub({ ownerType: 'User' });
}

test("checking a personal repository counts the default settings' changes and writes nothing", async () => {
  const github = personal();
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  await defaults.check('lunch/app');

  // Issues, projects and the wiki together, Actions, read-write workflow tokens, and neither ruleset.
  expect(defaults.state.value).toEqual({
    kind: 'checked',
    repository: 'lunch/app',
    changeCount: 5,
    missingSecretCount: 0,
    secretsSet: [],
    limits: [],
    rulesetsThatBlockSyncs: [],
  });
  expect(github.writes).toEqual([]);
});

test('an apply of the default settings writes them, and nothing is then left to review', async () => {
  const github = personal();
  github.state.repository['has_discussions'] = true;
  github.state.repository['has_pull_requests'] = true;
  github.state.settings['/pages'] = { build_type: 'legacy', source: { branch: 'main', path: '/' }, cname: null };
  const defaults = new DefaultRepositorySettings(github, () => undefined);
  await defaults.check('lunch/app');
  const apply = new Apply(github, () => undefined);

  await apply.startFromProfiles('lunch/app', [defaultRepositorySettingsFile]);
  await apply.review();
  await apply.apply();

  expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 6 });
  expect(github.state.repository).toMatchObject({
    has_issues: false,
    has_projects: false,
    has_wiki: false,
    has_discussions: false,
    has_pull_requests: true,
  });
  expect(github.state.actions.enabled).toBe(false);
  expect(github.state.settings['/pages']).toBeNull();
  expect(github.state.workflow).toMatchObject({ default_workflow_permissions: 'read' });
  expect(github.state.rulesets.map((ruleset) => [ruleset.name, ruleset.rules.map((rule) => rule.type)])).toEqual([
    ['Main: Block Deletion', ['deletion']],
    ['Main: Block Force Pushes', ['non_fast_forward']],
  ]);

  await defaults.check('lunch/app');

  expect(defaults.state.value).toMatchObject({ kind: 'checked', changeCount: 0 });
});

test("one-off edits to an apply of the default settings can't be saved to them", async () => {
  const github = personal();
  const defaults = new DefaultRepositorySettings(github, () => undefined);
  await defaults.check('lunch/app');
  const before = await readFile(defaultRepositorySettingsFile, 'utf8');
  const apply = new Apply(github, () => undefined);
  await apply.startFromProfiles('lunch/app', [defaultRepositorySettingsFile]);
  expect(apply.state.value).toMatchObject({ kind: 'editing', fromProfile: true, builtIn: true });

  await apply.editor.value?.set(field('repository.has_wiki'), false);
  await apply.saveToProfile();

  expect(await readFile(defaultRepositorySettingsFile, 'utf8')).toBe(before);
});

test("a personal repository the account can't administer is offered no default settings", async () => {
  const github = personal();
  github.state.viewer = { admin: false, maintain: false, push: true, triage: true, pull: true };
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  await defaults.check('lunch/app');

  expect(defaults.state.value).toEqual({ kind: 'none', repository: 'lunch/app' });
  expect(github.calls.map((call) => call.path)).toEqual(['/repos/lunch/app']);
});

test("an organization's repository is offered no default settings", async () => {
  const github = new FakeGitHub({ ownerType: 'Organization' });
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  await defaults.check('lunch/app');

  expect(defaults.state.value).toEqual({ kind: 'none', repository: 'lunch/app' });
  expect(github.calls.map((call) => call.path)).toEqual(['/repos/lunch/app']);
});

test("what the repository's plan can't have is said beside what is left to apply", async () => {
  const github = personal().fail(
    'GET /repos/lunch/app/rulesets',
    answered(403, 'Upgrade to GitHub Pro or make this repository public to enable this feature.'),
  );
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  await defaults.check('lunch/app');

  expect(defaults.state.value).toMatchObject({
    kind: 'checked',
    changeCount: 3,
    limits: ['this repository’s plan does not support rulesets'],
  });
});

test("what GitHub won't let the App read is said rather than counted as applied", async () => {
  const github = personal().fail('GET /repos/lunch/app/pages', answered(403, 'Resource not accessible by integration'));
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  await defaults.check('lunch/app');

  expect(defaults.state.value).toMatchObject({
    kind: 'checked',
    changeCount: 5,
    limits: [expect.stringContaining('that needs the Pages read permission')],
  });
});

test("a check that can't read the repository says why, and a refused sign-in signs out", async () => {
  let signedOut = false;
  const github = personal().fail('GET /repos/lunch/app', answered(401, 'Bad credentials'));
  const defaults = new DefaultRepositorySettings(github, () => {
    signedOut = true;
  });

  await defaults.check('lunch/app');

  expect(defaults.state.value).toMatchObject({ kind: 'failed', repository: 'lunch/app' });
  expect(signedOut).toBe(true);
});

test('a check that lands after the profiles left the repository changes nothing', async () => {
  const github = holdRequests(personal());
  const defaults = new DefaultRepositorySettings(github, () => undefined);

  const checking = defaults.check('lunch/app');
  expect(defaults.state.value).toEqual({ kind: 'checking', repository: 'lunch/app' });
  defaults.forget();
  github.release();
  await checking;

  expect(defaults.state.value).toEqual({ kind: 'idle' });
});

describe("with the user's own settings and profiles", () => {
  const folder = '/profiles/defaults-test';
  const place = 'repositories/lunch/app.yaml';

  async function using(texts: Readonly<Record<string, string>>, assigned: readonly string[] = []) {
    await writeFiles(texts, folder);
    const listings = signal(await listProfiles(folder));
    const assignments = new RepositoryProfiles(
      store(assigned.length === 0 ? {} : { [repositoryProfilesKey]: { 'lunch/app': { profiles: assigned } } }),
      { listings, listed: signal(true), folder: signal(folder) },
    );
    await assignments.check();
    const github = personal();
    const defaults = new DefaultRepositorySettings(github, () => undefined, assignments);
    const apply = new Apply(github, () => undefined, undefined, assignments);
    return { github, assignments, defaults, apply };
  }

  afterEach(() => rm(folder, { recursive: true, force: true }));

  test('own settings win over the defaults, in the check as in the apply, which records them', async () => {
    const { github, assignments, defaults, apply } = await using({
      [place]: `kind: repository
apply_to: lunch/app
repository: { has_wiki: true }
rulesets:
  - { name: 'Main: Block Deletion', absent: true }
`,
    });

    await defaults.check('lunch/app');
    expect(defaults.state.value).toMatchObject({ kind: 'checked', changeCount: 4 });

    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    expect(apply.state.value).toMatchObject({
      kind: 'reviewed',
      profileNames: ['Repotted defaults', 'Own settings'],
      assignment: { kind: 'own', recordsVersions: true },
    });
    await apply.apply();

    expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 4 });
    expect(github.state.repository).toMatchObject({ has_issues: false, has_wiki: true });
    expect(github.state.rulesets.map((ruleset) => ruleset.name)).toEqual(['Main: Block Force Pushes']);
    await defaults.check('lunch/app');
    expect(defaults.state.value).toMatchObject({ kind: 'checked', changeCount: 0 });
    await assignments.check();
    expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  });

  test("a missing secret of the repository's own settings is said beside the changes, until a review sets it", async () => {
    const { assignments, defaults, apply } = await using({
      [place]: 'kind: repository\napply_to: lunch/app\nsecrets: [{ name: NPM_TOKEN }]\n',
    });
    const body = stubDocument();
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
    const parent = body as unknown as Element;
    onTestFinished(() => {
      render(null, parent);
      vi.unstubAllGlobals();
    });
    const textOfTheRow = async (): Promise<string> => {
      await defaults.check('lunch/app');
      render(
        h(DefaultSettingsRow, {
          defaults,
          repository: 'lunch/app',
          profiles: new Profiles(new FakeGitHub(), memory(), () => undefined),
          assignments,
          onReview: () => undefined,
          onEdit: () => undefined,
        }),
        parent,
      );
      return body.text;
    };

    expect(await textOfTheRow()).toContain('5 changes to review, and 1 secret is missing.');
    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    await apply.apply();
    const applied = await textOfTheRow();
    expect(applied).toContain('Applied, but 1 secret is missing.');
    expect(applied).toContain('Apply default repository settings…');
    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    apply.secretValues.useFillerFor({ name: 'NPM_TOKEN' }, true);
    await apply.apply();
    const withFiller = await textOfTheRow();
    expect(withFiller).toContain('Applied, but 1 secret holds a filler value.');
    expect(withFiller).toContain('Apply default repository settings…');
    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    apply.secretValues.type({ name: 'NPM_TOKEN' }, 'made-up');
    await apply.apply();
    const set = await textOfTheRow();

    expect(set).toContain('Applied.');
    expect(set).not.toContain('Apply default repository settings…');
  });

  test('a batch asks for the secrets that own settings over the defaults list, and leaves the defaults applied', async () => {
    const { github, assignments, defaults, apply } = await using({
      'base.yaml': 'secrets: [{ name: NPM_TOKEN }]\n',
      [place]: 'kind: repository\napply_to: lunch/app\nsecrets: [{ name: DEPLOY_PASSPHRASE }]\n',
    });
    await defaults.check('lunch/app');
    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    await apply.apply();
    expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 5 });
    const changesOfDefaults = github.writes.length;
    const api = new FakeGitHub({}, 'lunch/api');
    const batch = new BatchApply(new FakeFleet([github, api]), () => undefined, assignments);

    await batch.start(['lunch/app', 'lunch/api'], { file: `${folder}/base.yaml`, name: 'base', folder });
    expect(
      batch.secrets.list.value.map(({ name, repositories }) => [name, repositories.map((item) => item.repository)]),
    ).toEqual([
      ['NPM_TOKEN', ['lunch/app', 'lunch/api']],
      ['DEPLOY_PASSPHRASE', ['lunch/app']],
    ]);
    batch.secrets.values.type({ name: 'DEPLOY_PASSPHRASE' }, 'made up');
    await batch.apply();

    expect(secretsWritten(github.calls)).toEqual(['actions/secrets/DEPLOY_PASSPHRASE = made up']);
    expect(github.writes).toHaveLength(changesOfDefaults + 1);
    expect(api.writes).toEqual([]);
    await defaults.check('lunch/app');
    expect(defaults.state.value).toMatchObject({ kind: 'checked', changeCount: 0, limits: [] });
  });

  test('a profile the repository uses wins over the defaults, which leave what it sets alone', async () => {
    const { github, assignments, defaults, apply } = await using(
      { 'base.yaml': 'repository: { has_issues: true, has_projects: true }\n' },
      ['base.yaml'],
    );

    await defaults.check('lunch/app');
    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);
    expect(apply.state.value).toMatchObject({ kind: 'reviewed', assignment: { kind: 'none' } });
    await apply.apply();

    expect(github.state.repository).toMatchObject({ has_issues: true, has_projects: true, has_wiki: false });
    await defaults.check('lunch/app');
    expect(defaults.state.value).toMatchObject({ kind: 'checked', changeCount: 0 });
    expect(assignments.status('lunch/app')).toEqual({ kind: 'not-applied' });
  });

  test("own settings that can't be read stop the check, rather than being passed over", async () => {
    const { defaults } = await using({ [place]: 'kind: repository\napply_to: [\n' });

    await defaults.check('lunch/app');

    const state = defaults.state.value;
    expect(state.kind === 'failed' ? state.message : state.kind).toContain(
      "The own settings of lunch/app can't be read",
    );
  });

  test("a profile that can't be read is named without where the browser keeps it", async () => {
    const { defaults } = await using({ 'bad.yaml': 'repository: [\n' }, ['bad.yaml']);

    await defaults.check('lunch/app');

    const state = defaults.state.value;
    const message = state.kind === 'failed' ? state.message : state.kind;
    expect(message).toContain('bad.yaml');
    expect(message).not.toMatch(/\/(?:profiles|apply|built-in)\//u);
  });

  test("the review says that the defaults can't leave out what a missing profile would override", async () => {
    const { defaults, apply } = await using({ 'base.yaml': '' }, ['base.yaml', 'gone.yaml']);
    await defaults.check('lunch/app');

    await apply.startReview('lunch/app', [defaultRepositorySettingsFile]);

    const state = apply.state.value;
    expect(state.kind === 'reviewed' ? state.warnings.map(({ text }) => text) : [state.kind]).toContain(
      "gone isn't in your profiles, so this apply can't leave out what it would override.",
    );
  });

  test.each([
    [
      'names every branch',
      '',
      'rules: [{ type: pull_request }], conditions: { ref_name: { include: [refs/heads/**/*], exclude: [] } }',
      ['Mine'],
    ],
    [
      'names other branches',
      '',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: [refs/heads/release/*, 'refs/heads/t?'], exclude: [] } }",
      [],
    ],
    [
      'leaves it out with a pattern',
      '',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/tr*'] } }",
      [],
    ],
    [
      'requires pull requests there',
      '',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }",
      ['Mine'],
    ],
    [
      'names the branch itself',
      '',
      'rules: [{ type: required_status_checks }], conditions: { ref_name: { include: [refs/heads/trunk], exclude: [] } }',
      ['Mine'],
    ],
    [
      'is off',
      'enforcement: disabled, ',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: ['~ALL'], exclude: [] } }",
      [],
    ],
    [
      'lets an admin past',
      'bypass_actors: [{ actor_id: 5, actor_type: RepositoryRole, bypass_mode: always }], ',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: ['~ALL'], exclude: [] } }",
      [],
    ],
    [
      'leaves the branch out',
      '',
      "rules: [{ type: pull_request }], conditions: { ref_name: { include: ['~ALL'], exclude: ['~DEFAULT_BRANCH'] } }",
      [],
    ],
    [
      'blocks nothing a sync does',
      '',
      "rules: [{ type: deletion }], conditions: { ref_name: { include: ['~ALL'], exclude: [] } }",
      [],
    ],
  ])('says whether a ruleset that %s would stop a sync', async (_what, extra, rest, blocking) => {
    const { github, defaults } = await using({
      [place]: `kind: repository\napply_to: lunch/app\nrulesets: [{ name: Mine, target: branch, ${extra}${rest} }]\n`,
    });
    github.state.repository['default_branch'] = 'trunk';

    await defaults.check('lunch/app');

    expect(defaults.state.value).toMatchObject({ kind: 'checked', rulesetsThatBlockSyncs: blocking });
  });

  test('two stars with no slash after them stay within one part of a branch name', async () => {
    const { github, defaults } = await using({
      [place]:
        'kind: repository\napply_to: lunch/app\nrulesets: [{ name: Mine, target: branch, rules: [{ type: pull_request }], conditions: { ref_name: { include: [refs/heads/**], exclude: [] } } }]\n',
    });
    github.state.repository['default_branch'] = 'release/next';

    await defaults.check('lunch/app');

    expect(defaults.state.value).toMatchObject({ kind: 'checked', rulesetsThatBlockSyncs: [] });
  });
});
