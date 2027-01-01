import { expect, test } from 'vitest';

import { documentedRepository, documentedSettings } from '../../../core/tests/support/documented-repository.js';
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

test('what GitHub sends as null or an empty string opens as empty, and can be filled in', async () => {
  for (const empty of [null, '']) {
    const github = new FakeGitHub({
      ownerType: 'User',
      repository: documentedRepository({ description: empty, homepage: empty }),
      settings: documentedSettings(),
    });
    const { apply, editor } = await openedOn(github);

    expect(
      editor.sections.value.flatMap(({ groups }) =>
        groups.flatMap(({ rows }) =>
          rows.filter(({ reasonNotRead }) => reasonNotRead !== undefined).map((each) => each.field.path.join('.')),
        ),
      ),
    ).toEqual(['actions.access_level']);
    expect(editor.notRead.value.filter(({ cause }) => cause === 'refused' || cause === 'unloadable')).toEqual([]);
    expect(row(editor, 'repository.description')?.value).toBe('');
    expect(row(editor, 'repository.homepage')?.value).toBe('');
    expect(row(editor, 'repository.default_branch')?.value).toBe('main');
    expect(row(editor, 'repository.is_template')?.value).toBe(false);

    await editor.choose(field('repository.description'), 'Lunch orders');
    await editor.choose(field('repository.homepage'), 'https://lunch.example');
    await editor.choose(field('pages.cname'), 'lunch.example');
    await apply.review();

    const state = apply.state.value;
    expect(state.kind === 'reviewed' ? state.plan.changes.map(({ request }) => request.body) : state).toEqual([
      { description: 'Lunch orders', homepage: 'https://lunch.example' },
      { cname: 'lunch.example' },
    ]);
  }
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

test('what changed on GitHub since is never written back, whatever it is beside', async () => {
  const github = repositoryWithEverything();
  Object.assign(github.state.rulesets[0] ?? {}, { rules: [{ type: 'deletion' }, { type: 'creation' }] });
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, {
    ...main.entry,
    enforcement: 'disabled',
    rules: [{ type: 'deletion' }, { type: 'required_signatures' }],
  });
  const environment = entry(editor, 'environments', 'production');
  await editor.changeEntry(environment, { ...environment.entry, wait_timer: 30 });
  await apply.review();
  const reviewed = changesIn(apply);

  Object.assign(github.state.repository, { has_projects: false });
  Object.assign(github.state.rulesets[0] ?? {}, {
    rules: [{ type: 'deletion' }, { type: 'creation' }, { type: 'non_fast_forward' }],
  });
  github.state.environments[0]?.variables?.push({ name: 'ADDED', value: 'x' });
  github.state.environments[0]?.secrets?.push({ name: 'ADDED', updated_at });
  await apply.apply();

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.notice : '').toContain(
    'changed since you reviewed this apply, so nothing was written',
  );
  expect(writes(github)).toEqual([]);
  expect(changesIn(apply)).toEqual(reviewed);
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
  expect(github.state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(github.state.rulesets.find(({ id }) => id === 1)).toMatchObject({ enforcement: 'disabled' });
  expect(github.state.rulesets.find(({ id }) => id === 1)?.rules).toEqual([
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'required_signatures' },
  ]);
  const production = github.state.environments.find(({ name }) => name === 'production');
  expect(production?.variables).toHaveLength(4);
  expect(production?.secrets).toHaveLength(3);
});

test('a change that someone else also made otherwise waits for a yes, which keeps the rest of what they changed', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, { ...main.entry, enforcement: 'disabled' });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  Object.assign(github.state.rulesets[0] ?? {}, {
    enforcement: 'evaluate',
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  });
  github.state.environments[1]?.variables?.push({ name: 'ADDED', value: 'x' });

  await apply.review();

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(apply.editError.value).toContain('lunch/app changed on GitHub since this apply read it');
  expect(entry(editor, 'rulesets', 'Protect main').applyProblem).toContain('changed on GitHub since you changed it');
  expect(entry(editor, 'environments', 'staging').applyProblem).toContain('changed on GitHub since you deleted it');
  await editor.resetEntry(entry(editor, 'environments', 'staging'));
  await editor.keepEntry(entry(editor, 'rulesets', 'Protect main'));
  await apply.review();
  expect(changesIn(apply)).toEqual(['update Protect main']);
  await apply.apply();
  expect(github.state.rulesets.find(({ id }) => id === 1)).toMatchObject({
    enforcement: 'disabled',
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  });
});

