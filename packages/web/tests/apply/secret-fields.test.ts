import { h } from 'preact';
import { expect, test, vi } from 'vitest';

import { answered, FakeGitHub, installedAccount, liveEnvironment } from '../../../core/tests/support/fake-github.js';
import type { ApplyQueue } from '../../src/app/apply/apply-queue.js';
import type { Apply } from '../../src/app/apply/apply.js';
import type { SecretToWrite } from '../../src/app/apply/secret-groups.js';
import { fillerValue } from '../../src/app/apply/secret-values.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import { FillerSecrets } from '../../src/app/repositories/filler-secrets.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { ApplyPage } from '../../src/views/apply/apply.js';
import { WhatIsWritten, WhatIsWrittenToSeveral } from '../../src/views/apply/confirm-apply.js';
import { QueueStatus } from '../../src/views/apply/queue-status.js';
import { LeaveQuestionDialog } from '../../src/views/layout/leave-question.js';
import { draw, pageDrawn } from '../support/drawn-page.js';
import { browser } from '../support/fake-browser.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { memory, store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';
import { secretsWritten } from '../support/sealed-box.js';
import { environmentSecret, repositorySecret, reviewOn, tabOn, textWithSecrets } from '../support/secret-review.js';
import { signedInApp } from '../support/signed-in-app.js';

const updated_at = '2026-10-04T12:00:00Z';

async function reviewPage(
  github: FakeGitHub,
  options: {
    readonly masks?: boolean;
    readonly text?: string;
    readonly preferences?: Readonly<Record<string, unknown>>;
  } = {},
) {
  const inBrowser = memory();
  const preferences = new SharedPreferences(github, inBrowser, () => undefined);
  const fillers = new FillerSecrets(store(options.preferences));
  const { apply, queue } = tabOn(github, { assignments: { ...noAssignments, fillers } });
  await reviewOn(apply, options.text);
  const profiles = new Profiles(github, inBrowser, () => undefined);
  const { router } = browser('/apply');
  const page = draw(
    h('div', {}, [
      h(LeaveQuestionDialog, { router }),
      h(ApplyPage, {
        apply,
        repositories: new Repositories(github, { login: 'lunch', name: null }, preferences, inBrowser, () => undefined),
        profiles,
        assignments: new RepositoryProfiles(preferences, profiles),
        router,
        earlierApplies: 0,
      }),
    ]),
    options,
  );
  await pageDrawn();
  const status = (): string =>
    page.body.all((node) => node.attributes.get('role') === 'status' && node.text.startsWith('Step 2'))[0]?.text ?? '';
  const applyIsOff = (): boolean => {
    const [button] = page.body.all((node) => node.localName === 'button' && node.text.startsWith('Apply'));
    return button?.attributes.get('disabled') === 'true';
  };
  return { ...page, apply, queue, router, fillers, status, applyIsOff };
}

test('the review asks for what is missing, and for what is set only on Change', async () => {
  const github = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { body, labeled, press, fields, fieldNames, type, status, apply } = await reviewPage(github);

  expect(body.text).toContain('Secrets for production');
  expect(body.text).toContain('This apply creates the environment, so none of its secrets has a value yet.');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production']);
  expect(status()).toBe('Step 2 of 2: 2 changes. Nothing is written until you apply.');

  // Every secret in it is set, so it starts collapsed.
  const repositorySecrets = body.all(
    (node) => node.attributes.has('aria-expanded') && node.text.startsWith('Repository secrets'),
  )[0];
  expect(repositorySecrets?.attributes.get('aria-expanded')).toBe('false');
  repositorySecrets?.fire('click');
  await pageDrawn();
  expect(body.text).toContain('Set Oct 4, 2026');

  await press('Change NPM_TOKEN');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production', 'NPM_TOKEN']);
  expect(document.activeElement).toBe(fields()[1]);
  await type('NPM_TOKEN', 'token');
  await type('SIGNING_KEY for production', 'key');
  expect(status()).toBe('Step 2 of 2: 2 changes and 2 secrets to set. Nothing is written until you apply.');

  await press('Keep it as it is: NPM_TOKEN');
  expect(fieldNames()).toEqual(['SIGNING_KEY for production']);
  expect(labeled('Change NPM_TOKEN')).toBeDefined();
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['SIGNING_KEY']);
  expect(github.writes).toEqual([]);
});

