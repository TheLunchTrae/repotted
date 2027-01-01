import { expect, test } from 'vitest';

import { answered, FakeGitHub, liveEnvironment, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { Apply, type ApplyState } from '../../src/app/apply/apply.js';
import type { Entry } from '../../src/app/profile-editor/entry-forms.js';
import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { renamedVariable, variablesOf, withVariables } from '../../src/app/profile-editor/variables.js';
import { namesIn, writes } from '../support/applies.js';
import { entry, field, row } from '../support/profile-editor.js';

const updated_at = '2026-11-14T12:00:00Z';

function repositoryWithEverything(): FakeGitHub {
  return new FakeGitHub({
    rulesets: [liveRuleset(1, 'Protect main'), liveRuleset(2, 'Tags', { target: 'tag' })],
    variables: [{ name: 'REGION', value: 'us' }],
    secrets: [
      { name: 'NPM_TOKEN', updated_at },
      { name: 'OLD_KEY', updated_at },
    ],
    environments: [
      liveEnvironment('production', {
        wait_timer: 15,
        variables: [
          { name: 'API_URL', value: 'a' },
          { name: 'LOG_LEVEL', value: 'info' },
          { name: 'OLD_REGION', value: 'us-west-1' },
        ],
        secrets: [
          { name: 'DEPLOY_KEY', updated_at },
          { name: 'LEGACY_TOKEN', updated_at },
        ],
      }),
      liveEnvironment('staging', { variables: [{ name: 'URL', value: 'x' }], secrets: [{ name: 'KEY', updated_at }] }),
    ],
  });
}

function describeState(state: ApplyState): string {
  return state.kind === 'failed' ? `failed: ${state.message}` : state.kind;
}

async function openedOn(github: FakeGitHub): Promise<{ readonly apply: Apply; readonly editor: ProfileEditor }> {
  const apply = new Apply(github, () => undefined);
  await apply.startWithoutProfile('lunch/app');
  const editor = apply.editor.value;
  if (editor === undefined) {
    throw new Error(`It did not open: ${describeState(apply.state.value)}`);
  }
  return { apply, editor };
}

function changesIn(apply: Apply): readonly string[] {
  const state = apply.state.value;
  return state.kind === 'reviewed'
    ? state.plan.changes.map(({ action, target }) => `${action} ${target}`)
    : [describeState(state)];
}

function changeVariable(
  editor: ProfileEditor,
  name: string,
  change: (variable: Entry) => Entry | undefined,
): Promise<void> {
  const production = entry(editor, 'environments', 'production');
  const variables = variablesOf(production.entry)
    .map((variable) => (variable['name'] === name ? change(variable) : variable))
    .filter((variable) => variable !== undefined);
  return editor.changeEntry(production, withVariables(production.entry ?? {}, variables));
}

test('it opens on everything the repository has, with nothing changed and nothing to review', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);

  expect(row(editor, 'repository.has_wiki')?.value).toBe(true);
  expect(editor.entries.value.rulesets.map(({ savedName }) => savedName)).toEqual(['Protect main', 'Tags']);
  expect(editor.entries.value.environments.map(({ savedName }) => savedName)).toEqual(['production', 'staging']);
  expect(editor.entries.value.variables.map(({ entry }) => entry)).toEqual([{ name: 'REGION', value: 'us' }]);
  expect(editor.entries.value.secrets.map(({ savedName }) => savedName)).toEqual(['NPM_TOKEN', 'OLD_KEY']);
  expect(editor.secretSetAt({ name: 'KEY', environment: 'Staging' })).toBe(updated_at);
  expect(editor.holdsChanges.value).toBe(false);
  expect(editor.dirty.value).toBe(false);
  expect(editor.cannotGoOnToReview.value).toBe(false);
  expect(apply.holdsOneOffEdits.value).toBe(false);

  await apply.review();

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(writes(github)).toEqual([]);
});