test('what could not be read when it opened, and can be by the review, is never deleted', async () => {
  const github = repositoryWithEverything().fail(
    'GET /repos/lunch/app/environments/production/secrets',
    answered(403, 'Resource not accessible by integration'),
    1,
  );
  const { apply, editor } = await openedOn(github);
  const production = entry(editor, 'environments', 'production');
  expect(production.entry?.['secrets']).toBeUndefined();
  await editor.changeEntry(production, { ...production.entry, wait_timer: 30 });

  await apply.review();

  expect(changesIn(apply)).toEqual(['update production']);
});

test('an apply that stopped inside an environment goes on from there, without calling its own changes news', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await changeVariable(editor, 'API_URL', (variable) => renamedVariable(variable, 'ADDRESS', variable));
  await changeVariable(editor, 'LOG_LEVEL', (variable) => ({ ...variable, value: 'debug' }));
  await apply.review();
  github.fail('PATCH /repos/lunch/app/environments/production/variables/LOG_LEVEL', answered(500, 'Server Error'), 1);

  await apply.apply();

  expect(changesIn(apply)).toEqual(['update production: variable LOG_LEVEL']);
  await apply.backToEdits();
  expect(entry(editor, 'environments', 'production').applyProblem).toBeUndefined();
  await apply.review();
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
  expect(github.state.environments[0]?.variables).toMatchObject([
    { name: 'ADDRESS', value: 'a' },
    { name: 'LOG_LEVEL', value: 'debug' },
    { name: 'OLD_REGION' },
  ]);
});

test('a list setting keeps what was added to it on GitHub since', async () => {
  const github = repositoryWithEverything();
  Object.assign(github.state.repository, { topics: ['food'] });
  const permissions = { enabled: true, allowed_actions: 'selected' };
  github.state.settings['/actions/permissions'] = permissions;
  github.state.settings['/actions/permissions/selected-actions'] = { patterns_allowed: ['a/b@*', 'c/d@*'] };
  const { apply, editor } = await openedOn(github);
  await editor.type(field('actions.selected_actions.patterns_allowed'), 'a/b@*\nmine/x@*');
  github.state.settings['/actions/permissions/selected-actions'] = {
    patterns_allowed: ['a/b@*', 'c/d@*', 'theirs/y@*'],
  };

  await apply.review();

  expect(row(editor, 'actions.selected_actions.patterns_allowed')?.value).toEqual(['a/b@*', 'theirs/y@*', 'mine/x@*']);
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
  expect(apply.editError.value).toContain('lunch/app has every change by now');
  expect(editor.holdsChanges.value).toBe(false);
});

test('a list that can no longer be read stops the review, since it would look like one that is empty', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  await editor.takeOut(entry(editor, 'variables', 'REGION'));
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

test('a new environment whose secret was refused is there by now, and only its secret is left', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.addEntry('environments', {
    name: 'preview',
    wait_timer: 5,
    variables: [{ name: 'URL', value: 'x' }],
    secrets: [{ name: 'KEY' }],
  });
  await apply.review();
  apply.secretValues.type({ name: 'KEY', environment: 'preview' }, 'hunter2');
  github.fail('PUT /repos/lunch/app/environments/preview/secrets/KEY', answered(500, 'Server Error'), 1);

  await apply.apply();

  const state = apply.state.value;
  expect(describeState(state)).toBe('reviewed');
  expect(changesIn(apply)).toEqual([]);
  expect(
    state.kind === 'reviewed' ? state.secretGroups.flatMap(({ secrets }) => secrets.map(({ name }) => name)) : [],
  ).toEqual(['KEY']);
});

test('a secret list that can no longer be read stops the review, though part of it never could be', async () => {
  const github = repositoryWithEverything();
  github.state.secrets.push({ name: `ghp_${'a1B2'.repeat(9)}`.toUpperCase(), updated_at });
  const { apply, editor } = await openedOn(github);
  await editor.takeOut(entry(editor, 'secrets', 'OLD_KEY'));
  await editor.choose(field('repository.has_wiki'), false);
  github.fail('GET /repos/lunch/app/actions/secrets', answered(403, 'Resource not accessible by integration'));

  await apply.review();

  expect(describeState(apply.state.value)).toContain("could be read when this apply started, and can't be now");
});

