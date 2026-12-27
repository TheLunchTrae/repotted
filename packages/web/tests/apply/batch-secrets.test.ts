import { h } from 'preact';
import { expect, test, vi } from 'vitest';

import {
  answered,
  FakeFleet,
  FakeGitHub,
  installedAccount,
  liveEnvironment,
} from '../../../core/tests/support/fake-github.js';
import type { BatchApply } from '../../src/app/apply/batch-apply.js';
import type { BatchSecret } from '../../src/app/apply/batch-secrets.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { BatchPage } from '../../src/views/apply/batch.js';
import { WhatIsWrittenToSeveral } from '../../src/views/apply/confirm-apply.js';
import { LeaveQuestionDialog } from '../../src/views/layout/leave-question.js';
import { namesIn, writes } from '../support/applies.js';
import { draw, pageDrawn } from '../support/drawn-page.js';
import { browser } from '../support/fake-browser.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { memory } from '../support/preferences.js';
import { secretsWritten } from '../support/sealed-box.js';
import { environmentSecret, repositorySecret, reviewBatchOn, tabOn } from '../support/secret-review.js';

const updated_at = '2026-10-04T12:00:00Z';
/** Made for each repository, since a fake changes what it is given. */
function tokenIsSet() {
  return { secrets: [{ name: 'NPM_TOKEN', updated_at }] };
}
const names = ['lunch/app', 'lunch/api', 'lunch/web'];
const [app, api, web] = ['lunch/app', 'lunch/api', 'lunch/web'] as const;
const onlySecrets = 'secrets: [{ name: NPM_TOKEN }]\n';

function fleetOf(states: readonly ConstructorParameters<typeof FakeGitHub>[0][] = [{}, {}, tokenIsSet()]) {
  const fakes = states.map((state, index) => new FakeGitHub(state, names[index]));
  const github = new FakeFleet(fakes);
  const of = (name: string): FakeGitHub => fakes.find((fake) => fake.fullName === name) ?? new FakeGitHub();
  return { github, of, set: (name: string): string[] => secretsWritten(of(name).calls) };
}

function secretOf(batch: BatchApply, { name, environment }: { name: string; environment?: string }): BatchSecret {
  const found = batch.secrets.list.value.find((secret) => secret.name === name && secret.environment === environment);
  if (found === undefined) {
    throw new Error(`The batch doesn't ask for ${name}.`);
  }
  return found;
}

function selectedFor(batch: BatchApply, place: { name: string; environment?: string }): string[] {
  const secret = secretOf(batch, place);
  return secret.repositories.filter((item) => batch.secrets.isSelected(secret, item)).map((item) => item.repository);
}

function results(batch: BatchApply): string[] {
  const state = batch.state.value;
  return state.kind === 'applied'
    ? state.results.map(({ repository, said }) => `${repository}: ${said}`)
    : [`not applied: ${state.kind}`];
}

test('one value goes to the repositories that lack the secret, in the place it is for, and to no other', async () => {
  const { github, set, of } = fleetOf();
  const { batch, applied, queue } = tabOn(github);
  await reviewBatchOn(batch, names);

  expect(batch.secrets.list.value.map(({ name, environment }) => [name, environment])).toEqual([
    ['SIGNING_KEY', 'production'],
    ['NPM_TOKEN', undefined],
  ]);
  expect(selectedFor(batch, environmentSecret)).toEqual(names);
  expect(selectedFor(batch, repositorySecret)).toEqual([app, api]);

  batch.secrets.values.type(repositorySecret, 'token\n');
  batch.secrets.values.type(environmentSecret, 'key');
  batch.secrets.select(secretOf(batch, environmentSecret), [api], false);
  await batch.apply();

  expect(applied).toEqual([3]);
  expect(set(app)).toEqual(['environments/production/secrets/SIGNING_KEY = key', 'actions/secrets/NPM_TOKEN = token']);
  expect(set(api)).toEqual(['actions/secrets/NPM_TOKEN = token']);
  expect(set(web)).toEqual(['environments/production/secrets/SIGNING_KEY = key']);
  // The environment is made by the same apply, before its secret.
  expect(writes(of(web))).toEqual([
    'PATCH /repos/lunch/web',
    'PUT /repos/lunch/web/environments/production',
    'PUT /repos/lunch/web/environments/production/secrets/SIGNING_KEY',
  ]);
  expect(results(batch)[0]).toBe('lunch/app: 2 changes written. 2 secrets set.');
  expect(batch.secrets.values.isEmpty).toBe(true);
  expect(queue.holdsSecretValues.value).toBe(false);
  expect(await namesIn('/queue')).toEqual([]);
});

