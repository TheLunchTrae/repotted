import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

interface TemporaryFolder {
  /** A real path, because Repotted reports real paths and macOS links its temporary folder. */
  readonly directory: string;
  /** Answers the path of the file it wrote, whose folders it makes. */
  readonly write: (name: string, text: string) => Promise<string>;
}

/** Lasts for the whole test file, or for one test when `cleanUp` is `onTestFinished`. */
export async function temporaryFolder(
  cleanUp: (remove: () => Promise<void>) => void = afterAll,
): Promise<TemporaryFolder> {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-')));
  cleanUp(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    write: async (name, text) => {
      const file = path.join(directory, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      return file;
    },
  };
}