test('a label keeps a color, however it is written', async () => {
  const github = repositoryWithEverything();
  github.state.labels.push({ id: 1, default: false, name: 'bug', color: 'd73a4a', description: '' });
  const { apply, editor } = await openedOn(github);
  const bug = entry(editor, 'labels', 'bug');

  await editor.changeEntry(bug, { ...bug.entry, color: '#D73A4A' });
  expect(editor.holdsChanges.value).toBe(false);
  const { color: _color, ...withoutColor } = bug.entry ?? {};
  await editor.changeEntry(entry(editor, 'labels', 'bug'), withoutColor);

  expect(entry(editor, 'labels', 'bug').applyProblem).toContain('A label always has a color');
  expect(apply.holdsInvalidEdits.value).toBe(true);
});

test('labeled runners keep a label, which standard runners do without', async () => {
  const github = repositoryWithEverything();
  github.state.settings['/code-scanning/default-setup'] = {
    state: 'configured',
    runner_type: 'labeled',
    runner_label: 'big',
  };
  const { editor } = await openedOn(github);
  const label = field('security.code_scanning_default_setup.runner_label');

  await editor.type(label, '');

  expect(row(editor, 'security.code_scanning_default_setup.runner_label')?.typedTextProblem).toContain(
    'Labeled runners need a runner label',
  );
  expect(editor.cannotGoOnToReview.value).toBe(true);
});

test('what GitHub reports only while another setting is on says so, and can be changed with that one', async () => {
  const github = repositoryWithEverything();
  github.state.settings['/actions/permissions'] = { enabled: false };
  const { apply, editor } = await openedOn(github);
  const allowed = field('actions.allowed_actions');

  expect(editor.whyNotReported(allowed)).toBe('GitHub reports it only while Actions is on');
  await editor.choose(field('actions.enabled'), true);
  expect(row(editor, 'actions.allowed_actions')?.reasonNotRead).toBeUndefined();
  await editor.choose(allowed, 'local_only');
  await apply.review();

  expect(changesIn(apply)).toHaveLength(1);
});

test('what can no longer be read stops nothing when no change is about it', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  github.fail('GET /repos/lunch/app/actions/variables', answered(403, 'Resource not accessible by integration'));
  github.state.rulesets.push(liveRuleset(8, 'Twice'), liveRuleset(9, 'Twice'));
  github.state.environments.push(liveEnvironment('theirs', { secrets: [{ name: 'KEY', updated_at }] }));
  github.fail(
    'GET /repos/lunch/app/environments/theirs/secrets',
    answered(403, 'Resource not accessible by integration'),
  );

  await apply.review();

  expect(changesIn(apply)).toEqual(['update repository settings']);
});

test('what was typed another way than GitHub answers is no conflict once it is written', async () => {
  const github = repositoryWithEverything();
  github.state.labels.push({ id: 1, default: false, name: 'bug', color: 'd73a4a', description: '' });
  const { apply, editor } = await openedOn(github);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, { ...main.entry, name: 'Main rules ' });
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, {
    ...production.entry,
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    branch_policies: [{ name: 'release/*' }],
  });
  const bug = entry(editor, 'labels', 'bug');
  await editor.changeEntry(bug, { ...bug.entry, name: 'defect', color: '#ABCDEF' });
  await editor.addEntry('labels', { name: 'idea ', color: '#00FF00' });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await apply.review();
  const last = apply.state.value.kind === 'reviewed' ? apply.state.value.plan.changes.at(-1) : undefined;
  github.fail(`${last?.request.method} ${last?.request.path}`, answered(500, 'Server Error'), 1);

  await apply.apply();

  expect(changesIn(apply)).toEqual([`${last?.action} ${last?.target}`]);
  await apply.backToEdits();
  expect(editor.problemsBlockingSave.value).toEqual([]);
  await apply.review();
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
});

