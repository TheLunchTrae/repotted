import { h, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { SecretNames } from '../../src/views/profile-editor/secret-names.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
import { opened } from '../support/profile-editor.js';

const token = `ghp_${'a1B2'.repeat(9)}`;

function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

async function drawn(text: string): Promise<{
  readonly editor: ProfileEditor;
  readonly body: FakeNode;
  readonly field: () => FakeNode;
  readonly press: (label: string) => Promise<void>;
  readonly type: (typed: string) => Promise<void>;
  readonly paste: (pasted: string) => Promise<void>;
}> {
  const editor = await opened({ 'web.yaml': text });
  vi.stubGlobal('reportError', (error: unknown) => {
    throw error;
  });
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(async () => {
    render(null, parent);
    await pageDrawn();
    vi.unstubAllGlobals();
  });
  render(h(SecretNames, { editor, goTo: undefined }), parent);
  const labeled = (label: string): FakeNode => {
    const [found] = body.all((element) => element.attributes.get('aria-label') === label);
    if (found === undefined) {
      throw new Error(`Nothing is labeled ${label}.`);
    }
    return found;
  };
  const field = (): FakeNode => labeled('Secret name');
  return {
    editor,
    body,
    field,
    press: async (label) => {
      labeled(label).fire('click');
      await pageDrawn();
    },
    type: async (typed) => {
      field().fire('input', { currentTarget: { value: typed } });
      await pageDrawn();
    },
    paste: async (pasted) => {
      field().fire('paste', {
        currentTarget: { value: '', selectionStart: 0, selectionEnd: 0 },
        clipboardData: { getData: () => pasted },
      });
      await pageDrawn();
    },
  };
}

function names(editor: ProfileEditor): readonly unknown[] {
  return editor.entries.value.secrets.map((row) => row.entry?.['name']);
}

test('Add and Enter put what is typed on the list and empty the field', async () => {
  const { editor, body, field, press, type } = await drawn('secrets: [{ name: NPM_TOKEN }]\n');
  await type('key');
  expect(names(editor)).toEqual(['NPM_TOKEN']);
  expect(body.text).toContain('Not on the list yet.');

  await press('Add secret name');
  await type('cert');
  field().fire('keydown', { key: 'Enter' });
  await pageDrawn();

  expect(names(editor)).toEqual(['NPM_TOKEN', 'KEY', 'CERT']);
  expect(field().attributes.get('value')).toBe('');
  expect(body.text).not.toContain('Not on the list yet.');
});

test('several names go on the list as they are pasted', async () => {
  const { editor, paste } = await drawn('{}\n');

  await paste('NPM_TOKEN\nAPPLE_CERT, KEY');

  expect(names(editor)).toEqual(['NPM_TOKEN', 'APPLE_CERT', 'KEY']);
});

test('a refused value is neither shown nor kept, and a refused name goes from the field with its problem', async () => {
  const { editor, body, field, press, type, paste } = await drawn('{}\n');
  await type(token);
  await press('Add secret name');

  expect(body.text).toContain('That looked like a GitHub token');
  expect(body.text).not.toContain(token);
  expect(field().attributes.get('value')).toBe('');
  expect(editor.dirty.value).toBe(false);

  await paste(token);
  expect(field().attributes.get('value')).toBe('');
  expect(body.text).toContain('That looked like a GitHub token');

  await type('MY-KEY');
  await press('Add secret name');
  expect(field().attributes.get('value')).toBe('MY-KEY');
  expect(body.text).toContain('letters, digits and underscores');
  await type('');
  expect(body.text).not.toContain('letters, digits and underscores');
  expect(names(editor)).toEqual([]);
});

test('Remove says that the secret stays on GitHub, and Put back takes it back', async () => {
  const { editor, body, press } = await drawn('secrets: [{ name: NPM_TOKEN }]\n');
  await press('Remove NPM_TOKEN');
  expect(body.text).toContain('Off the list. The secret stays on GitHub.');

  await press('Put back NPM_TOKEN');

  expect(names(editor)).toEqual(['NPM_TOKEN']);
  expect(editor.dirty.value).toBe(false);
});
