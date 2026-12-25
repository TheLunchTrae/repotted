import { chmod, readdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';

import { replaceFile } from '../../src/shared/files.js';
import { temporaryFolder } from '../support/temporary-folder.js';

vi.mock(import('node:fs/promises'), async (original) => {
  const actual = await original();
  return { ...actual, rename: vi.fn(actual.rename) };
});

const { directory, write } = await temporaryFolder();

function busy(): Error {
  return Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
}

describe('replaceFile', () => {
  test('keeps the mode of the file it replaces and waits out a move Windows holds up', async () => {
    const file = await write('held.yaml', 'old\n');
    await chmod(file, 0o664);
    vi.mocked(rename).mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy());

    await replaceFile(file, 'new\n');

    expect(await readFile(file, 'utf8')).toBe('new\n');
    expect((await stat(file)).mode & 0o777).toBe(0o664);
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  test('keeps the old file and no temporary one when the move keeps failing', async () => {
    const file = await write('stuck.yaml', 'old\n');
    vi.mocked(rename).mockRejectedValue(busy());

    await expect(replaceFile(file, 'new\n')).rejects.toMatchObject({ code: 'EBUSY' });
    vi.mocked(rename).mockReset();

    expect(await readFile(file, 'utf8')).toBe('old\n');
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  test('lets two writes of one file run at once', async () => {
    const file = path.join(directory, 'twice.yaml');

    await Promise.all([replaceFile(file, 'one\n'), replaceFile(file, 'two\n')]);

    expect(['one\n', 'two\n']).toContain(await readFile(file, 'utf8'));
  });

  test('refuses to bring back a file deleted meanwhile when asked to replace only', async () => {
    const file = path.join(directory, 'gone.yaml');

    await expect(replaceFile(file, 'new\n', { create: false })).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await readdir(directory)).filter((name) => name.startsWith('.gone.yaml'))).toEqual([]);
  });
});
