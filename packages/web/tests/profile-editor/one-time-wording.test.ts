import { h } from 'preact';
import { expect, test } from 'vitest';

import { stagedStore } from '../../src/app/apply/apply.js';
import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { ProfileSettings } from '../../src/views/profile-editor/profile-editor.js';
import type { SharedDefinitions } from '../../src/views/profiles/shared-definitions.js';
import { draw, pageDrawn } from '../support/drawn-page.js';
import { entry, field, opened, write } from '../support/profile-editor.js';

function drawEditor(editor: ProfileEditor) {
  return draw(
    h(ProfileSettings, {
      name: 'web',
      editor,
      saving: {
        save: () => editor.save(write),
        discardDraft: () => Promise.resolve(),
        onGitHub: false,
        ...(editor.changesOneApply && {
          primaryActionInsteadOfSave: h('button', { type: 'button' }, 'Review changes'),
        }),
      },
      // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the libraries are read only for what is in them
      sharedDefinitions: { profiles: { definitions: { value: [] } } } as unknown as SharedDefinitions,
    }),
  );
}

test.each([
  ['a profile', 'repository: { has_wiki: false }\n', ['All', 'Managed', 'Not saved yet']],
  [
    'a profile with a draft',
    'repository: { has_wiki: false }\ndrafts: { repository: { has_wiki: true } }\n',
    ['All', 'Managed', 'Not saved yet', 'Drafts'],
  ],
  ['a one-time apply', 'apply_to: lunch/app\nrepository: { has_wiki: false }\n', ['All', 'Changed']],
])('the settings of %s are filtered by one choice at a time', async (_of, text, choices) => {
  const editor = await opened({ 'web.yaml': text });
  const { labeled } = drawEditor(editor);

  const shown = (): { readonly name: string; readonly checked: string | undefined }[] =>
    (labeled('Show')?.all(({ localName }) => localName === 'label') ?? []).map((label) => ({
      name: label.text,
      checked: label.all(({ localName }) => localName === 'input')[0]?.attributes.get('checked'),
    }));

  expect(labeled('Show')?.attributes.get('role')).toBe('radiogroup');
  expect(shown().map(({ name }) => name)).toEqual(choices);
  labeled('Show')
    ?.all(({ localName }) => localName === 'input')[1]
    ?.fire('change');
  await pageDrawn();
  expect(
    shown()
      .filter(({ checked }) => checked === 'true')
      .map(({ name }) => name),
  ).toEqual([choices[1]]);
});

test('a one-time apply says what it changes, and nothing about managing or saving', async () => {
  const editor = await opened({
    'base.yaml': 'repository: { has_projects: true }\n',
    'web.yaml': 'apply_to: lunch/app\nextends: base.yaml\nrepository: { has_wiki: false }\n',
  });
  await editor.set(field('repository.has_issues'), true);

  const { body } = drawEditor(editor);

  expect(body.text.match(/Changed in this apply\./gu)).toHaveLength(2);
  expect(body.text).toContain('From base.yaml.');
  expect(body.text).toContain('Not changed: GitHub keeps what it has.');
  expect(body.text).toContain('Nothing is written to GitHub until you review and apply.');
  expect(body.text).not.toMatch(/managed|saved|saving/iu);
});

const everyKindOfEntry = `apply_to: lunch/app
rulesets:
  - name: Main
    target: branch
    enforcement: active
    conditions: { ref_name: { include: [~DEFAULT_BRANCH], exclude: [] } }
  - name: Gone
    target: branch
    absent: true
actions_policies:
  - name: Lockdown
    enforcement: active
    rules: [{ type: restrict_action_events, parameters: { allowed_events: [push] } }]
environments:
  - name: production
    variables: [{ name: STAGE, value: live }]
    secrets: [{ name: DEPLOY_KEY }]
labels: [{ name: bug }]
variables: [{ name: REGION, value: us }]
secrets: [{ name: NPM_TOKEN }]
`;

