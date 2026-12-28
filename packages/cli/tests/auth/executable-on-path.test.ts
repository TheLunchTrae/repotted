import { chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';

import { temporaryFolder } from '../../../core/tests/support/temporary-folder.js';
import { findExecutableOnPath } from '../../src/auth/executable-on-path.js';

function findOnWindows(env: NodeJS.ProcessEnv, ...files: string[]): Promise<string | undefined> {
  return findExecutableOnPath('gh', {
    env,
    platform: 'win32',
    isExecutable: (file) => Promise.resolve(files.includes(file)),
  });
}

test('on Windows, takes the first .com or .exe in an absolute folder', async () => {
  const env = { PATH: String.raw`;.;tools;C:tools;\tools;C:\scripts;"C:\Program Files\GitHub CLI";D:\bin` };
  const found = String.raw`C:\Program Files\GitHub CLI\gh.exe`;

  expect(
    await findOnWindows(
      env,
      'gh.exe',
      String.raw`tools\gh.exe`,
      String.raw`C:tools\gh.exe`,
      String.raw`\tools\gh.exe`,
      String.raw`C:\scripts\gh.cmd`,
      String.raw`C:\scripts\gh`,
      found,
      String.raw`D:\bin\gh.com`,
    ),
  ).toBe(found);
  expect(await findOnWindows(env, 'gh.exe', String.raw`C:\scripts\gh.cmd`)).toBeUndefined();
});

test('on Windows, reads the variable whatever its case', async () => {
  const file = String.raw`C:\bin\gh.exe`;

  expect(await findOnWindows({ Path: String.raw`C:\bin` }, file)).toBe(file);
  expect(await findOnWindows({}, file)).toBeUndefined();
});

test.skipIf(process.platform === 'win32')('elsewhere, takes the first executable file', async () => {
  const { directory, write } = await temporaryFolder();
  await mkdir(path.join(directory, 'folder/gh'), { recursive: true });
  await write('plain/gh', '');
  const file = await write('bin/gh', '');
  await chmod(file, 0o755);
  const folders = ['folder', 'plain', 'missing', 'bin'].map((name) => path.join(directory, name));

  expect(await findExecutableOnPath('gh', { env: { PATH: folders.join(':') } })).toBe(file);
  expect(
    await findExecutableOnPath('gh', { env: { PATH: ['', '.', path.relative('', path.dirname(file))].join(':') } }),
  ).toBeUndefined();
});
