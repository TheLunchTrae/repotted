import { readFile, stat } from 'node:fs/promises';

import { visibleText } from '../shared/visible-text.js';
import { ProfileError } from './profile-error.js';

const largestProfileFileBytes = 1024 * 1024;

export function isTooLarge(bytes: number): boolean {
  return bytes > largestProfileFileBytes;
}

export function profileSizeProblem(source: string, bytes: number): string | undefined {
  return isTooLarge(bytes) ? `${visibleText(source)} is larger than 1 MB, the most a profile file can hold` : undefined;
}

function assertProfileSize(source: string, bytes: number): void {
  const problem = profileSizeProblem(source, bytes);
  if (problem !== undefined) {
    throw new ProfileError(problem);
  }
}

export function assertProfileTextSize(source: string, text: string): void {
  assertProfileSize(source, new TextEncoder().encode(text).byteLength);
}

/** Reads nothing of a file that is too large, or of a device, which has no size and may never end. */
export async function readProfileFile(file: string): Promise<string> {
  const found = await stat(file);
  if (!found.isFile()) {
    throw new Error(`${file} is not a regular file`);
  }
  assertProfileSize(file, found.size);
  return readFile(file, 'utf8');
}