/** What every tab shows, and every entry that opens from one. */
async function everythingSaidBy(editor: ProfileEditor): Promise<readonly string[]> {
  const { body } = drawEditor(editor);
  const tabs = () => body.all((node) => node.attributes.get('role') === 'tab');
  const spoken: string[] = [];
  const listen = (): void => {
    spoken.push(
      body.text,
      ...body
        .all(({ attributes }) => attributes.has('aria-label'))
        .map(({ attributes }) => attributes.get('aria-label') ?? ''),
    );
  };
  for (const index of tabs().keys()) {
    const entryButtons = () =>
      body.all(({ localName, attributes }) => localName === 'button' && attributes.get('class') === 'row');
    tabs()[index]?.fire('click');
    await pageDrawn();
    listen();
    for (const entryIndex of entryButtons().keys()) {
      entryButtons()[entryIndex]?.fire('click');
      await pageDrawn();
      listen();
      tabs()[index]?.fire('click');
      await pageDrawn();
    }
  }
  expect(tabs()).toHaveLength(11);
  return spoken;
}

test('no tab or entry of a one-time apply speaks of a profile, managing, or saving', async () => {
  const spoken = await everythingSaidBy(await opened({ 'web.yaml': everyKindOfEntry }));

  expect(spoken.join(' ')).toContain('Review changes');
  expect(
    spoken.flatMap(
      (text) => text.match(/.{0,60}\b(?:profile|manage|save\b|saved|saving|not set here).{0,40}/giu) ?? [],
    ),
  ).toEqual([]);
});

test('the problems of a one-time apply speak of no profile and no save', async () => {
  const editor = await opened({ 'web.yaml': everyKindOfEntry });
  const main = entry(editor, 'rulesets', 'Main');
  await editor.changeEntry(main, { ...main.entry, name: 'Main: Merge rules' });
  await editor.addEntry('rulesets', { ...main.entry });
  const region = entry(editor, 'variables', 'REGION');
  await editor.changeEntry(region, { name: 'REGION', value: `ghp_${'a1B2'.repeat(9)}` });

  const problems = [...editor.entries.value.rulesets, ...editor.entries.value.variables].flatMap(
    ({ applyProblem }) => applyProblem ?? [],
  );
  expect(problems).toHaveLength(2);
  expect(problems.join(' ')).not.toMatch(/profile|save/iu);
});

test('over what a repository has, nothing is left to GitHub or to each repository', async () => {
  const existing = `apply_to: lunch/app
pages: { build_type: workflow }
rulesets:
  - name: Main
    target: branch
    enforcement: active
    bypass_actors: [{ actor_id: 5, actor_type: RepositoryRole, bypass_mode: always }]
    conditions: { ref_name: { include: [~DEFAULT_BRANCH], exclude: [] } }
    rules: [{ type: deletion }, { type: pull_request, parameters: { required_approving_review_count: 1 } }]
actions_policies:
  - name: Lockdown
    enforcement: active
    conditions: { workflow_path: { include: [~ALL], exclude: [] } }
    rules: [{ type: restrict_action_events, parameters: { allowed_events: [push] } }]
environments:
  - name: production
    wait_timer: 0
    reviewers: []
    prevent_self_review: false
    can_admins_bypass: true
    deployment_branch_policy: null
    variables: [{ name: STAGE, value: live }]
    secrets: [{ name: DEPLOY_KEY }]
labels: [{ name: bug, color: d73a4a, description: '' }]
variables: [{ name: REGION, value: us }]
secrets: [{ name: NPM_TOKEN }]
`;
  const editor = await opened({ 'existing.yaml': existing }, 'existing.yaml', {
    ...stagedStore,
    startsFromGitHub: true,
  });
  expect(editor.loadError.value).toBeUndefined();
  const spoken = await everythingSaidBy(editor);

  expect(spoken.join(' ')).toContain('As it is on GitHub.');
  expect(
    spoken.flatMap(
      (text) =>
        text.match(
          /.{0,60}\b(?:profile|manage|save\b|saved|saving|not set here|taken? out|not changed|each repositor|to GitHub\b).{0,40}/giu,
        ) ?? [],
    ),
  ).toEqual([]);
});

test('a change that is taken back is no change, before a review and after one', async () => {
  const editor = await opened({
    'web.yaml': 'apply_to: lunch/app\nrepository: { has_wiki: false }\nlabels: [{ name: bug }]\n',
  });
  const { body } = drawEditor(editor);
  const status = () => (body.text.includes('Nothing is changed yet.') ? 'nothing' : 'something');
  expect(status()).toBe('something');

  await editor.set(field('repository.has_wiki'), undefined);
  const [bug] = editor.entries.value.labels;
  await editor.takeOut(bug!);
  await pageDrawn();

  expect(status()).toBe('nothing');
  expect(editor.entries.value.labels.map((row) => editor.isEntryChanged(row))).toEqual([false]);
});
