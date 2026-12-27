import { signal } from '@preact/signals';
import type { GitHub } from '@repotted/core';
import { h, type JSX, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { answered, FakeGitHub, installedAccount, liveEnvironment } from '../../../core/tests/support/fake-github.js';
import { Account } from '../../src/app/account/account.js';
import { Session } from '../../src/app/account/session.js';
import type { ApplyQueue } from '../../src/app/apply/apply-queue.js';
import type { Apply } from '../../src/app/apply/apply.js';
import type { ReviewedSecret } from '../../src/app/apply/secret-groups.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import type { Keeping } from '../../src/app/storage/kept-files.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { browserFolders } from '../../src/engine/local-folders.js';
import { App } from '../../src/views/app.js';
import { ApplyPage } from '../../src/views/apply/apply.js';
import { WhatIsWritten } from '../../src/views/apply/confirm-apply.js';
import { QueueStatus } from '../../src/views/apply/queue-status.js';
import { LeaveQuestionDialog } from '../../src/views/layout/leave-question.js';
import { browser } from '../support/fake-browser.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';
import { environmentSecret, repositorySecret, reviewOn, tabOn, textWithSecrets } from '../support/secret-review.js';

const updated_at = '2026-10-04T12:00:00Z';

function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

function draw(element: JSX.Element, { masks = true }: { readonly masks?: boolean } = {}) {
  const body = stubDocument();
  vi.stubGlobal('CSS', { supports: () => masks });
  vi.stubGlobal('reportError', (error: unknown) => {
    throw error;
  });
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(async () => {
    render(null, parent);
    // Preact runs effects up to 35 ms after it draws, and those of a page that is gone still name the document.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    vi.unstubAllGlobals();
  });
  render(element, parent);
  const labeled = (label: string): FakeNode | undefined =>
    body.all((node) => node.attributes.get('aria-label') === label)[0];
  const press = async (label: string): Promise<void> => {
    const found = labeled(label) ?? body.all((node) => node.localName === 'button' && node.text === label)[0];
    if (found === undefined) {
      throw new Error(`There is no ${label} to press.`);
    }
    found.fire('click');
    await pageDrawn();
  };
  const fields = (): FakeNode[] => body.all((node) => node.localName === 'textarea');
  /** The label of each open field, which is what it is read out by. */
  const fieldNames = (): (string | undefined)[] =>
    fields().map(
      (field) =>
        body.all((node) => node.localName === 'label' && node.attributes.get('for') === field.attributes.get('id'))[0]
          ?.text,
    );
  const type = async (name: string, typed: string): Promise<void> => {
    fields()[fieldNames().indexOf(name)]?.fire('input', { currentTarget: { value: typed } });
    await pageDrawn();
  };
  return { body, labeled, press, fields, fieldNames, type };
}

async function reviewPage(github: FakeGitHub, options: { readonly masks?: boolean; readonly text?: string } = {}) {
  const { apply, queue } = tabOn(github);
  await reviewOn(apply, options.text);
  const inBrowser = memory();
  const preferences = new SharedPreferences(github, inBrowser, () => undefined);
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
  return { ...page, apply, queue, router, status, applyIsOff };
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
  expect(router.leaving.value?.question).toEqual({ kind: 'secret-values', repository: 'lunch/app' });
  router.stay();
  expect(router.path.value).toBe('/apply');
  expect(apply.secretValues.valueFor(repositorySecret)).toBe('token');
  expect(body.text).not.toContain('token');
});

test('the question before an apply names each secret it sets and those it replaces', () => {
  const secrets: ReviewedSecret[] = [
    { ...environmentSecret, state: 'missing', lockReason: undefined },
    { ...repositorySecret, state: 'set', updated_at, lockReason: undefined },
  ];
  const asked = (changes: number, of: readonly ReviewedSecret[]): string =>
    draw(h(WhatIsWritten, { changes, secrets: of })).body.text;
  const checksFirst =
    'Repotted checks the repository first, and writes nothing if its settings changed since the review.';
  const checksSecrets = `${checksFirst} A secret that was set, changed or deleted since then is left as it is.`;

  expect(asked(2, secrets)).toBe(
    'This writes the 2 changes you reviewed to the repository on GitHub. Then it sets SIGNING_KEY for production and NPM_TOKEN on GitHub. ' +
      `${checksSecrets}Replaces NPM_TOKEN. GitHub can't bring the old value back.`,
  );
  expect(asked(0, secrets.slice(0, 1))).toBe(`This sets SIGNING_KEY for production on GitHub. ${checksSecrets}`);
  expect(asked(1, [])).toBe(`This writes the 1 change you reviewed to the repository on GitHub. ${checksFirst}`);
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
    "ios: 2 changes writtenThe tab closed before NPM_TOKEN was set, and Repotted doesn't keep values. Enter it again.Enter valueDismiss",
  );
  expect(labeled('Try again: lunch/app')).toBeUndefined();
  await press('Enter value: lunch/app');
  expect(entered).toHaveBeenCalledWith('lunch/app');
});

test.each([
  ['another request loses the sign-in', undefined],
  ['GitHub refuses it for that', answered(401, 'Bad credentials')],
])('a secret not set is named at the next sign-in when the page reads what is left and %s', async (_how, readError) => {
  const app = new FakeGitHub().fail(/^PUT .*NPM_TOKEN$/u, answered(422, 'Not now'), 1);
  const readsWhatIsLeft = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  let isSignedInAgain = false;
  const github: GitHub = {
    request: async (method, path, body) => {
      if (app.writes.some((write) => write.path.endsWith('/NPM_TOKEN')) && !isSignedInAgain) {
        readsWhatIsLeft.resolve(undefined);
        await answer.promise;
        if (readError !== undefined) {
          throw readError;
        }
      }
      return app.request(method, path, body);
    },
  };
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
  const account = new Account(new Session(), github);
  await account.load();
  const { body, press, type, fieldNames } = draw(
    h(App, {
      account,
      github,
      preferences: memory({ 'repository-profiles': { 'lunch/app': { profiles: ['ios.yaml'] } } }),
      router: browser('/').router,
      keeping: signal<Keeping>('keeping'),
      filesKept: () => Promise.resolve(),
      folders: browserFolders(
        () => indexedDB,
        () => undefined,
        {},
      ),
    }),
  );
  const shows = (text: string): Promise<void> =>
    vi.waitFor(() => {
      expect(body.text).toContain(text);
    });
  await shows('The tab closed before NPM_TOKEN was set');
  await press('Enter value: lunch/app');
  await vi.waitFor(() => {
    expect(fieldNames()).toContain('NPM_TOKEN');
  });
  await type('NPM_TOKEN', 'token');
  // A button that can be pending holds its label twice.
  await press('ApplyApply');
  body.all((node) => node.localName === 'form' && node.text.includes('Apply now'))[0]?.fire('submit');
  await readsWhatIsLeft.promise;

  if (readError === undefined) {
    account.gitHubRefusedSignIn();
    await shows('GitHub no longer accepts this sign-in.');
  }
  answer.resolve(undefined);
  await shows('GitHub no longer accepts this sign-in.');
  isSignedInAgain = true;
  await account.load();

  await shows("Your sign-in ended before NPM_TOKEN was set, and Repotted doesn't keep values. Enter it again.");
  expect(body.text).toContain('1 secret not finished');
});