test('a field is masked until Show, and asks that what is typed is not kept, corrected or sent off to be checked', async () => {
  const { body, fields, press, labeled } = await reviewPage(new FakeGitHub());
  const [field] = fields();

  expect(field?.classes).toContain('field-masked');
  expect(Object.fromEntries(field?.attributes ?? [])).toMatchObject({
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    writingsuggestions: 'false',
    'data-gramm': 'false',
    'data-1p-ignore': 'true',
    'data-lpignore': 'true',
  });
  expect(field?.attributes.has('name')).toBe(false);

  await press('Show the value for SIGNING_KEY for production');
  expect(field?.classes).not.toContain('field-masked');
  // The name says what pressing it does, so a pressed state beside it would say the opposite.
  expect(labeled('Hide the value for SIGNING_KEY for production')?.attributes.has('aria-pressed')).toBe(false);
  expect(body.text).not.toContain("This browser can't hide");
});

test('a browser that can’t mask the field says so and offers no Show', async () => {
  const { body, fields, labeled } = await reviewPage(new FakeGitHub(), { masks: false });

  expect(fields()).toHaveLength(2);
  expect(fields()[0]?.classes).not.toContain('field-masked');
  expect(labeled('Show the value for SIGNING_KEY for production')).toBeUndefined();
  expect(body.text).toContain("This browser can't hide what you enter here.");
});

test('the same secret of the repository and of an environment have names of their own', async () => {
  const text = 'secrets: [{ name: NPM_TOKEN }]\nenvironments: [{ name: production, secrets: [{ name: NPM_TOKEN }] }]\n';
  const { fieldNames, type, apply } = await reviewPage(new FakeGitHub(), { text });

  expect(fieldNames()).toEqual(['NPM_TOKEN for production', 'NPM_TOKEN']);
  await type('NPM_TOKEN', 'token');
  expect(apply.secretsToSet.value).toMatchObject([{ name: 'NPM_TOKEN', state: 'missing' }]);
  expect(apply.secretsToSet.value[0]?.environment).toBeUndefined();
});

test('a value alone turns Apply on, and one GitHub is too small for turns it off and says why', async () => {
  const github = new FakeGitHub({
    repository: { has_wiki: false },
    environments: [liveEnvironment('production', { secrets: [{ name: 'SIGNING_KEY', updated_at }] })],
  });
  const { body, type, status, applyIsOff, fields } = await reviewPage(github);
  expect(status()).toBe(
    'Step 2 of 2: nothing to apply. The repository already has what this apply sets, but 1 secret is missing.',
  );
  expect(applyIsOff()).toBe(true);

  await type('NPM_TOKEN', 'token');
  expect(status()).toBe('Step 2 of 2: 1 secret to set. Nothing is written until you apply.');
  expect(applyIsOff()).toBe(false);

  await type('NPM_TOKEN', 'x'.repeat(48 * 1024 + 1));
  expect(applyIsOff()).toBe(true);
  expect(fields()[0]?.attributes.get('aria-invalid')).toBe('true');
  expect(body.text).toContain('GitHub takes up to 48 KB, and this is 48.1 KB. Shorten it to apply.');
});

test('fields the installation can’t write are off with the reason, and the changes still apply', async () => {
  const github = new FakeGitHub({
    account: installedAccount({ administration: 'write', actions: 'write', secrets: 'read' }),
  });
  const { body, fields, applyIsOff } = await reviewPage(github, {
    text: 'repository: { has_wiki: false }\nsecrets: [{ name: NPM_TOKEN }]\n',
  });

  expect(fields().map((field) => field.attributes.get('disabled'))).toEqual(['true']);
  expect(body.text).toContain('Needs Secrets write');
  expect(body.text).toContain('Review App access');
  expect(applyIsOff()).toBe(false);
});

test('a profile that lists no secrets shows no section and asks GitHub for nothing more', async () => {
  const text = 'repository: { has_wiki: false }\n';
  const github = new FakeGitHub();
  const { body, apply } = await reviewPage(github, { text });
  await apply.apply();

  expect(body.text).not.toMatch(/secret/iu);
  expect(github.calls.filter((call) => call.path.includes('secrets'))).toEqual([]);
});