test('a deletion waits for a yes when someone wrote the name in another case, and a renamed label stays renamed', async () => {
  const github = repositoryWithEverything();
  github.state.labels.push(
    { id: 1, default: false, name: 'bug', color: 'd73a4a', description: '' },
    { id: 2, default: false, name: 'docs', color: '0075ca', description: '' },
  );
  const { apply, editor } = await openedOn(github);
  await editor.takeOut(entry(editor, 'labels', 'bug'));
  const docs = entry(editor, 'labels', 'docs');
  await editor.changeEntry(docs, { ...docs.entry, name: 'words' });
  Object.assign(github.state.labels[0] ?? {}, { name: 'Bug' });
  Object.assign(github.state.labels[1] ?? {}, { description: 'Words' });

  await apply.review();

  expect(entry(editor, 'labels', 'Bug').applyProblem).toContain('changed on GitHub since you deleted it');
  await editor.keepEntry(entry(editor, 'labels', 'Bug'));
  await apply.review();
  await apply.apply();
  expect(github.state.labels).toMatchObject([{ id: 2, name: 'words', description: 'Words' }]);
});

test('a secret to replace that someone deleted is set as a new one', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  editor.setSecretToReplace({ name: 'NPM_TOKEN' }, true);
  editor.setSecretToReplace({ name: 'DEPLOY_KEY', environment: 'production' }, true);
  github.state.secrets.shift();
  github.state.environments[0]?.secrets?.shift();

  await apply.review();

  const state = apply.state.value;
  expect(
    state.kind === 'reviewed'
      ? state.secretGroups.flatMap(({ secrets }) => secrets.map(({ name, state: found }) => `${name} ${found}`))
      : [describeState(state)],
  ).toEqual(['DEPLOY_KEY missing', 'NPM_TOKEN missing']);
  expect(editor.secretsToReplace.value).toEqual([]);
});

test('self-review can be prevented only where there are reviewers', async () => {
  const { apply, editor } = await openedOn(repositoryWithEverything());

  await editor.addEntry('environments', { name: 'preview', prevent_self_review: true });

  expect(entry(editor, 'environments', 'preview').applyProblem).toContain("reviewers can't be added here");
  expect(apply.holdsInvalidEdits.value).toBe(true);
});

test('a new entry whose name someone else took first is kept over theirs, or reset', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.addEntry('labels', { name: 'idea', color: '00ff00' });
  github.state.labels.push({ id: 1, default: false, name: 'Idea', color: 'ffffff', description: 'Theirs' });

  await apply.review();

  expect(editor.problemsBlockingSave.value).toHaveLength(1);
  await editor.keepEntry(editor.entries.value.labels[0]!);
  expect(editor.problemsBlockingSave.value).toEqual([]);
  await apply.review();
  await apply.apply();
  expect(github.state.labels).toMatchObject([{ id: 1, name: 'idea', color: '00ff00', description: 'Theirs' }]);
});

function secretsAsked(apply: Apply): readonly string[] {
  const state = apply.state.value;
  return state.kind === 'reviewed'
    ? state.secretGroups.flatMap(({ secrets }) => secrets.map(({ name, state: found }) => `${name} ${found}`))
    : [describeState(state)];
}

test('only the secrets that an apply did set are done, whoever else set one meanwhile', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  editor.setSecretToReplace({ name: 'NPM_TOKEN' }, true);
  editor.setSecretToReplace({ name: 'OLD_KEY' }, true);
  await apply.review();
  apply.secretValues.type({ name: 'NPM_TOKEN' }, 'mine');
  apply.secretValues.type({ name: 'OLD_KEY' }, 'also mine');
  Object.assign(github.state.secrets.find(({ name }) => name === 'OLD_KEY') ?? {}, {
    updated_at: '2026-12-01T00:00:00Z',
  });

  await apply.apply();

  expect(secretsAsked(apply)).toEqual(['OLD_KEY set']);
  expect(apply.secretsToSet.value.map(({ name }) => name)).toEqual(['OLD_KEY']);
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
});