test('only what is changed, renamed, deleted, or replaced is reviewed and written', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);

  await editor.choose(field('repository.has_wiki'), false);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, { ...main.entry, name: 'Main: Merge rules' });
  await changeVariable(editor, 'API_URL', (variable) => renamedVariable(variable, 'ADDRESS', variable));
  await changeVariable(editor, 'LOG_LEVEL', (variable) => ({ ...variable, value: 'debug' }));
  await changeVariable(editor, 'OLD_REGION', () => undefined);
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, { ...production.entry, secrets: [{ name: 'DEPLOY_KEY' }] });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await editor.takeOut(entry(editor, 'secrets', 'OLD_KEY'));
  editor.setSecretToReplace({ name: 'DEPLOY_KEY', environment: 'production' }, true);
  await apply.review();

  expect(changesIn(apply)).toEqual([
    'update repository settings',
    'update Main: Merge rules',
    'delete OLD_KEY',
    'update production: variable ADDRESS',
    'update production: variable LOG_LEVEL',
    'delete production: variable OLD_REGION',
    'delete staging',
    'delete production: secret LEGACY_TOKEN',
  ]);
  const state = apply.state.value;
  expect(
    state.kind === 'reviewed'
      ? state.sections.flatMap(({ rows }) =>
          rows.map(({ label, key, now, wanted }) => [label, key, now, wanted].join(' | ')),
        )
      : [],
  ).toEqual([
    'Wiki | repository.has_wiki | On | Off',
    'Main: Merge rules | name | Protect main | Main: Merge rules',
    'OLD_KEY | secret deleted | Set | Deleted',
    'production: ADDRESS | name | API_URL | ADDRESS',
    'production: LOG_LEVEL | value | info | debug',
    'production: OLD_REGION | variable deleted | us-west-1 | Deleted',
    'staging | environment deleted | On GitHub | Deleted',
    'production: LEGACY_TOKEN | secret deleted | Set | Deleted',
  ]);
  expect(
    state.kind === 'reviewed' ? state.secretGroups.flatMap(({ secrets }) => secrets.map(({ name }) => name)) : [],
  ).toEqual(['DEPLOY_KEY']);

  apply.secretValues.type({ name: 'DEPLOY_KEY', environment: 'production' }, 'new value');
  await apply.apply();

  expect(describeState(apply.state.value)).toBe('applied');
  expect(github.state.repository).toMatchObject({ has_wiki: false });
  expect(github.state.rulesets.map(({ id, name }) => [id, name])).toEqual([
    [2, 'Tags'],
    [1, 'Main: Merge rules'],
  ]);
  expect(github.state.secrets.map(({ name }) => name)).toEqual(['NPM_TOKEN']);
  expect(github.state.environments).toMatchObject([
    {
      name: 'production',
      wait_timer: 15,
      variables: [
        { name: 'ADDRESS', value: 'a' },
        { name: 'LOG_LEVEL', value: 'debug' },
      ],
    },
  ]);
  const keySet = github.state.environments[0]?.secrets?.find(({ name }) => name === 'DEPLOY_KEY')?.updated_at;
  expect(keySet).not.toBe(updated_at);
  expect(await namesIn('/apply')).toEqual([]);
});

test('going back to the edits keeps them, and reviewing again takes them as they are then', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  await editor.takeOut(entry(editor, 'rulesets', 'Tags'));
  await apply.review();
  expect(changesIn(apply)).toEqual(['update repository settings', 'delete Tags']);

  await apply.backToEdits();

  expect(apply.editor.value).toBe(editor);
  expect(row(editor, 'repository.has_wiki')).toMatchObject({ value: false, unsaved: true });
  expect(apply.holdsOneOffEdits.value).toBe(true);
  await editor.putBack(entry(editor, 'rulesets', 'Tags'));
  await apply.review();
  expect(changesIn(apply)).toEqual(['update repository settings']);
});