test('a search of the review finds a secret by its name and never by its value', async () => {
  const { body, type, fieldNames } = await reviewPage(new FakeGitHub());
  await type('NPM_TOKEN', 'findable');
  const search = async (typed: string): Promise<void> => {
    body
      .all((node) => node.attributes.get('aria-label') === 'Search this review' && node.localName === 'input')[0]
      ?.fire('input', { currentTarget: { value: typed } });
    await pageDrawn();
  };

  await search('npm_token');
  expect(fieldNames()).toEqual(['NPM_TOKEN']);
  expect(body.text).toContain('Nothing matching “npm_token” is being changed. What matches: 1 secret.');

  await search('findable');
  expect(fieldNames()).toEqual([]);
  expect(body.text).toContain('Nothing in this review matches “findable”.');
});

test('leaving with a typed value asks first, and staying keeps it', async () => {
  const { body, router, type, apply } = await reviewPage(new FakeGitHub());
  router.go('/');
  expect(router.path.value).toBe('/');

  router.go('/apply');
  await type('NPM_TOKEN', 'token');
  router.go('/');
  expect(router.leaving.value?.question).toEqual({ kind: 'secret-values', repositories: ['lunch/app'] });
  router.stay();
  expect(router.path.value).toBe('/apply');
  expect(apply.secretValues.valueFor(repositorySecret)).toBe('token');
  expect(body.text).not.toContain('token');
});

test('leaving while the apply writes asks only about the values it doesn’t use', async () => {
  const github = new GitHubWithHeldRequests();
  const { apply, body, router, type } = await reviewPage(github);
  await type('NPM_TOKEN', 'token');
  await type('SIGNING_KEY for production', 'key');
  await apply.leaveOut('environments/production', true);
  github.hold();
  const applying = apply.apply();

  router.go('/');
  expect(router.leaving.value?.question).toEqual({ kind: 'unused-secret-values' });
  await pageDrawn();
  expect(body.text).toContain('The apply goes on if you leave, with the values it does use.');
  router.stay();
  await github.release();
  await applying;
  expect(secretsWritten(github.calls)).toEqual(['actions/secrets/NPM_TOKEN = token']);
});

test('a value typed for an environment that is left out waits for it, uncounted and unwritten', async () => {
  const github = new FakeGitHub();
  const { apply, type, status, body, press, router } = await reviewPage(github);
  await type('SIGNING_KEY for production', 'key');
  await apply.leaveOut('environments/production', true);
  await apply.reviewAgain();
  await apply.backToEdits();
  await apply.review();
  await pageDrawn();
  expect(status()).toBe('Step 2 of 2: 1 change. Nothing is written until you apply.');
  expect(apply.unusedSecretValues.value).toBe(1);

  await apply.leaveOut('environments/production', false);
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['SIGNING_KEY']);
  expect(apply.unusedSecretValues.value).toBe(0);

  await apply.leaveOut('environments/production', true);
  await pageDrawn();
  await press('ApplyApply');
  expect(body.text).toContain("1 value you entered isn't used.");
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
  expect(github.calls.filter(({ path }) => path.includes('SIGNING_KEY'))).toEqual([]);
  expect(apply.secretValues.isEmpty).toBe(true);
  router.go('/');
  expect(router.leaving.value).toBeUndefined();
});