test('two environments with the same secret name are asked about apart', async () => {
  const text = `environments:
  - { name: production, secrets: [{ name: SIGNING_KEY }] }
  - { name: staging, secrets: [{ name: SIGNING_KEY }] }
`;
  const { github, set } = fleetOf([{}, {}]);
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, [app, api], text);

  batch.secrets.values.type(environmentSecret, 'for production');
  batch.secrets.values.type({ name: 'SIGNING_KEY', environment: 'staging' }, 'for staging');
  batch.secrets.select(secretOf(batch, { name: 'SIGNING_KEY', environment: 'staging' }), [app], false);
  await batch.apply();

  expect(set(app)).toEqual(['environments/production/secrets/SIGNING_KEY = for production']);
  expect(set(api)).toEqual([
    'environments/production/secrets/SIGNING_KEY = for production',
    'environments/staging/secrets/SIGNING_KEY = for staging',
  ]);
});

test('separate values start empty, each goes to its own repository, and the one for all comes back', async () => {
  const { github, set } = fleetOf();
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, names, onlySecrets);
  const { secrets } = batch;
  const secret = secretOf(batch, repositorySecret);
  secrets.values.type(repositorySecret, 'one for all');
  expect(batch.ready.value).toHaveLength(2);

  secrets.separateValues(secret, true);
  expect(secrets.toSet.value).toEqual([]);
  expect(batch.ready.value).toEqual([]);
  expect(secrets.holdsUnusedValues(secret)).toBe(true);
  secrets.values.type({ ...repositorySecret, repository: app }, 'app only');
  secrets.select(secret, [web], true);
  secrets.values.type({ ...repositorySecret, repository: web }, 'web only');

  secrets.separateValues(secret, false);
  expect(secrets.values.typedFor(repositorySecret)).toBe('one for all');
  expect(secrets.holdsUnusedValues(secret)).toBe(true);
  secrets.separateValues(secret, true);
  await batch.apply();

  expect([set(app), set(api), set(web)]).toEqual([
    ['actions/secrets/NPM_TOKEN = app only'],
    [],
    ['actions/secrets/NPM_TOKEN = web only'],
  ]);
});

test('a secret alone makes a repository part of the apply, and with none the batch can only be recorded', async () => {
  const { github, set } = fleetOf();
  const { batch, applied } = tabOn(github);
  await reviewBatchOn(batch, names, onlySecrets);
  expect(batch.members.value.map(({ status }) => status)).toEqual(['in-line', 'in-line', 'in-line']);
  expect(batch.canApply.value).toBe(false);

  batch.secrets.values.type(repositorySecret, 'token');
  batch.secrets.select(secretOf(batch, repositorySecret), [api], false);
  expect(batch.ready.value.map(({ repository }) => repository)).toEqual([app]);
  expect(batch.canApply.value).toBe(true);

  batch.secrets.values.type(repositorySecret, 'x'.repeat(48 * 1024 + 1));
  expect(batch.canApply.value).toBe(false);
  await batch.apply();
  expect(batch.state.value.kind).toBe('reviewed');

  batch.secrets.values.type(repositorySecret, 'token');
  await batch.apply();
  expect(results(batch)).toEqual([
    'lunch/app: 1 secret set.',
    'lunch/api: Already in line: nothing to write.',
    'lunch/web: Already in line: nothing to write.',
  ]);
  expect([set(app), set(api), set(web)]).toEqual([['actions/secrets/NPM_TOKEN = token'], [], []]);
  expect(applied).toEqual([1]);
});

