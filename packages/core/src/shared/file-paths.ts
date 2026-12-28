import path from 'node:path';

/** A path from a file's own folder with `/` between its parts, which names the same file on every system. */
export const relativePathPattern = /^(?!\/|[A-Za-z]:)[^\\]+$/u;

/** Or a whole path on a drive, since Windows has no relative path from one drive to another. */
export const relativeOrDrivePathPattern = /^(?:(?!\/|[A-Za-z]:)[^\\]+|[A-Za-z]:[/\\].+)$/u;

/** Windows reads two slashes of either kind at the start as another computer, or as a device. */
export function isNetworkPath(file: string): boolean {
  return /^[/\\]{2}/u.test(file);
}

/** The path from a folder to a file, as Repotted writes it. Only a file on another drive or network share keeps its whole path. */
export function pathFromFolder(folder: string, file: string): string {
  return path.relative(folder, file).split(path.sep).join('/');
}