test('a value that an apply with nothing to write would drop is said before it', async () => {
  const github = new FakeGitHub({ repository: { has_wiki: false } });
  const { apply, type, status } = await reviewPage(github);
  await type('SIGNING_KEY for production', 'key');
  await apply.leaveOut('environments/production', true);
  await pageDrawn();
  expect(status()).toMatch(/1 secret is missing\. 1 value you entered isn't used\.$/u);
});

test('the question before an apply names each secret it sets and those it replaces', () => {
  const secrets: SecretToWrite[] = [
    { ...environmentSecret, state: 'missing', lockReason: undefined, holdsFiller: false, getsFiller: false },
    { ...repositorySecret, state: 'set', updated_at, lockReason: undefined, holdsFiller: false, getsFiller: false },
  ];
  const asked = (changes: number, of: readonly SecretToWrite[], unusedValues = 0): string =>
    draw(h(WhatIsWritten, { changes, secrets: of, unusedValues })).body.text;
  const checksFirst =
    'Repotted checks the repository first, and writes nothing if its settings changed since the review.';
  const checksSecrets = `${checksFirst} A secret that was set, changed or deleted since then is left as it is.`;

  expect(asked(2, secrets)).toBe(
    'This writes the 2 changes you reviewed to the repository on GitHub. Then it sets SIGNING_KEY for production and NPM_TOKEN on GitHub. ' +
      `${checksSecrets}Replaces NPM_TOKEN. GitHub can't bring the old value back.`,
  );
  expect(asked(0, secrets.slice(0, 1))).toBe(`This sets SIGNING_KEY for production on GitHub. ${checksSecrets}`);
  expect(asked(1, [])).toBe(`This writes the 1 change you reviewed to the repository on GitHub. ${checksFirst}`);
  expect(asked(1, [], 1)).toContain(`${checksFirst}1 value you entered isn't used.`);
});

test('filler is offered for each missing secret alone, and it and a typed value keep each other out', async () => {
  const github = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { body, fields, labeled, press, type, status, apply } = await reviewPage(github);
  const box = labeled('Use a filler value for now: SIGNING_KEY for production');
  const isOff = (node: typeof box): boolean => node?.attributes.get('disabled') === 'true';
  expect(body.text.split('A workflow that checks for an empty secret stops early')).toHaveLength(2);
  expect(labeled('Use a filler value for now: NPM_TOKEN')).toBeUndefined();

  const whyOff = 'To use a filler value instead, clear the field first.';
  await type('SIGNING_KEY for production', 'key');
  expect(isOff(box)).toBe(true);
  const [reason] = body.all((node) => node.localName === 'p' && node.text === whyOff);
  for (const described of [box, fields()[0]]) {
    expect(described?.attributes.get('aria-describedby')?.split(' ')).toContain(reason?.attributes.get('id'));
  }
  await type('SIGNING_KEY for production', '\n');
  expect(isOff(box)).toBe(false);
  expect(body.text).not.toContain(whyOff);

  box?.fire('change', { currentTarget: { checked: true } });
  await pageDrawn();
  expect(isOff(fields()[0])).toBe(true);
  expect(fields()[0]?.attributes.get('placeholder')).toBe('Filler value');
  expect(labeled('Show the value for SIGNING_KEY for production')).toBeUndefined();
  expect(body.text).toContain(`Sets ${fillerValue} until you enter the real value.`);
  expect(status()).toBe(
    'Step 2 of 2: 2 changes and 1 secret to set with a filler value. Nothing is written until you apply.',
  );
  // Nothing is lost with it, so leaving doesn't ask.
  expect(apply.secretValues.holdsTyped).toBe(false);

  body
    .all((node) => node.attributes.has('aria-expanded') && node.text.startsWith('Repository secrets'))[0]
    ?.fire('click');
  await pageDrawn();
  await press('Change NPM_TOKEN');
  await type('NPM_TOKEN', fillerValue);
  expect(body.text).toContain('This is the filler value, which Repotted only sets where a secret is missing.');
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['SIGNING_KEY']);
  await type('NPM_TOKEN', 'token');
  expect(status()).toContain('2 changes and 2 secrets to set, 1 with a filler value.');
});

test('the press that gives filler counts only the secrets it can', async () => {
  const github = new FakeGitHub({
    account: installedAccount({ administration: 'write', environments: 'read', secrets: 'write' }),
    environments: [liveEnvironment('production')],
  });
  const text = textWithSecrets.replace('- name: NPM_TOKEN', '- name: NPM_TOKEN\n  - name: DEPLOY_URL');
  const { press, apply } = await reviewPage(github, { text });

  await press('Use filler values for 2 missing secrets');
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['NPM_TOKEN', 'DEPLOY_URL']);
});