test('one repository left out, not compared, or without the environment takes no value, and gets its own back', async () => {
  const { github, of, set } = fleetOf([{}, {}, {}]);
  of(web).fail('GET /repos/lunch/web', answered(502, 'Bad gateway'), 1);
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, names);
  const { secrets } = batch;
  expect(selectedFor(batch, repositorySecret)).toEqual([app, api]);

  secrets.separateValues(secretOf(batch, repositorySecret), true);
  secrets.values.type({ ...repositorySecret, repository: api }, 'api only');
  secrets.values.type(environmentSecret, 'key');
  await batch.leaveOutRepository(api, true);
  expect(selectedFor(batch, repositorySecret)).toEqual([app, web]);
  await batch.leaveOut(app, 'environments/production', true);
  expect(selectedFor(batch, environmentSecret)).toEqual([web]);

  await batch.leaveOutRepository(api, false);
  expect(secrets.toSetIn(api)).toHaveLength(2);
  await batch.leaveOutRepository(api, true);
  await batch.apply();
  expect([set(app), set(api), set(web)]).toEqual([[], [], ['environments/production/secrets/SIGNING_KEY = key']]);

  // The batch still holds the one left out, and what was typed for it alone.
  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 1 });
  await batch.reviewAgain();
  await batch.leaveOutRepository(api, false);
  expect(secrets.toSet.value).toMatchObject([{ repository: api, secret: { name: 'NPM_TOKEN' } }]);
  await batch.leaveOutRepository(api, true);
  await batch.remove(api);
  expect(batch.state.value.kind).toBe('idle');
  expect(secrets.values.isEmpty).toBe(true);
});

test('a repository whose secrets or changes GitHub would refuse can’t be selected, and the others go on', async () => {
  // An installation is of an account, so each has one of its own.
  const [noSecrets, both, noChanges] = ['lunch/app', 'dinner/app', 'brunch/app'] as const;
  const others = { actions: 'write', environments: 'write' };
  const permissions = {
    [noSecrets]: { ...others, administration: 'write', secrets: 'read' },
    [both]: { ...others, administration: 'write', secrets: 'write' },
    [noChanges]: { ...others, secrets: 'write' },
  };
  const account = {
    ...installedAccount({}),
    installations: Object.entries(permissions).flatMap(([name, given], index) =>
      (installedAccount(given, [name]).installations ?? []).map((one) => ({ ...one, id: index + 1 })),
    ),
  };
  const fakes = Object.keys(permissions).map((name) => new FakeGitHub({ account }, name));
  const { batch } = tabOn(new FakeFleet(fakes));
  await reviewBatchOn(batch, Object.keys(permissions), `repository: { has_wiki: false }\n${onlySecrets}`);

  const secret = secretOf(batch, repositorySecret);
  expect(
    Object.fromEntries(secret.repositories.map(({ repository, secret: { lockReason } }) => [repository, lockReason])),
  ).toEqual({
    [noSecrets]: 'Needs Secrets write',
    [both]: undefined,
    [noChanges]: 'Waits for access to its other changes',
  });
  batch.secrets.select(secret, Object.keys(permissions), true);
  expect(selectedFor(batch, repositorySecret)).toEqual([both]);
  batch.secrets.values.type(repositorySecret, 'token');
  await batch.apply();

  expect(fakes.map(({ calls }) => secretsWritten(calls))).toEqual([[], ['actions/secrets/NPM_TOKEN = token'], []]);
  expect(fakes.map((fake) => writes(fake).length)).toEqual([1, 2, 0]);
});

test('a secret one repository doesn’t get leaves the others alone, and comes back to be applied again there alone', async () => {
  const { github, set, of } = fleetOf([{}, {}, {}]);
  of(api).fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Validation Failed'), 1);
  const { batch, queue } = tabOn(github);
  await reviewBatchOn(batch, names);
  batch.secrets.values.type(repositorySecret, 'token');
  batch.secrets.values.type(environmentSecret, 'key');

  await batch.apply();

  expect(results(batch)[0]).toBe(
    "lunch/api: 2 changes written. 1 secret set. NPM_TOKEN wasn't set: Validation Failed.",
  );
  expect(set(app)).toHaveLength(2);
  expect(set(web)).toHaveLength(2);
  // The page says it and has the value, so the queue has neither.
  expect(queue.applies.value).toEqual([]);
  expect(queue.holdsSecretValues.value).toBe(false);
  expect(batch.secrets.values.typedFor(repositorySecret)).toBe('token');

  await batch.reviewAgain();
  expect(batch.secrets.toSet.value).toMatchObject([{ repository: api, secret: { name: 'NPM_TOKEN' } }]);
  await batch.apply();
  expect(set(api).slice(-1)).toEqual(['actions/secrets/NPM_TOKEN = token']);
  expect(batch.secrets.values.isEmpty).toBe(true);
});

