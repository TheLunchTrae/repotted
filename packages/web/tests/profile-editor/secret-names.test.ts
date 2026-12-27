import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { readFile } from '../../src/engine/files.js';
import { entry, opened, write } from '../support/profile-editor.js';

test('a save keeps the names of secrets, which the editor does not show yet', async () => {
  const editor = await opened({
    'web.yaml':
      'secrets: [{ name: NPM_TOKEN }, { name: LATER, draft: true }]\nenvironments: [{ name: qa, secrets: [{ name: KEY }] }]\n',
  });
  const qa = entry(editor, 'environments', 'qa');
  await editor.changeEntry(qa, { ...qa.entry, wait_timer: 5 });

  await editor.save(write);

  expect(parse(await readFile(editor.file, 'utf8'))).toEqual({
    secrets: [{ name: 'NPM_TOKEN' }, { name: 'LATER', draft: true }],
    environments: [{ name: 'qa', secrets: [{ name: 'KEY' }], wait_timer: 5 }],
  });
});

test("a secret with a value is a problem that doesn't repeat it, and taking it out keeps the other names", async () => {
  const pasted = 'made-up-value-0123';
  const editor = await opened({
    'web.yaml': `secrets: [{ name: NPM_TOKEN }, { name: KEY, value: ${pasted} }, { name: OTHER }]\n`,
  });
  const [problem] = editor.configurationProblems.value;
  if (problem === undefined) {
    throw new Error('The value was accepted');
  }
  expect(problem).toMatchObject({ path: ['secrets', 1] });
  expect(problem.message).toContain('never its value');
  expect(editor.problemsBlockingSave.value.map(({ message }) => message).join()).not.toContain(pasted);

  await editor.removeInvalidConfiguration(problem);
  await editor.save(write);

  expect(parse(await readFile(editor.file, 'utf8'))).toEqual({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'OTHER' }] });
});
