import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { afterAll } from 'vitest';

const run = promisify(execFile);

/** A Git folder of its own for a script to check. `check` adds the files and answers the lines of what it reports. */
export async function checkedFolder(scriptName) {
  const script = path.join(import.meta.dirname, '..', scriptName);
  // A real path: on macOS the temp folder is a symlink, and the child's cwd() is the real path it names files relative to.
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-check-')));
  afterAll(() => rm(directory, { recursive: true, force: true }));
  const git = (...args) => run('git', args, { cwd: directory });
  await git('init', '--quiet');

  return {
    directory,
    git,
    async check(files) {
      for (const [name, text] of Object.entries(files)) {
        await mkdir(path.join(directory, path.dirname(name)), { recursive: true });
        await writeFile(path.join(directory, name), text);
      }
      try {
        await run(execPath, [script], { cwd: directory });
        return [];
      } catch (error) {
        return error.stderr.trim().split('\n');
      }
    },
  };
}
