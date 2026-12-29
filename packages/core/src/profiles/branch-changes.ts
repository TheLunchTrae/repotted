import { z } from 'zod';

import { type GitHub, GitHubError, parseRepo, type RepoRef, repoPath } from '../github/client.js';
import { isProfilePath, readBlobs, repositoryFolder, SyncError } from './sync.js';

type ProfileChange<Contents> =
  | ({ readonly status: 'added' | 'modified'; readonly profilePath: string } & Contents)
  | { readonly status: 'removed'; readonly profilePath: string }
  | ({ readonly status: 'renamed'; readonly profilePath: string; readonly previousProfilePath: string } & Contents);

export type BranchProfileChange = ProfileChange<{ readonly content: Uint8Array }>;

export interface BranchChanges {
  readonly path: string;
  readonly defaultBranch: string;
  readonly defaultBranchCommit: string;
  readonly branchCommit: string;
  /** Where the branch left the default branch, which its changes are counted from. */
  readonly mergeBaseCommit: string;
  readonly commitsBehindDefaultBranch: number;
  readonly changedFilesTruncated: boolean;
  readonly changedProfiles: readonly BranchProfileChange[];
  readonly otherChangedFiles: readonly string[];
}

export interface BranchOptions {
  readonly repository: string;
  readonly path?: string;
}

const comparisonFileListLimit = 300;

const repositoryInfo = z.looseObject({ default_branch: z.string() });
const comparison = z.looseObject({
  behind_by: z.number(),
  base_commit: z.looseObject({ sha: z.string() }),
  merge_base_commit: z.looseObject({ sha: z.string() }),
  files: z
    .array(
      z.looseObject({
        filename: z.string(),
        status: z.string(),
        sha: z
          .string()
          .nullish()
          .transform((value) => value ?? undefined),
        previous_filename: z
          .string()
          .nullish()
          .transform((value) => value ?? undefined),
      }),
    )
    .default([]),
});
const headInfo = z.looseObject({ object: z.looseObject({ sha: z.string() }) });
const branchList = z.array(z.looseObject({ name: z.string() }));

