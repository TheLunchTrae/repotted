import { fromBase64, type GitHub, GitHubError, parseRepo, readBlob, repoPath, toBase64 } from '@repotted/core';
import * as z from 'zod/mini';

export interface RepositoryFile {
  readonly sha: string;
  readonly text: string;
}

const contents = z.object({ sha: z.string(), content: z.string(), encoding: z.string() });

function contentsPath(repository: string, file: string): string {
  const encodedFile = file.split('/').map(encodeURIComponent).join('/');
  return `${repoPath(parseRepo(repository))}/contents/${encodedFile}`;
}

/** Undefined when `commit`, or else the default branch, has no such file. */
export async function readRepositoryFile(
  github: GitHub,
  repository: string,
  file: string,
  commit?: string,
): Promise<RepositoryFile | undefined> {
  let answer: unknown;
  try {
    const query = commit === undefined ? '' : `?ref=${encodeURIComponent(commit)}`;
    answer = await github.request('GET', `${contentsPath(repository, file)}${query}`);
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
  const found = contents.parse(answer);
  // For a file over 1 MB GitHub sends no content, and "none" as its encoding.
  const content =
    found.encoding === 'base64' ? fromBase64(found.content) : await readBlob(github, parseRepo(repository), found.sha);
  return { sha: found.sha, text: new TextDecoder().decode(content) };
}

/**
 * Commits the file to the default branch. `sha` is the blob it replaces, or
 * undefined for a new file; GitHub answers 409 or 422 when that is no longer so.
 */
export async function writeRepositoryFile(
  github: GitHub,
  repository: string,
  file: string,
  change: { readonly text: string; readonly sha: string | undefined; readonly message: string },
): Promise<void> {
  await github.request('PUT', contentsPath(repository, file), {
    message: change.message,
    content: toBase64(new TextEncoder().encode(change.text)),
    ...(change.sha === undefined ? {} : { sha: change.sha }),
  });
}