test('a new secret that someone else added first still gets the value typed here', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.addEntry('secrets', { name: 'FRESH' });
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, {
    ...production.entry,
    secrets: [{ name: 'DEPLOY_KEY' }, { name: 'LEGACY_TOKEN' }, { name: 'ADDED' }],
  });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await apply.review();
  apply.secretValues.type({ name: 'FRESH' }, 'one');
  apply.secretValues.type({ name: 'ADDED', environment: 'production' }, 'two');
  github.state.secrets.push({ name: 'FRESH', updated_at });
  github.state.environments[0]?.secrets?.push({ name: 'ADDED', updated_at });
  github.fail('DELETE /repos/lunch/app/environments/staging', answered(500, 'Server Error'), 1);

  await apply.apply();

  expect(secretsAsked(apply).toSorted()).toEqual(['ADDED set', 'FRESH set']);
  expect(apply.secretsToSet.value).toHaveLength(2);
  await apply.apply();
  expect(apply.state.value.kind).toBe('applied');
});

test('the edits open after an apply though they can no longer be read, so the one in the way can be undone', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  await editor.addEntry('labels', { name: 'idea', color: '00ff00' });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  await apply.review();
  github.fail('DELETE /repos/lunch/app/environments/staging', answered(500, 'Server Error'), 1);
  github.fail('GET /repos/lunch/app/labels', answered(403, 'Resource not accessible by integration'));
  Object.assign(github.state.repository, { has_wiki: false });

  await apply.apply();
  expect(describeState(apply.state.value)).toContain("can't be now");
  await apply.backToEdits();

  expect(apply.state.value.kind).toBe('editing');
  expect(apply.editError.value).toContain('these edits are from before the apply');
  expect(apply.editError.value).toContain("could be read when this apply started, and can't be now");
  await editor.resetEntry(entry(editor, 'labels', 'idea'));
  await apply.review();
  expect(changesIn(apply)).toEqual(['delete staging']);
});

test('a new ruleset stops the review while GitHub has two of its name', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.addEntry('rulesets', { name: 'New', target: 'branch', enforcement: 'active' });
  github.state.rulesets.push(liveRuleset(8, 'New'), liveRuleset(9, 'New'));

  await apply.review();

  expect(describeState(apply.state.value)).toContain("can't be now");
});

async function changedEverywhere(
  github: FakeGitHub,
): Promise<{ readonly apply: Apply; readonly editor: ProfileEditor }> {
  const opened = await openedOn(github);
  const { editor } = opened;
  await editor.choose(field('repository.has_wiki'), false);
  await editor.choose(field('repository.has_projects'), false);
  await editor.choose(field('merge.squash_merge_commit_title'), 'PR_TITLE');
  await editor.choose(field('pages.build_type'), 'workflow');
  await editor.choose(field('pages.https_enforced'), true);
  const main = entry(editor, 'rulesets', 'Protect main');
  await editor.changeEntry(main, {
    ...main.entry,
    name: 'Main',
    enforcement: 'disabled',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: ['refs/heads/release'] } },
    rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 1 } }],
  });
  await editor.takeOut(entry(editor, 'rulesets', 'Tags'));
  await editor.addEntry('rulesets', { name: 'New', target: 'branch', enforcement: 'active', rules: [] });
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, {
    ...production.entry,
    wait_timer: 0,
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    branch_policies: [{ name: 'main' }, { name: 'v*', type: 'tag' }],
    variables: [
      { name: 'ADDRESS', value: 'b', previous_name: 'API_URL' },
      { name: 'LOG_LEVEL', value: 'info' },
      { name: 'ADDED', value: '1' },
    ],
    secrets: [{ name: 'DEPLOY_KEY' }, { name: 'NEW_KEY' }],
  });
  editor.setSecretToReplace({ name: 'DEPLOY_KEY', environment: 'production' }, true);
  await editor.addEntry('environments', {
    name: 'preview',
    variables: [{ name: 'URL', value: 'y' }],
    secrets: [{ name: 'KEY' }],
  });
  await editor.takeOut(entry(editor, 'environments', 'staging'));
  const region = entry(editor, 'variables', 'REGION');
  await editor.changeEntry(region, { name: 'AREA', value: 'eu' });
  await editor.addEntry('variables', { name: 'MODE', value: 'x' });
  editor.setSecretToReplace({ name: 'NPM_TOKEN' }, true);
  await editor.takeOut(entry(editor, 'secrets', 'OLD_KEY'));
  await editor.addEntry('secrets', { name: 'FRESH' });
  const bug = entry(editor, 'labels', 'bug');
  await editor.changeEntry(bug, { ...bug.entry, name: 'defect', color: 'ffffff' });
  await editor.addEntry('labels', { name: 'idea', color: '00ff00' });
  return opened;
}