test('a repository that changed since the review gives its value back, and a review again keeps what was selected', async () => {
  const { github, set, of } = fleetOf([{}, {}]);
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, [app, api], `repository: { has_wiki: false, has_projects: false }\n${onlySecrets}`);
  batch.secrets.values.type(repositorySecret, 'token');
  of(app).state.repository['has_wiki'] = false;
  await batch.apply();
  expect(results(batch)).toEqual([
    'lunch/app: Not written: the repository changed since the review.',
    'lunch/api: 1 change written. 1 secret set.',
  ]);

  // Someone sets it meanwhile, which the review then shows, and the person can still replace it.
  of(app).state.secrets.push({ name: 'NPM_TOKEN', updated_at });
  await batch.reviewAgain();
  const secret = secretOf(batch, repositorySecret);
  expect(batch.secrets.isAskedFor(secret)).toBe(true);
  expect(selectedFor(batch, repositorySecret)).toEqual([app]);
  await batch.apply();
  expect(set(app)).toEqual(['actions/secrets/NPM_TOKEN = token']);
});

test('a review again drops what is typed for a name the profiles no longer list', async () => {
  const { github } = fleetOf([{}, {}]);
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, [app, api]);
  batch.secrets.values.type(repositorySecret, 'token');
  batch.secrets.values.type(environmentSecret, 'key');

  await batch.everywhere('environments/production', true);

  expect(batch.secrets.list.value.map(({ name }) => name)).toEqual(['NPM_TOKEN']);
  expect(batch.secrets.values.typedFor(environmentSecret)).toBe('');
  expect(batch.secrets.values.typedFor(repositorySecret)).toBe('token');
});

test('a batch left while it applies leaves what fails to the queue, with its value, to be tried again', async () => {
  const held = new GitHubWithHeldRequests({}, web);
  const refusing = new FakeGitHub({}, app).fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Validation Failed'), 1);
  const failing = new FakeGitHub({}, api).fail('PATCH /repos/lunch/api', answered(422, 'Not now'), 1);
  const { batch, queue, applied } = tabOn(new FakeFleet([refusing, failing, held]));
  await reviewBatchOn(batch, names, `repository: { has_wiki: false }\n${onlySecrets}`);
  batch.secrets.values.type(repositorySecret, 'token');

  held.hold();
  const applying = batch.apply();
  await batch.close();
  expect(batch.state.value.kind).toBe('applying');
  await vi.waitFor(() => {
    expect(queue.progress.value?.current?.repository).toBe(web);
  });
  await held.release();
  await applying;

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(batch.secrets.values.isEmpty).toBe(true);
  expect(await namesIn('/apply')).toEqual([]);
  expect(applied).toEqual([1]);
  expect(queue.applies.value.map(({ repository, message }) => `${repository}: ${message ?? ''}`)).toEqual([
    "lunch/app: NPM_TOKEN wasn't set: Validation Failed.",
    'lunch/api: Failed to update repository settings: Not now. Nothing was written.',
  ]);

  for (const { id } of queue.applies.value) {
    await queue.tryAgain(id);
  }
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
  expect(secretsWritten(refusing.calls).slice(-1)).toEqual(['actions/secrets/NPM_TOKEN = token']);
  expect(secretsWritten(failing.calls)).toEqual(['actions/secrets/NPM_TOKEN = token']);
});

test('a batch left while it applies whole says so once and holds nothing, even with a repository left out of it', async () => {
  const { github } = fleetOf([{}, {}]);
  const { batch, applied } = tabOn(github);
  await reviewBatchOn(batch, [app, api], onlySecrets);
  batch.secrets.values.type(repositorySecret, 'token');
  await batch.leaveOutRepository(api, true);

  const applying = batch.apply();
  await batch.close();
  await applying;

  expect(applied).toEqual([1]);
  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(batch.secrets.values.isEmpty).toBe(true);
  expect(await namesIn('/apply')).toEqual([]);
});

test('discarding the batch or starting another drops what was typed', async () => {
  const { github } = fleetOf([{}, {}]);
  const { batch } = tabOn(github);
  for (const drop of [() => batch.close(), () => reviewBatchOn(batch, [app, api])]) {
    await reviewBatchOn(batch, [app, api]);
    batch.secrets.values.type(repositorySecret, 'token');
    batch.secrets.select(secretOf(batch, repositorySecret), [app], false);
    await drop();
    expect(batch.secrets.values.isEmpty).toBe(true);
  }
  expect(selectedFor(batch, repositorySecret)).toEqual([app, api]);
});