test('one press gives filler to every missing secret without a value, and another takes it back', async () => {
  const text = textWithSecrets.replace('- name: NPM_TOKEN', '- name: NPM_TOKEN\n  - name: DEPLOY_URL');
  const { press, type, labeled, body, apply } = await reviewPage(new FakeGitHub(), { text });
  const withFiller = (): string[] =>
    apply.secretsToSet.value.filter(({ getsFiller }) => getsFiller).map(({ name }) => name);

  await press('Use filler values for 3 missing secrets');
  expect(withFiller()).toEqual(['SIGNING_KEY', 'NPM_TOKEN', 'DEPLOY_URL']);
  await press('Stop using filler values');
  expect(withFiller()).toEqual([]);

  await type('NPM_TOKEN', 'token');
  await press('Use filler values for 2 missing secrets');
  expect(withFiller()).toEqual(['SIGNING_KEY', 'DEPLOY_URL']);
  expect(apply.secretValues.valueFor(repositorySecret)).toBe('token');
  expect(labeled('Use a filler value for now: NPM_TOKEN')?.attributes.get('disabled')).toBe('true');
  expect(body.text).toContain('Repository secrets 2 missing 1 value entered 1 to get filler');
});

test('a secret that holds filler asks for its real value, like a missing one, and is offered no filler', async () => {
  const github = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { body, fieldNames, labeled, status, type } = await reviewPage(github, {
    text: 'secrets: [{ name: NPM_TOKEN }]\n',
    preferences: { 'filler-secrets': { 'lunch/app': [{ name: 'NPM_TOKEN', setAt: updated_at }] } },
  });

  expect(body.text).toContain('Filler value Since Oct 4, 2026');
  expect(fieldNames()).toEqual(['NPM_TOKEN']);
  expect(labeled('Change NPM_TOKEN')).toBeUndefined();
  expect(labeled('Use a filler value for now: NPM_TOKEN')).toBeUndefined();
  expect(body.text).not.toContain('A workflow that checks for an empty secret');
  expect(status()).toBe(
    'Step 2 of 2: nothing to apply. The repository already has what this apply sets, but 1 secret holds a filler value.',
  );
  await type('NPM_TOKEN', 'token');
  expect(status()).toContain('1 secret to set. ');
});

test('a record of filler that arrives while the review is shown changes what the page says', async () => {
  const github = new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at }] });
  const { body, fillers, status } = await reviewPage(github, { text: 'secrets: [{ name: NPM_TOKEN }]\n' });
  expect(body.text).toContain('Repository secrets 1 set');

  fillers.record('lunch/app', { name: 'NPM_TOKEN', setAt: updated_at });
  await pageDrawn();

  expect(body.text).toContain('Repository secrets 1 filler value');
  expect(status()).toContain('but 1 secret holds a filler value.');
});

test('the question before an apply names the secrets that get filler apart', () => {
  const missing = { state: 'missing', lockReason: undefined, holdsFiller: false } as const;
  const token = { ...repositorySecret, ...missing, getsFiller: true };
  const key = { ...environmentSecret, ...missing, getsFiller: false };

  const one = draw(h(WhatIsWritten, { changes: 0, secrets: [key, token], unusedValues: 0 })).body.text;
  expect(one).toContain(
    'This sets SIGNING_KEY for production and NPM_TOKEN on GitHub. NPM_TOKEN gets a filler value. ',
  );

  const several = draw(
    h(WhatIsWrittenToSeveral, {
      hasChanges: false,
      unusedValues: 0,
      secrets: [
        { repository: 'lunch/app', secret: token, value: repositorySecret },
        { repository: 'lunch/api', secret: { ...token, getsFiller: false }, value: repositorySecret },
      ],
    }),
  ).body.text;
  expect(several).toContain('This sets 2 secrets, 1 with a filler value, one repository at a time.');
  expect(several).toContain('NPM_TOKEN in lunch/app, with a filler value');
});

function card(queue: ApplyQueue, onEnterValues: (repository: string) => void = () => undefined) {
  const github = new FakeGitHub();
  const inBrowser = memory();
  return draw(
    h(QueueStatus, {
      queue,
      profiles: new Profiles(github, inBrowser, () => undefined),
      preferences: new SharedPreferences(github, inBrowser, () => undefined),
      router: browser('/').router,
      hidesApplies: false,
      keepsFiles: true,
      onEnterValues,
    }),
  );
}

async function leftBehind(apply: Apply, queue: ApplyQueue): Promise<void> {
  apply.secretValues.type(repositorySecret, 'token');
  const outcome = apply.apply();
  queue.letGo(apply);
  await outcome;
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });
}

