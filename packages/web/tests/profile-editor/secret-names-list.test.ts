import { h, type JSX, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import type { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { writeFile } from '../../src/engine/files.js';
import { EnvironmentSecrets, SecretNames } from '../../src/views/profile-editor/secret-names.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
import { entry, opened, write } from '../support/profile-editor.js';

const token = `ghp_${'a1B2'.repeat(9)}`;

function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

function secretsOfProfile(editor: ProfileEditor): JSX.Element {
  return h(SecretNames, { editor, goTo: undefined });
}

function SecretsOfQa({ editor }: { readonly editor: ProfileEditor }): JSX.Element {
  const row = entry(editor, 'environments', 'qa');
  return h(EnvironmentSecrets, { editor, row, entry: row.entry ?? {} });
}

async function drawn(
  text: string,
  draw: (editor: ProfileEditor) => JSX.Element = secretsOfProfile,
): Promise<{
  readonly editor: ProfileEditor;
  readonly body: FakeNode;
  readonly field: () => FakeNode;
  readonly press: (label: string) => Promise<void>;
  readonly type: (typed: string) => Promise<void>;
  readonly paste: (pasted: string, before?: string) => Promise<void>;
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
  render(draw(editor), parent);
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
    paste: async (pasted, before = '') => {
      field().fire('paste', {
        currentTarget: { value: before, selectionStart: before.length, selectionEnd: before.length },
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

  expect(body.text).toContain('That looked like a GitHub token');
  expect(body.text).not.toContain(token);
  expect(field().attributes.get('value')).toBe('');
  expect(editor.dirty.value).toBe(false);

  await type('');
  await paste(token, 'API_KEY_');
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

test.each(['applies', 'draft'] as const)('a save that %s adds what is typed first', async (mode) => {
  const { editor, field, type } = await drawn('secrets: [{ name: NPM_TOKEN }]\n');
  await type('key');
  expect([editor.canSave.value, editor.canSaveAsDraft.value]).toEqual([true, true]);

  await editor.save(write, mode);
  await pageDrawn();

  expect(names(editor)).toEqual(['NPM_TOKEN', 'KEY']);
  expect(editor.dirty.value).toBe(false);
  expect(field().attributes.get('value')).toBe('');
});

test('a preview shows what is typed too, since a save adds it', async () => {
  const { editor, type } = await drawn('{}\n');
  await type('key');

  await editor.openPreview();

  expect(editor.preview.value?.lines).toContainEqual({ kind: 'added', text: '  - name: KEY' });
});

test('what is typed and is no name holds a save back, with why under the field, until it is put right', async () => {
  const { editor, body, type } = await drawn('secrets: [{ name: NPM_TOKEN }]\n');
  await type('KEY MY-KEY');

  expect(body.text).toContain("The 2nd name can't be used, so none are added.");
  expect([editor.canSave.value, editor.canSaveAsDraft.value, editor.canSaveNewFile.value]).toEqual([
    false,
    false,
    false,
  ]);
  expect(editor.problemCountByTab.value.get('secrets')).toBe(1);
  await editor.save(write);
  expect(names(editor)).toEqual(['NPM_TOKEN']);

  await type('KEY');
  expect(editor.problemsBlockingSave.value).toEqual([]);
  expect(editor.canSave.value).toBe(true);
});

test('Reset clears what is typed, and a name on the list already is nothing to save', async () => {
  const { editor, field, type } = await drawn('secrets: [{ name: NPM_TOKEN }]\n');
  await type('npm_token');
  expect(editor.dirty.value).toBe(false);
  await type('MY-KEY');
  expect(editor.dirty.value).toBe(true);

  await editor.resetAll();
  await pageDrawn();

  expect(editor.dirty.value).toBe(false);
  expect(field().attributes.get('value')).toBe('');
});

test("a save adds what is typed among an environment's secrets, with its other changes", async () => {
  const { editor, type } = await drawn('environments: [{ name: qa }]\n', (shown) => h(SecretsOfQa, { editor: shown }));
  await type('key');
  await editor.changeEntry(entry(editor, 'environments', 'qa'), { name: 'qa', wait_timer: 5 });
  await pageDrawn();

  await editor.save(write);

  expect(entry(editor, 'environments', 'qa').entry).toEqual({
    name: 'qa',
    wait_timer: 5,
    secrets: [{ name: 'KEY' }],
  });
  expect(editor.dirty.value).toBe(false);
});

test('Remove gives the keyboard to the next Remove, and the last one to Add', async () => {
  const { press } = await drawn('environments: [{ name: qa, secrets: [{ name: ONE }, { name: TWO }] }]\n', (shown) =>
    h(SecretsOfQa, { editor: shown }),
  );
  const focused = (): string | undefined => {
    const { activeElement } = document;
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the stubbed page has only fake elements
    return (activeElement as unknown as FakeNode | null)?.attributes.get('aria-label');
  };
  await press('Remove ONE');
  expect(focused()).toBe('Remove TWO');

  await press('Remove TWO');
  expect(focused()).toBe('Add secret name');
});

test('a name removed elsewhere since it was put back can be kept or reset', async () => {
  const text = 'secrets: [{ name: NPM_TOKEN }, { name: KEY }]\n';
  const { editor, body, press } = await drawn(`${text}drafts: { unset: [secrets/KEY] }\n`);
  await press('Put back KEY');
  await writeFile(editor.file, 'secrets: [{ name: NPM_TOKEN }]\n');
  await editor.load();
  await pageDrawn();
  expect(body.text).toContain('Keep yours to add it again, or reset it.');
  expect(body.all((element) => element.attributes.get('aria-label') === 'Reset KEY')).toHaveLength(1);

  await press('Keep mine KEY');

  expect(names(editor)).toEqual(['NPM_TOKEN', 'KEY']);
  expect(editor.problemsBlockingSave.value).toEqual([]);
});