async function batchPage(
  github: FakeFleet,
  { repositories = names, text }: { readonly repositories?: readonly string[]; readonly text?: string } = {},
) {
  const { batch, queue } = tabOn(github);
  await reviewBatchOn(batch, repositories, text);
  const inBrowser = memory();
  const preferences = new SharedPreferences(github, inBrowser, () => undefined);
  const profiles = new Profiles(github, inBrowser, () => undefined);
  const { router } = browser('/batch');
  const page = draw(
    h('div', {}, [
      h(LeaveQuestionDialog, { router }),
      h(BatchPage, {
        batch,
        profiles,
        assignments: new RepositoryProfiles(preferences, profiles),
        router,
        earlierApplies: 0,
      }),
    ]),
  );
  await pageDrawn();
  const check = async (label: string, checked: boolean): Promise<void> => {
    const box = page.labeled(label);
    if (box === undefined) {
      throw new Error(`There is no ${label} to select.`);
    }
    box.fire('change', { currentTarget: { checked } });
    await pageDrawn();
  };
  const search = async (typed: string): Promise<void> => {
    page.body
      .all((node) => node.attributes.get('aria-label') === 'Search this review' && node.localName === 'input')[0]
      ?.fire('input', { currentTarget: { value: typed } });
    await pageDrawn();
  };
  /** By what each field is read out as. */
  const fieldNames = (): (string | undefined)[] =>
    page.fields().map((field, index) => field.attributes.get('aria-label') ?? page.fieldNames()[index]);
  return { ...page, fieldNames, batch, queue, router, check, search };
}

test('the review asks for each name once, with the repositories it goes to', async () => {
  const { github } = fleetOf([tokenIsSet(), tokenIsSet(), tokenIsSet()]);
  const { body, press, fieldNames, type, check, labeled, fields } = await batchPage(github);

  expect(body.text).toContain('Secrets 1 missing 1 set everywhere');
  expect(body.text).toContain('Missing in 3');
  expect(body.text).toContain('Set in all 3');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production']);
  expect(body.text).toContain('3 repositories with changes to write. Nothing is written until you apply.');

  await press('Change NPM_TOKEN');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production', 'NPM_TOKEN']);
  expect(document.activeElement).toBe(fields()[1]);
  expect(body.text).toContain('Select where to set it. Nothing is selected yet.');
  await type('NPM_TOKEN', 'token');
  expect(body.text).toContain('3 repositories with changes to write.');
  await check('NPM_TOKEN in lunch/api, set Oct 4', true);
  expect(body.text).not.toContain('Nothing is selected yet.');
  expect(body.text).toContain('3 repositories to write to, with 1 secret to set. Nothing is written until you apply.');

  await press('Separate values: NPM_TOKEN');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production', 'NPM_TOKEN in lunch/api']);
  expect(fields()[1]?.attributes.get('value')).toBe('');
  expect(document.activeElement).toBe(fields()[1]);
  expect(labeled('Show the value for NPM_TOKEN in lunch/api')).toBeDefined();
  expect(body.text).toContain("The one value you entered isn't used while each repository has its own.");
  await press('One value for all: NPM_TOKEN');
  expect(fields()[1]?.attributes.get('value')).toBe('token');

  await press('Keep it as it is: NPM_TOKEN');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production']);
  expect(body.text).toContain('3 repositories with changes to write.');
  expect(labeled('Change NPM_TOKEN')).toBeDefined();
});

test('no two fields or checkboxes are read out alike', async () => {
  const text = 'secrets: [{ name: NPM_TOKEN }]\nenvironments: [{ name: production, secrets: [{ name: NPM_TOKEN }] }]\n';
  const { body, press, fieldNames } = await batchPage(fleetOf([{}, {}, {}]).github, { text });
  await press('Separate values: NPM_TOKEN for production');

  const read = [
    ...fieldNames(),
    ...body
      .all((node) => node.localName === 'input' && node.attributes.get('type') === 'checkbox')
      .map((node) => node.attributes.get('aria-label')),
  ];
  expect(read).toContain('NPM_TOKEN for production in lunch/app');
  expect(read).toContain('NPM_TOKEN in lunch/app, missing');
  expect(new Set(read).size).toBe(read.length);
});

test('a batch whose profiles list no secrets has no section for them and asks GitHub for nothing more', async () => {
  const { github, of } = fleetOf([{}, {}]);
  const { body, batch } = await batchPage(github, {
    repositories: [app, api],
    text: 'repository: { has_wiki: false }\n',
  });
  await batch.apply();

  expect(body.text).not.toMatch(/secret/iu);
  expect([app, api].flatMap((name) => of(name).calls.filter(({ path }) => path.includes('secrets')))).toEqual([]);
});

