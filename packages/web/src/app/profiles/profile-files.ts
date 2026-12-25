import { type Dirent, mkdir, readdir, writeFile } from '../../engine/files.js';
import { dirname, join } from '../../engine/path.js';

/**
 * The profiles under a folder, by path from it with `/` separators. Hidden
 * files and folders stay out, as in a sync, and so does anything named
 * `alsoLeftOut`.
 */
export async function profilePaths(folder: string, alsoLeftOut?: string, prefix = ''): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(join(folder, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.name.startsWith('.') || entry.name === alsoLeftOut) {
      continue;
    }
    if (entry.isDirectory()) {
      paths.push(...(await profilePaths(folder, alsoLeftOut, path)));
    } else if (/\.ya?ml$/iu.test(entry.name)) {
      paths.push(path);
    }
  }
  return paths;
}

export async function writeFileMakingFolder(
  file: string,
  content: Uint8Array | string,
  options?: { readonly flag: 'wx' },
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, options);
}

/** What a folder holds, or nothing for a folder that isn't there. */
export async function entriesIn(folder: string): Promise<Dirent[]> {
  return readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  });
}
