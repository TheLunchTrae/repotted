import { expect, test } from 'vitest';

import { browserFolders } from '../../src/engine/local-folders.js';

interface FakeDirectory {
  readonly [name: string]: string | FakeDirectory;
}

function directoryHandle(name: string, entries: FakeDirectory): object {
  return {
    kind: 'directory',
    name,
    queryPermission: () => Promise.resolve('granted'),
    async *values() {
      for (const [entry, held] of Object.entries(entries)) {
        yield await Promise.resolve(
          typeof held === 'string'
            ? { kind: 'file', name: entry, getFile: () => Promise.resolve(new Blob([held])) }
            : directoryHandle(entry, held),
        );
      }
    },
  };
}

test('a folder on this computer lists its profiles alone, not hidden files, installed packages, or other kinds', async () => {
  const directory = directoryHandle('config', {
    'base.yaml': 'merge: {}\n',
    teams: { 'web.YML': 'labels: []\n', '.draft.yaml': 'x' },
    '.hidden.yaml': 'x',
    '.github': { 'dependabot.yml': 'x' },
    node_modules: { 'package.yaml': 'x' },
    'README.md': 'x',
  });
  const folders = browserFolders(
    () => {
      throw new Error('Picking a folder keeps nothing.');
    },
    () => () => Promise.resolve(directory),
    {},
  );

  const folder = await folders.pick();

  expect(await folder?.files()).toEqual(
    new Map([
      ['base.yaml', 'merge: {}\n'],
      ['teams/web.YML', 'labels: []\n'],
    ]),
  );
});
