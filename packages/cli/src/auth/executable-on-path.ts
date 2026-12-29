import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';

// Windows runs a .cmd or .bat file only through a shell, which Repotted never starts.
const windowsExtensions = ['.com', '.exe'];

// Node calls \bin absolute too, but that is on whichever drive is the current one.
const namesDriveOrShare = /^(?:[a-z]:[/\\]|[/\\]{2})/iu;

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

function foldersOnPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  if (platform !== 'win32') {
    return (env['PATH'] ?? '').split(path.posix.delimiter).filter((folder) => path.posix.isAbsolute(folder));
  }
  // process.env answers to any case of a name, but a copy of it only to the one Windows gave, often Path.
  const name = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  return (env[name] ?? '')
    .replaceAll('"', '')
    .split(path.win32.delimiter)
    .filter((folder) => namesDriveOrShare.test(folder));
}

export interface ExecutableSearch {
  readonly env: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly isExecutable?: (file: string) => Promise<boolean>;
}

/** The whole path of the first match in the absolute folders on PATH, so the current folder makes no difference on any system. */
export async function findExecutableOnPath(
  name: string,
  { env, platform = process.platform, isExecutable = isExecutableFile }: ExecutableSearch,
): Promise<string | undefined> {
  const { join } = platform === 'win32' ? path.win32 : path.posix;
  const fileNames = platform === 'win32' ? windowsExtensions.map((extension) => `${name}${extension}`) : [name];
  for (const folder of foldersOnPath(env, platform)) {
    for (const fileName of fileNames) {
      const file = join(folder, fileName);
      if (await isExecutable(file)) {
        return file;
      }
    }
  }
  return undefined;
}