function reviewedChangeCount(apply: Apply): number {
  return apply.counts.value.changes + apply.secretsWithoutValue.value.length + apply.secretsToSet.value.length;
}

test('the edits count their changes as the review of them does', async () => {
  const github = repositoryWithEverything();
  github.state.labels.push({ id: 1, name: 'bug', color: 'd73a4a', description: null, default: true });
  const { apply, editor } = await changedEverywhere(github);
  const undo: readonly (() => Promise<void>)[] = [
    () => Promise.resolve(),
    ...(['rulesets', 'environments', 'variables', 'labels', 'secrets'] as const).map(
      (list) => () => editor.resetAllEntriesIn(list),
    ),
    async () => {
      await editor.reset(field('pages.build_type'));
      await editor.reset(field('pages.https_enforced'));
    },
    () => editor.reset(field('merge.squash_merge_commit_title')),
  ];
  const counts: [number, number][] = [];
  for (const step of undo) {
    await step();
    const before = editor.changeCount.value;
    await apply.review();
    expect([
      describeState(apply.state.value),
      ...editor.problemsBlockingSave.value.map(({ name, message }) => `${name}: ${message}`),
    ]).toEqual(['reviewed']);
    counts.push([before, reviewedChangeCount(apply)]);
    await apply.backToEdits();
  }

  expect(counts.map(([, reviewed]) => reviewed)).toEqual(counts.map(([edited]) => edited));
  expect(counts.at(-1)).toEqual([2, 2]);
});

test('a secret has to get its value or stay as it is before anything is applied', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  await editor.choose(field('repository.has_wiki'), false);
  editor.setSecretToReplace({ name: 'NPM_TOKEN' }, true);
  await editor.addEntry('secrets', { name: 'FRESH' });
  const staging = entry(editor, 'environments', 'staging');
  await editor.changeEntry(staging, { ...staging.entry, secrets: [{ name: 'KEY' }, { name: 'ADDED' }] });
  await apply.review();

  expect(apply.secretsWithoutValue.value.map(({ name }) => name).toSorted()).toEqual(['ADDED', 'FRESH', 'NPM_TOKEN']);
  expect(apply.canApply.value).toBe(false);
  await apply.leaveSecretAsItIs({ name: 'NPM_TOKEN' });
  await apply.leaveSecretAsItIs({ name: 'ADDED', environment: 'staging' });
  apply.secretValues.type({ name: 'FRESH' }, 'value');
  expect(apply.canApply.value).toBe(true);
  expect(editor.changeCount.value).toBe(2);

  await apply.reviewAgain();
  expect(reviewedChangeCount(apply)).toBe(2);
  await apply.apply();

  expect(describeState(apply.state.value)).toBe('applied');
  expect(github.state.secrets.map(({ name }) => name)).toEqual(['NPM_TOKEN', 'OLD_KEY', 'FRESH']);
  expect(github.state.secrets[0]).toMatchObject({ updated_at });
  expect(github.state.environments.find(({ name }) => name === 'staging')?.secrets).toHaveLength(1);
});

test('a secret that an apply set before it stopped is not asked for again', async () => {
  const github = repositoryWithEverything();
  const { apply, editor } = await openedOn(github);
  editor.setSecretToReplace({ name: 'NPM_TOKEN' }, true);
  editor.setSecretToReplace({ name: 'OLD_KEY' }, true);
  await apply.review();
  apply.secretValues.type({ name: 'NPM_TOKEN' }, 'one');
  apply.secretValues.type({ name: 'OLD_KEY' }, 'two');
  github.fail('PUT /repos/lunch/app/actions/secrets/OLD_KEY', answered(500, 'Server Error'), 1);

  await apply.apply();

  const asked = (): readonly string[] => {
    const state = apply.state.value;
    return state.kind === 'reviewed'
      ? state.secretGroups.flatMap(({ secrets }) => secrets.map(({ name }) => name))
      : [describeState(state)];
  };
  expect(asked()).toEqual(['OLD_KEY']);
  await apply.backToEdits();
  expect(editor.secretsToReplace.value).toEqual([{ name: 'OLD_KEY' }]);
  await apply.review();
  expect(asked()).toEqual(['OLD_KEY']);
});
