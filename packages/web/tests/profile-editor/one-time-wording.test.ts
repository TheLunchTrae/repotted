import { h } from 'preact';
import { expect, test } from 'vitest';

import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { ProfileSettings } from '../../src/views/profile-editor/profile-editor.js';
import type { SharedDefinitions } from '../../src/views/profiles/shared-definitions.js';
import { draw, pageDrawn } from '../support/drawn-page.js';
import { field, opened, write } from '../support/profile-editor.js';

function drawEditor(editor: ProfileEditor) {
  return draw(
    h(ProfileSettings, {
      name: 'web',
      editor,
      saving: { save: () => editor.save(write), discardDraft: () => Promise.resolve(), onGitHub: false },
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