test('a hundred repositories are read no more often for a value, and can be selected at once', async () => {
  const hundred = Array.from({ length: 100 }, (_, index) => `lunch/app-${index + 1}`);
  const fakes = hundred.map(
    (name) =>
      new FakeGitHub(
        { environments: [liveEnvironment('production', { secrets: [{ name: 'SIGNING_KEY', updated_at }] })] },
        name,
      ),
  );
  const { press, type, batch, body } = await batchPage(new FakeFleet(fakes), { repositories: hundred });
  const reads = (): number => fakes.reduce((sum, fake) => sum + fake.calls.length, 0);
  const readForReview = reads();

  await press('Change SIGNING_KEY for production');
  await type('SIGNING_KEY for production', 'key');
  expect(body.text).toContain('0 of 100 selected');
  await press('Select all repositories for SIGNING_KEY for production');
  expect(batch.secrets.toSet.value).toHaveLength(100);
  await press('Deselect all repositories for SIGNING_KEY for production');
  expect(batch.secrets.toSet.value).toEqual([]);
  expect(reads()).toBe(readForReview);
});

test('what is typed on draws only the secrets, not every repository of the batch', async () => {
  const { batch } = tabOn(fleetOf().github);
  await reviewBatchOn(batch, names);
  batch.secrets.values.type(repositorySecret, 't');
  const [toSet, ready] = [batch.secrets.toSet.value, batch.ready.value];

  batch.secrets.values.type(repositorySecret, 'token');

  expect(batch.secrets.toSet.value).toBe(toSet);
  expect(batch.ready.value).toBe(ready);
});

test('a search of the batch finds a secret by its name and its place, and never by its value', async () => {
  const { body, type, fieldNames, search } = await batchPage(fleetOf().github);
  await type('NPM_TOKEN', 'findable');

  await search('npm_token');
  expect(fieldNames()).toEqual(['NPM_TOKEN']);
  expect(body.text).toContain('Nothing matching “npm_token” is being changed. What matches: 1 secret.');
  await search('signing production');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production']);
  await search('findable');
  expect(fieldNames()).toEqual([]);
  expect(body.text).toContain('Nothing in this review matches “findable”.');
});

test('leaving a batch with a typed value asks first, before the apply and after a secret that failed', async () => {
  const { github, of } = fleetOf([{}, {}, {}]);
  of(app).fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Validation Failed'), 1);
  const { body, router, type, batch } = await batchPage(github);
  await type('NPM_TOKEN', 'token');
  router.go('/');
  expect(router.leaving.value?.question).toEqual({ kind: 'secret-values', repositories: names });
  await pageDrawn();
  expect(body.text).toContain("What you entered for 3 repositories isn't set on GitHub yet.");
  router.stay();

  await batch.apply();
  await pageDrawn();
  expect(body.text).toContain("NPM_TOKEN wasn't set: Validation Failed.");
  expect(body.text).toContain(
    "1 repository is still in the batch. What you entered for secrets that aren't set is still here. Review again to use it.",
  );
  router.go('/');
  expect(router.leaving.value?.question).toEqual({ kind: 'secret-values', repositories: [app] });
});

test('the question before an apply to several counts the secrets and names every value it replaces', async () => {
  const { github } = fleetOf([{}, tokenIsSet(), tokenIsSet()]);
  const { batch } = tabOn(github);
  await reviewBatchOn(batch, names);
  batch.secrets.values.type(repositorySecret, 'token');
  batch.secrets.values.type(environmentSecret, 'key');
  batch.secrets.select(secretOf(batch, repositorySecret), [api, web], true);
  const asked = (hasChanges: boolean): string =>
    draw(h(WhatIsWrittenToSeveral, { hasChanges, secrets: batch.secrets.toSet.value })).body.text;

  expect(asked(true)).toBe(
    'This writes the changes you reviewed and sets 6 secrets, one repository at a time. Repotted checks each on GitHub first, and writes nothing to one whose settings changed since the review. ' +
      'A secret that was set, changed or deleted since then is left as it is.' +
      'Secrets it sets:SIGNING_KEY for production in lunch/app, lunch/api, and lunch/webNPM_TOKEN in lunch/app, lunch/api, and lunch/web' +
      "It replaces 2 values. GitHub can't bring the old values back:NPM_TOKEN in lunch/api and lunch/web",
  );
  expect(asked(false)).toContain('This sets 6 secrets, one repository at a time.');
});