test('what changed on GitHub since is never written back, and a change over it waits for a yes', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, { ...main.entry, enforcement: 'disabled' });
  Object.assign(github.state.repository, { has_projects: false });
  Object.assign(github.state.rulesets[0] ?? {}, { rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }] });

  await apply.review();

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(apply.editError.value).toContain('lunch/app changed on GitHub since this apply read it');
  expect(entry(editor, 'rulesets', 'Protect main').applyProblem).toContain('changed on GitHub since you changed it');
  await editor.resetEntry(entry(editor, 'rulesets', 'Protect main'));
  await apply.review();
  expect(changesIn(apply)).toEqual(['update repository settings']);
  await apply.apply();
  expect(github.state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(github.state.rulesets[0]).toMatchObject({ enforcement: 'active', rules: [{}, {}] });
});

test('a change that GitHub has by now is none, and with none left there is nothing to review', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  await editor.takeOut(entry(editor, 'rulesets', 'Tags'));
  Object.assign(github.state.repository, { has_wiki: false });
  github.state.rulesets.splice(1, 1);

  await apply.review();

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(apply.editError.value).toBe('lunch/app has every change by now, so there is nothing to review.');
  expect(editor.holdsChanges.value).toBe(false);
});

test('a list that can no longer be read stops the review, since it would look like one that is empty', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  github.fail('GET /repos/lunch/app/actions/variables', answered(403, 'Resource not accessible by integration'));

  await apply.review();

  expect(describeState(apply.state.value)).toContain("could be read when this apply started, and can't be now");
  expect(apply.state.value).toMatchObject({ hasEditsToGoBackTo: true });
  await apply.backToEdits();
  expect(row(editor, 'repository.has_wiki')?.value).toBe(false);
  expect(editor.entries.value.variables).toHaveLength(1);
});

test('what could not be read when it opened is said, can’t be changed, and is never in the review', async () => {
  const github = repositoryWithEverything()
    .fail('GET /repos/lunch/app/actions/variables', answered(403, 'Resource not accessible by integration'))
    .fail(
      'GET /repos/lunch/app/environments/production/secrets',
      answered(403, 'Resource not accessible by integration'),
    );
  const { apply, editor } = await openedOn(github);

  expect(editor.reasonListNotRead('variables')).toContain('GitHub refused to read');
  expect(editor.notReadIn('environments', 'production').map(({ field: part }) => part)).toEqual(['secrets']);
  await editor.choose(field('repository.has_wiki'), false);
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, { ...production.entry, wait_timer: 0 });
  await apply.review();
  expect(changesIn(apply)).toEqual(['update repository settings', 'update production']);
});

test('a start that can’t read the repository says why, and can be tried again', async () => {
  const github = repositoryWithEverything().fail('GET /repos/lunch/app/rulesets', answered(500, 'Server Error'), 1);
  const apply = new Apply(github, () => undefined);

  await apply.startWithoutProfile('lunch/app');

  expect(apply.state.value).toMatchObject({ kind: 'failed', hasEditsToGoBackTo: false });
  await apply.reviewAgain();
  expect(apply.state.value).toMatchObject({ kind: 'editing', startsFromGitHub: true });
  expect(await namesIn('/apply')).toHaveLength(1);
});

test('after an apply that stopped partway, the edits open on what GitHub has by then', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, { ...main.entry, name: 'Main' });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await apply.review();
  github.fail('DELETE /repos/lunch/app/environments/staging', answered(500, 'Server Error'), 1);

  await apply.apply();

  expect(changesIn(apply)).toEqual(['delete staging']);
  await apply.backToEdits();
  expect(entry(editor, 'rulesets', 'Main')).toMatchObject({ savedName: 'Main', unsaved: false });
  expect(row(editor, 'repository.has_wiki')).toMatchObject({ value: false, unsaved: false });
  expect(entry(editor, 'environments', 'staging').entry).toBeUndefined();
  await apply.review();
  expect(changesIn(apply)).toEqual(['delete staging']);
});

