import type { OwnerType } from '@repotted/core';
import { h } from 'preact';
import { expect, test } from 'vitest';

import { stagedStore } from '../../src/app/apply/apply.js';
import type { EntryList } from '../../src/app/profile-editor/entry-edits.js';
import { Entries } from '../../src/views/profile-editor/entries.js';
import type { SharedDefinitions } from '../../src/views/profiles/shared-definitions.js';
import { draw, pageDrawn } from '../support/drawn-page.js';
import type { FakeNode } from '../support/fake-document.js';
import { entry, opened } from '../support/profile-editor.js';

async function formOf(
  owner: OwnerType,
  list: Exclude<EntryList, 'secrets'>,
  name: string,
  text: string,
  change: Readonly<Record<string, unknown>> = {},
): Promise<{ readonly body: FakeNode; readonly isSelected: (option: string) => boolean | undefined }> {
  const editor = await opened({ 'web.yaml': `apply_to: trae/site\n${text}` }, 'web.yaml', {
    ...stagedStore,
    ownerTypeOfRepositories: () => owner,
  });
  const row = entry(editor, list, name);
  if (Object.keys(change).length > 0) {
    await editor.changeEntry(row, { ...row.entry, ...change });
  }
  const { body } = draw(
    h(Entries, {
      editor,
      list,
      goTo: { list, rowKey: row.key, field: 'entry' },
      // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the libraries are read only for what is in them
      shared: { profiles: { definitions: { value: [] } } } as unknown as SharedDefinitions,
    }),
  );
  await pageDrawn();
  return {
    body,
    isSelected: (option) => {
      const [label] = body.all((node) => node.localName === 'label' && node.text === option);
      const [input] = label?.all((node) => node.localName === 'input') ?? [];
      return input === undefined
        ? undefined
        : input.attributes.has('checked') && input.attributes.get('checked') !== 'false';
    },
  };
}

const ruleset = (fields: string): string => `rulesets: [{ name: Main, ${fields} }]\n`;
const policy = (enforcement: string): string =>
  `actions_policies: [{ name: Main, enforcement: ${enforcement}, rules: [{ type: restrict_action_events, parameters: { allowed_events: [push] } }] }]\n`;

test('a ruleset for a personal repository offers pushes and Evaluate only when it already has them', async () => {
  const plain = await formOf('user', 'rulesets', 'Main', ruleset('target: branch, enforcement: active'));
  expect(plain.isSelected('Branches')).toBe(true);
  expect(plain.isSelected('Pushes')).toBeUndefined();
  expect(plain.isSelected('Evaluate')).toBeUndefined();
  expect(plain.body.text).not.toContain('GitHub Enterprise');

  const imported = await formOf('user', 'rulesets', 'Main', ruleset('target: push, enforcement: evaluate'));
  expect(imported.isSelected('Pushes')).toBe(true);
  expect(imported.isSelected('Evaluate')).toBe(true);
  expect(imported.body.text).toContain('requires GitHub Enterprise');

  const changedSince = await formOf('user', 'rulesets', 'Main', ruleset('target: push, enforcement: evaluate'), {
    target: 'branch',
    enforcement: 'active',
  });
  expect(changedSince.isSelected('Pushes')).toBe(false);
  expect(changedSince.isSelected('Evaluate')).toBe(false);

  const organization = await formOf('organization', 'rulesets', 'Main', ruleset('target: branch'));
  expect(organization.isSelected('Pushes')).toBe(false);
  expect(organization.isSelected('Evaluate')).toBe(false);
});

test('an Actions policy for a personal repository offers Evaluate only when it already has it', async () => {
  const plain = await formOf('user', 'actions_policies', 'Main', policy('active'));
  expect(plain.isSelected('Active')).toBe(true);
  expect(plain.isSelected('Evaluate')).toBeUndefined();
  expect(plain.body.text).not.toContain('GitHub Enterprise');

  expect((await formOf('user', 'actions_policies', 'Main', policy('evaluate'))).isSelected('Evaluate')).toBe(true);
  expect((await formOf('organization', 'actions_policies', 'Main', policy('active'))).isSelected('Evaluate')).toBe(
    false,
  );
});

test('the reviewers of an environment are people alone in a personal repository', async () => {
  const environment = 'environments: [{ name: production }]\n';
  const personal = await formOf('user', 'environments', 'production', environment);
  expect(personal.body.text).toContain('Up to six people, and one approval is enough.');

  const organization = await formOf('organization', 'environments', 'production', environment);
  expect(organization.body.text).toContain('Up to six people or teams, and one approval is enough.');
});
