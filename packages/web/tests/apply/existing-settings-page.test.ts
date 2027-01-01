import { expect, test, vi } from 'vitest';

import { answered, FakeGitHub, liveEnvironment, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { Apply } from '../../src/app/apply/apply.js';
import { drawApplyPage } from '../support/apply-page.js';
import { pageDrawn } from '../support/drawn-page.js';
import { entry, field } from '../support/profile-editor.js';

const updated_at = '2026-11-14T12:00:00Z';

async function changedPage(github: FakeGitHub) {
  const apply = new Apply(github, () => undefined);
  await apply.startWithoutProfile('lunch/app');
  const editor = apply.editor.value!;
  await editor.choose(field('repository.has_wiki'), false);
  const main = entry(editor, 'rulesets', 'Main');
  await editor.changeEntry(main, { ...main.entry, name: 'Main: Merge rules' });
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, { ...production.entry, secrets: [{ name: 'DEPLOY_KEY' }], variables: [] });
  editor.setSecretToReplace({ name: 'DEPLOY_KEY', environment: 'production' }, true);
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await editor.takeOut(entry(editor, 'secrets', 'OLD_KEY'));
  return { ...(await drawApplyPage(apply, github)), apply, editor };
}

function repository(): FakeGitHub {
  return new FakeGitHub({
    rulesets: [liveRuleset(1, 'Main')],
    secrets: [{ name: 'OLD_KEY', updated_at }],
    environments: [
      liveEnvironment('production', {
        variables: [{ name: 'OLD_REGION', value: 'us' }],
        secrets: [
          { name: 'DEPLOY_KEY', updated_at },
          { name: 'LEGACY', updated_at },
        ],
      }),
      liveEnvironment('staging', {
        variables: [{ name: 'URL', value: 'x' }],
        secrets: [
          { name: 'ONE', updated_at },
          { name: 'TWO', updated_at },
        ],
      }),
    ],
  });
}

test('the filter and the bar count the changes, and the filter lists every one of them', async () => {
  const { body, labeled, press, editor } = await changedPage(repository());
  expect(body.text).toContain('Changed (7)');
  expect(body.text).toContain('7 changes.');

  labeled('Show')
    ?.all(({ localName }) => localName === 'input')[1]
    ?.fire('change');
  await pageDrawn();

  expect(body.text).toContain('1 setting and 4 entries changed.');
  expect(body.text).toContain('Changed. On GitHub now: On.');
  expect(labeled('Rulesets')?.text).toContain('Main: Merge rulesRenamed from Main');
  expect(labeled('Environments')?.text).toContain('production1 variable deleted, 1 secret replaced, 1 deleted');
  expect(labeled('Environments')?.text).toContain('stagingDeleted with its 1 variable and 2 secrets.');
  expect(labeled('Secrets')?.text).toContain('OLD_KEYApplying deletes it from GitHub.');

  await press('Put it back: staging');
  await press('Reset: production');
  expect(labeled('Environments')).toBeUndefined();
  expect(editor.changeCount.value).toBe(3);
});

test('the review counts the same changes, and Edit goes back to the place of one', async () => {
  const { body, press, status, apply, applyIsOff } = await changedPage(repository());
  await apply.review();
  await pageDrawn();

  expect(status()).toBe('Step 2 of 2: 7 changes. 1 secret still needs a value. Nothing is written until you apply.');
  expect(body.text).toContain('Also deletes its variable URL and its secrets ONE and TWO.');
  expect(body.text).not.toContain('One-off edit');
  expect(applyIsOff()).toBe(true);
  await press('Keep as it is: DEPLOY_KEY for production');
  expect(status()).toBe('Step 2 of 2: 6 changes. Nothing is written until you apply.');
  expect(applyIsOff()).toBe(false);

  await press('Edit Main: Merge rules, name');

  await vi.waitFor(() => {
    expect(body.text).toContain('Renamed. On GitHub now: Main.');
  });
  expect(status()).toContain('Step 1 of 2');
});

test('the question before an apply names everything it deletes, and what goes with it', async () => {
  const { body, apply } = await changedPage(repository());
  await apply.review();
  apply.secretValues.type({ name: 'DEPLOY_KEY', environment: 'production' }, 'value');
  await pageDrawn();

  body.all(({ localName, text }) => localName === 'button' && text.startsWith('Apply'))[0]?.fire('click');
  await pageDrawn();

  const [dialog] = body.all(({ localName }) => localName === 'dialog');
  expect(dialog?.text).toContain(
    'This writes the 7 changes you reviewed to the repository on GitHub, with a value for DEPLOY_KEY for production.',
  );
  expect(dialog?.all(({ localName }) => localName === 'li').map(({ text }) => text)).toEqual([
    'Secret OLD_KEY',
    'Variable OLD_REGION in production',
    'Environment staging, with its variable URL and its secrets ONE and TWO',
    'Secret LEGACY in production',
  ]);
  expect(dialog?.text).toContain('Delete 4 and apply');
});

test('what goes with an environment and could not be read is said, and not left out', async () => {
  const github = repository().fail(
    'GET /repos/lunch/app/environments/staging/secrets',
    answered(403, 'Resource not accessible by integration'),
  );
  const { body, apply } = await changedPage(github);
  await apply.review();
  await pageDrawn();

  expect(body.text).toContain("Also deletes its variable URL and any secrets it has, which couldn't be read.");
});

test('a secret that is kept as it is stays so when the repository changed before the apply', async () => {
  const github = repository();
  const { press, status, apply } = await changedPage(github);
  await apply.review();
  await pageDrawn();
  await press('Keep as it is: DEPLOY_KEY for production');
  Object.assign(github.state.rulesets[0] ?? {}, { rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }] });

  await apply.apply();
  await pageDrawn();

  expect(apply.secretsWithoutValue.value).toEqual([]);
  expect(status()).toBe('Step 2 of 2: 6 changes. Nothing is written until you apply.');
  expect(apply.canApply.value).toBe(true);
});
