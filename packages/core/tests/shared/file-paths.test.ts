import { expect, test, vi } from 'vitest';

import { isNetworkPath } from '../../src/shared/file-paths.js';
import { fileToName, namedFile, pathToNamedFile } from '../../src/staging/staged.js';

// As on Windows, which has drives and network shares.
vi.mock(import('node:path'), async (original) => {
  const { win32 } = await original();
  return { ...win32, default: win32 };
});

const { raw } = String;

test('a staged apply on Windows names other files with forward slashes, and whole only on another drive', () => {
  const written = [
    pathToNamedFile(raw`C:\work\staged`, raw`C:\work\profiles\app.yaml`),
    pathToNamedFile(raw`C:\work\staged`, raw`D:\profiles\app.yaml`),
    pathToNamedFile(raw`\\files\team\staged`, raw`\\files\team\profiles\app.yaml`),
    pathToNamedFile(raw`\\files\team\staged`, raw`C:\profiles\app.yaml`),
  ];

  expect(written).toEqual([
    '../profiles/app.yaml',
    'D:/profiles/app.yaml',
    '../profiles/app.yaml',
    'C:/profiles/app.yaml',
  ]);
  for (const file of [...written, raw`D:\profiles\app.yaml`]) {
    expect(namedFile.safeParse(file).success).toBe(true);
  }
  expect(() => pathToNamedFile(raw`C:\work\staged`, raw`\\files\team\app.yaml`)).toThrow('is on a network share');
});

test('a file on a mapped drive goes by its drive, unless the folder is on the same share', () => {
  const realFile = raw`\\files\team\profiles\app.yaml`;
  const givenFile = raw`Z:\profiles\app.yaml`;

  expect(fileToName(raw`C:\work\staged`, realFile, givenFile)).toBe(givenFile);
  expect(fileToName(raw`\\files\team\staged`, realFile, givenFile)).toBe(realFile);
  expect(fileToName(raw`C:\work\staged`, raw`C:\real\app.yaml`, raw`C:\link\app.yaml`)).toBe(raw`C:\real\app.yaml`);
});

test('two slashes of either kind start a network path', () => {
  expect(['//files/team', raw`\\files\team`, raw`/\files\team`, raw`\\?\C:\app.yaml`].every(isNetworkPath)).toBe(true);
  expect(['app.yaml', '../app.yaml', '/profiles//app.yaml', raw`C:\app.yaml`].some(isNetworkPath)).toBe(false);
});