function encodeBranchKeepingSlashes(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

/** Git refuses a part that is empty or starts with a dot, and a `.` or `..` part would move the request to another path. */
function isBranchName(branch: string): boolean {
  return branch.split('/').every((part) => part !== '' && !part.startsWith('.'));
}

function explainRefusedRead(error: unknown, repository: string, branch: string | undefined): unknown {
  if (!(error instanceof GitHubError) || error.rateLimited) {
    return error;
  }
  if (error.status === 404 && branch !== undefined) {
    return new SyncError(`${repository} has no branch named ${branch}, or Repotted cannot read it.`, { cause: error });
  }
  if (error.status === 403 || error.status === 404) {
    return new SyncError(
      `Repotted cannot read ${repository}: ${error.message.split('\n')[0] ?? error.message}. The Repotted App must be installed on it, with the Contents permission.`,
      { cause: error },
    );
  }
  return error;
}

async function readDefaultBranch(github: GitHub, repo: RepoRef, repository: string): Promise<string> {
  try {
    return repositoryInfo.parse(await github.request('GET', repoPath(repo))).default_branch;
  } catch (error) {
    throw explainRefusedRead(error, repository, undefined);
  }
}

export async function listBranches(
  github: GitHub,
  repository: string,
): Promise<{
  readonly defaultBranch: string;
  readonly branches: readonly string[];
  readonly moreBranchesThanListed: boolean;
}> {
  const repo = parseRepo(repository);
  const defaultBranch = await readDefaultBranch(github, repo, repository);
  let listed: { name: string }[];
  try {
    listed = branchList.parse(await github.request('GET', `${repoPath(repo)}/branches?per_page=100`));
  } catch (error) {
    throw explainRefusedRead(error, repository, undefined);
  }
  return {
    defaultBranch,
    branches: listed.map((item) => item.name).filter((name) => name !== defaultBranch),
    moreBranchesThanListed: listed.length >= 100,
  };
}

function pathRelativeToFolder(file: string, folder: string): string | undefined {
  if (folder === '') {
    return file;
  }
  return file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : undefined;
}

/** Only changes made on the branch count: what the default branch changed since is left out, as in a pull request's diff. */
export async function readBranchChanges(
  github: GitHub,
  branch: string,
  options: BranchOptions,
): Promise<BranchChanges> {
  if (!isBranchName(branch)) {
    throw new SyncError(`${branch} is not a branch name.`);
  }
  const repo = parseRepo(options.repository);
  const folder = repositoryFolder(options.path);
  const defaultBranch = await readDefaultBranch(github, repo, options.repository);
  if (branch === defaultBranch) {
    throw new SyncError(`${branch} is the default branch of ${options.repository}, which the profiles come from.`);
  }
  let branchCommit: string;
  try {
    // The singular endpoint matches the name exactly, where the plural one lists every branch it starts.
    branchCommit = headInfo.parse(
      await github.request('GET', `${repoPath(repo)}/git/ref/heads/${encodeBranchKeepingSlashes(branch)}`),
    ).object.sha;
  } catch (error) {
    throw explainRefusedRead(error, options.repository, branch);
  }
  let compared: z.infer<typeof comparison>;
  try {
    // Files are listed on the first page whatever its size, so one commit a page keeps the answer small.
    compared = comparison.parse(
      await github.request(
        'GET',
        `${repoPath(repo)}/compare/${encodeBranchKeepingSlashes(defaultBranch)}...${encodeURIComponent(branchCommit)}?per_page=1`,
      ),
    );
  } catch (error) {
    // The branch exists, so a 404 here means it shares no history with the default branch.
    if (error instanceof GitHubError && error.status === 404) {
      throw new SyncError(
        `${branch} shares no history with ${defaultBranch} in ${options.repository}, so it can't be compared.`,
        {
          cause: error,
        },
      );
    }
    throw explainRefusedRead(error, options.repository, undefined);
  }
  const changesAwaitingContent: ProfileChange<{ readonly sha: string }>[] = [];
  const otherChangedFiles: string[] = [];
  for (const entry of compared.files) {
    const file = pathRelativeToFolder(entry.filename, folder);
    const was =
      entry.previous_filename === undefined ? undefined : pathRelativeToFolder(entry.previous_filename, folder);
    const profile = file !== undefined && isProfilePath(file) ? file : undefined;
    const wasProfile = was !== undefined && isProfilePath(was) ? was : undefined;
    if (file !== undefined && profile === undefined) {
      otherChangedFiles.push(file);
    }
    if (entry.status === 'renamed' && was !== undefined && wasProfile === undefined) {
      otherChangedFiles.push(was);
    }
    if (entry.status === 'unchanged') {
      continue;
    }
    if (entry.status === 'renamed' && wasProfile !== undefined) {
      changesAwaitingContent.push(
        profile !== undefined && entry.sha !== undefined
          ? { status: 'renamed', profilePath: profile, previousProfilePath: wasProfile, sha: entry.sha }
          : // Moved out of the profiles, or to a name a profile can't have, it is gone from them.
            { status: 'removed', profilePath: wasProfile },
      );
      continue;
    }
    if (profile === undefined) {
      continue;
    }
    if (entry.status === 'removed') {
      changesAwaitingContent.push({ status: 'removed', profilePath: profile });
    } else if (entry.sha !== undefined) {
      // A copy, or a file moved in from outside the profiles, is new to them.
      const status = entry.status === 'modified' || entry.status === 'changed' ? 'modified' : 'added';
      changesAwaitingContent.push({ status, profilePath: profile, sha: entry.sha });
    }
  }
  const changedProfiles: BranchProfileChange[] = [];
  const toRead = changesAwaitingContent.flatMap((change, position) => {
    if (change.status === 'removed') {
      changedProfiles[position] = change;
      return [];
    }
    const { sha, ...rest } = change;
    return [{ id: sha, position, change: rest }];
  });
  try {
    for (const { position, change, content } of await readBlobs(github, repo, toRead)) {
      changedProfiles[position] = { ...change, content };
    }
  } catch (error) {
    throw explainRefusedRead(error, options.repository, undefined);
  }
  return {
    path: folder,
    defaultBranch,
    defaultBranchCommit: compared.base_commit.sha,
    branchCommit,
    mergeBaseCommit: compared.merge_base_commit.sha,
    commitsBehindDefaultBranch: compared.behind_by,
    changedFilesTruncated: compared.files.length >= comparisonFileListLimit,
    changedProfiles,
    otherChangedFiles,
  };
}

/** Whether any profile in the folder differs, which a commit of other files, such as the shared preferences, leaves alike. */
export async function profilesDifferBetweenCommits(
  github: GitHub,
  earlier: string,
  later: string,
  options: BranchOptions,
): Promise<boolean> {
  if (earlier === later) {
    return false;
  }
  const folder = repositoryFolder(options.path);
  const isProfile = (path: string | undefined): boolean => {
    const file = path === undefined ? undefined : pathRelativeToFolder(path, folder);
    return file !== undefined && isProfilePath(file);
  };
  try {
    const compared = comparison.parse(
      await github.request(
        'GET',
        `${repoPath(parseRepo(options.repository))}/compare/${earlier}...${later}?per_page=1`,
      ),
    );
    return (
      compared.behind_by > 0 ||
      compared.files.length >= comparisonFileListLimit ||
      compared.files.some((file) => isProfile(file.filename) || isProfile(file.previous_filename))
    );
  } catch (error) {
    // GitHub no longer has the earlier commit, or it shares no history with the later one.
    if (error instanceof GitHubError && error.status === 404) {
      return true;
    }
    throw explainRefusedRead(error, options.repository, undefined);
  }
}