test('the header’s card says what is written and which secret isn’t set, and tries it again', async () => {
  const github = new FakeGitHub().fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Validation Failed'), 1);
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  await leftBehind(apply, queue);

  const { body, press } = card(queue);
  expect(body.text).toContain('1 secret not finished');
  expect(body.text).toContain("lunch/appios: 2 changes writtenNPM_TOKEN wasn't set: Validation Failed.");
  await press('Try again: lunch/app');
  await vi.waitFor(() => {
    expect(queue.applies.value).toEqual([]);
  });
});

test('the card tells filler from entered values, and offers no other try where filler was kept out', async () => {
  const github = new FakeGitHub();
  const { apply, queue } = tabOn(github);
  await reviewOn(apply);
  apply.secretValues.useFillerFor(environmentSecret, true);
  apply.secretValues.useFillerFor(repositorySecret, true);
  github.state.secrets = [{ name: 'NPM_TOKEN', updated_at }];
  const outcome = apply.apply();
  queue.letGo(apply);
  const { body, labeled, press } = card(queue);
  expect(body.text).toContain('2 changes and 2 secrets with a filler value');
  await outcome;
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });
  await pageDrawn();

  expect(body.text).toContain('2 changes written, 1 secret set with a filler value');
  expect(body.text).toContain('so it keeps that value and got no filler value.');
  expect(labeled('Try again: lunch/app')).toBeUndefined();
  await press('Dismiss: lunch/app');
  expect(queue.applies.value).toEqual([]);
});

test('after a closed tab the card asks for the value again', async () => {
  const github = new FakeGitHub();
  const reached = Promise.withResolvers<undefined>();
  const { apply } = tabOn({
    request: (method, path, body) => {
      if (method === 'PATCH') {
        reached.resolve(undefined);
        return new Promise(() => undefined);
      }
      return github.request(method, path, body);
    },
  });
  await reviewOn(apply);
  apply.secretValues.type(repositorySecret, 'token');
  apply.apply().catch(() => undefined);
  await reached.promise;
  const { queue } = tabOn(github);
  await queue.load();
  await vi.waitFor(() => {
    expect(queue.running.value).toBe(false);
  });

  const entered = vi.fn();
  const { body, press, labeled } = card(queue, entered);
  expect(body.text).toContain(
    "ios: 2 changes writtenThe page closed before NPM_TOKEN was set, and Repotted doesn't keep values. Enter it again.Enter valueDismiss",
  );
  expect(labeled('Try again: lunch/app')).toBeUndefined();
  await press('Enter value: lunch/app');
  expect(entered).toHaveBeenCalledWith('lunch/app');
});

test.each([
  ['another request loses the sign-in', undefined],
  ['GitHub refuses it for that', answered(401, 'Bad credentials')],
])('a secret not set is named at the next sign-in when the page reads what is left and %s', async (_how, refusal) => {
  const app = new FakeGitHub().fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Not now'), 1);
  await writeFiles({ 'ios.yaml': textWithSecrets });
  await mkdir('/queue', { recursive: true });
  await writeFile(
    '/queue/earlier.secrets.json',
    JSON.stringify({
      account: 'lunch',
      repository: 'lunch/app',
      profileName: 'ios',
      position: 1,
      changes: 0,
      secretsSet: 0,
      signInLost: false,
      secrets: [{ name: 'NPM_TOKEN', mayBeWritten: false }],
    }),
  );
  const { body, press, type, fieldNames, shows, confirmApply, hold, loseSignInAndSignInAgain } = await signedInApp(
    app,
    { 'lunch/app': { profiles: ['ios.yaml'] } },
  );
  hold(() => app.writes.some((write) => write.path.endsWith('/NPM_TOKEN')));
  await shows('The page closed before NPM_TOKEN was set');
  await press('Enter value: lunch/app');
  await vi.waitFor(() => {
    expect(fieldNames()).toContain('NPM_TOKEN');
  });
  await type('NPM_TOKEN', 'token');
  // A button that can be pending holds its label twice.
  await press('ApplyApply');
  await confirmApply();

  await loseSignInAndSignInAgain(refusal);

  await shows("Your sign-in ended before NPM_TOKEN was set, and Repotted doesn't keep values. Enter it again.");
  expect(body.text).toContain('1 secret not finished');
});