test('turning a setting off leaves what GitHub ignores then as it is there, a change to it included', async () => {
  const github = repositoryWithEverything();
  Object.assign(github.state.repository, { allow_squash_merge: true, allow_merge_commit: true });
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('merge.squash_merge_commit_title'), 'PR_TITLE');
  expect(editor.holdsChanges.value).toBe(true);

  await editor.choose(field('merge.allow_squash_merge'), false);

  expect(editor.choiceToConfirm.value).toBeUndefined();
  await apply.review();
  const state = apply.state.value;
  expect(
    state.kind === 'reviewed' ? state.plan.changes.flatMap(({ fields }) => fields.map((item) => item.field)) : [],
  ).toEqual(['allow_squash_merge']);
  await apply.backToEdits();
  await editor.choose(field('merge.allow_squash_merge'), true);
  expect(row(editor, 'merge.squash_merge_commit_title')).toMatchObject({ value: 'PR_TITLE', unsaved: true });
});

test('a Pages site is taken down or changed, and a reset shows all of it again', async () => {
  const github = repositoryWithEverything();
  github.state.settings['/pages'] = { build_type: 'workflow', cname: null, https_enforced: true };
  const { apply, editor } = await openedOn(github);
  const before = ['pages.build_type', 'pages.https_enforced'].map((path) => row(editor, path)?.value);
  expect(before[0]).toBeDefined();

  await editor.choose(field('pages.absent'), true);
  expect(editor.isSettingChanged(row(editor, 'pages.absent')!)).toBe(true);
  expect(row(editor, 'pages.build_type')?.value).toBeUndefined();
  await editor.reset(field('pages.absent'));

  expect(['pages.build_type', 'pages.https_enforced'].map((path) => row(editor, path)?.value)).toEqual(before);
  expect(editor.dirty.value).toBe(false);
  await editor.choose(field('pages.absent'), true);
  await apply.review();
  expect(changesIn(apply)).toEqual(['delete GitHub Pages site']);
});

test('a repository with no Pages site has none to take down, and can be given one', async () => {
  const { apply, editor } = await openedOn(repositoryWithEverything());
  expect(row(editor, 'pages.absent')).toBeUndefined();
  expect(row(editor, 'pages.build_type')).toMatchObject({ value: undefined, reasonNotRead: undefined });

  await editor.choose(field('pages.build_type'), 'workflow');
  await apply.review();

  expect(changesIn(apply)).toEqual(['create GitHub Pages site']);
});

test('a name that one change gives up can’t be taken by another until it is applied', async () => {
  const { apply, editor } = await openedOn(repositoryWithEverything());
  await editor.takeOut(entry(editor, 'rulesets', 'Tags'));
  const main = entry(editor, 'rulesets', 'Protect main');

  await editor.changeEntry(main, { ...main.entry, name: 'Tags' });

  expect(editor.entries.value.rulesets[0]?.applyProblem).toContain('Apply that first');
  expect(apply.holdsInvalidEdits.value).toBe(true);
  await editor.resetAll();
  const production = entry(editor, 'environments', 'production');
  const [url, level] = variablesOf(production.entry);
  await editor.changeEntry(
    production,
    withVariables(production.entry ?? {}, [renamedVariable(level!, 'API_URL', level)]),
  );
  expect(url).toBeDefined();
  expect(entry(editor, 'environments', 'production').applyProblem).toContain('This apply deletes variable "API_URL"');
});

test('the last variable of an environment is deleted like any other', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  const staging = entry(editor, 'environments', 'staging');
  await editor.changeEntry(staging, withVariables(staging.entry ?? {}, []));

  await apply.review();

  expect(changesIn(apply)).toEqual(['delete staging: variable URL']);
});

test('a secret to replace is dropped with its deletion or a reset, and comes back with Undo', async () => {
  const { editor } = await openedOn(repositoryWithEverything());
  const place = { name: 'KEY', environment: 'staging' };
  editor.setSecretToReplace(place, true);
  expect(editor.isEntryChanged(entry(editor, 'environments', 'staging'))).toBe(true);
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  expect(editor.secretsToReplace.value).toEqual([]);
  await editor.putBack(entry(editor, 'environments', 'staging'));

  editor.setSecretToReplace(place, true);
  await editor.resetAll({ offerUndo: true });
  expect(editor.dirty.value).toBe(false);
  await editor.undoBatch();
  expect(editor.secretsToReplace.value).toEqual([place]);
});
