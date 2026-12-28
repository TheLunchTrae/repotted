import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { type GitHub, GitHubError, parseRepo, type RepoRef, repoPath, sameName } from '../github/client.js';
import { fromBase64, hexDigest, toBase64 } from '../shared/bytes.js';
import { mapConcurrently } from '../shared/concurrency.js';
import { replaceFile, undefinedWhenMissing } from '../shared/files.js';
import { hiddenCharacterIn } from '../shared/visible-text.js';
import {
  type ConfigChange,
  configCommitMessage,
  createsByDelete,
  type ProfileFileChange,
  profileFileChanges,
} from './commit-messages.js';
import { joinProfileChanges } from './join-changes.js';
import { repositoryOfOwnSettingsPath } from './own-settings-path.js';
import { isTooLarge, profileSizeProblem } from './profile-size.js';
import { withRewrittenReferences } from './profile.js';
import { secretNamesProblem } from './secret-names.js';

// JSON, so profile listings skip it.
export const syncStateFile = '.repotted-sync.json';

const syncState = z.strictObject({
  repository: z.string(),
  /** GitHub's id for the repository, which a repository made again under the same name does not share. */
  id: z.number(),
  path: z.string(),
  branch: z.string(),
  commit: z.string().nullable(),
  /** The git blob id of each profile, by its path in the folder, as of the last sync. */
  files: z.record(z.string(), z.string()),
  /**
   * The files the next sync sends again, rather than delete here, when GitHub no longer has them. Each has how
   * often it was asked for, so one asked for again while a sync runs is told from what that sync has seen to.
   */
  needed: z.record(z.string(), z.number()).optional(),
});

type SyncState = z.infer<typeof syncState>;

export interface SyncOptions {
  /** A folder's first sync needs it; later syncs read it from the folder. */
  readonly repository?: string;
  readonly path?: string;
  readonly prefer?: 'local' | 'remote';
  /** The files `prefer` settles, by path in the folder; every file in conflict when left out. */
  readonly only?: readonly string[];
  /** Repotted writes a commit message from the files when left out. */
  readonly message?: string;
  /**
   * Joins a file changed on both sides when no setting or entry of it was,
   * rather than reporting a conflict, and has `prefer` settle only those that
   * were, where the rest fits together. A file changed here again while the
   * sync runs is then left for the next one.
   */
  readonly joinsChanges?: boolean;
  /** Told each file that takes in GitHub's version here, which is then no conflict even when a push fails after it. */
  readonly onTakenIn?: (file: string) => void;
  /**
   * Runs each part of the sync that reads or writes the profiles, none of
   * which waits for GitHub, so something else that changes the folder
   * meanwhile can take turns with them.
   */
  readonly inTurn?: <Result>(work: () => Promise<Result>) => Promise<Result>;
}

export interface SyncResult {
  readonly repository: string;
  readonly path: string;
  readonly branch: string;
  /** Null for a repository with no commits. */
  readonly commit: string | null;
  readonly pulled: readonly string[];
  readonly pushed: readonly string[];
  readonly conflicts: readonly string[];
  /**
   * Files that stay as they are on both sides: ones too large, and ones kept from GitHub, where anyone who can read
   * the repository could read a secret's value in one.
   */
  readonly refused: readonly RefusedFile[];
}

export interface RefusedFile {
  /** By its path in the folder. */
  readonly file: string;
  /** Never holds what the file says. */
  readonly reason: string;
}

export class SyncError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SyncError';
  }
}

function sizeRefusal(file: string, bytes: number, direction: 'brought from' | 'sent to'): RefusedFile | undefined {
  const problem = profileSizeProblem('it', bytes);
  return problem === undefined ? undefined : { file, reason: `${file} wasn't ${direction} GitHub because ${problem}` };
}

function secretsRefusal(file: string, content: Uint8Array): RefusedFile | undefined {
  const problem = secretNamesProblem(new TextDecoder().decode(content));
  return problem === undefined
    ? undefined
    : { file, reason: `${file} wasn't sent to GitHub because of its secrets: ${problem}` };
}

function pushRefusal(file: string, content: Uint8Array): RefusedFile | undefined {
  return sizeRefusal(file, content.byteLength, 'sent to') ?? secretsRefusal(file, content);
}

function explainSyncRefusal(error: unknown, repository: string, branch: string): unknown {
  if (!(error instanceof GitHubError) || error.rateLimited) {
    return error;
  }
  // GitHub explains a rule violation on the lines after its first.
  const detail = error.message.split('\n')[0] ?? error.message;
  if (/rule|protected branch/iu.test(error.message)) {
    return new SyncError(
      `GitHub refused the commit to ${branch} in ${repository}: ${detail}. A ruleset or branch protection on ${branch}, such as one that requires pull requests, needs a bypass for you or the Repotted App.`,
      { cause: error },
    );
  }
  if (error.status === 403 || error.status === 404) {
    return new SyncError(
      `Repotted cannot reach the profiles in ${repository}: ${detail}. The repository must exist, the Repotted App must be installed on it, and it needs the Contents permission, read and write.`,
      { cause: error },
    );
  }
  return error;
}

async function gitBlobId(content: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${content.byteLength}\0`);
  const whole = new Uint8Array(header.length + content.byteLength);
  whole.set(header);
  whole.set(content, header.length);
  return hexDigest('SHA-1', whole);
}

// A path a profile can have on every OS the app runs on: no hidden or reserved
// segments, which also keeps .github workflows and this file out of a sync, and
// no characters that don't show.
const reserved = /^$|^\.|[<>:"\\|?*]|[. ]$/u;

function badSegment(segment: string): boolean {
  return reserved.test(segment) || hiddenCharacterIn(segment) !== undefined;
}

export function isProfilePath(file: string): boolean {
  return /\.ya?ml$/iu.test(file) && !file.split('/').some(badSegment);
}

export function repositoryFolder(value: string | undefined): string {
  const trimmed = (value ?? '').replace(/^\/+|\/+$/gu, '');
  if (trimmed === '') {
    return '';
  }
  if (trimmed.split('/').some(badSegment)) {
    throw new SyncError(`Expected a folder in the repository, such as profiles, got "${value ?? ''}".`);
  }
  return trimmed;
}

function pathInRepository(folder: string, file: string): string {
  return folder === '' ? file : `${folder}/${file}`;
}

async function readState(folder: string): Promise<SyncState | undefined> {
  const text = await readFile(path.join(folder, syncStateFile), 'utf8').catch(undefinedWhenMissing);
  if (text === undefined) {
    return undefined;
  }
  const parsed = syncState.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new SyncError(`${path.join(folder, syncStateFile)} is not a Repotted sync record.`);
  }
  return parsed.data;
}

async function writeState(folder: string, { files, needed = {}, ...state }: SyncState): Promise<void> {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const written: SyncState = { ...state, files: sorted, ...(Object.keys(needed).length === 0 ? {} : { needed }) };
  await replaceFile(path.join(folder, syncStateFile), `${JSON.stringify(written, null, 2)}\n`);
}

/**
 * Where a pulled file goes, once each folder on the way is known to be a real
 * folder inside the synced one: writing through a link could reach any file.
 */
async function pullTarget(folder: string, file: string): Promise<string> {
  const segments = file.split('/');
  for (let index = 1; index < segments.length; index += 1) {
    const step = path.join(folder, ...segments.slice(0, index));
    const found = await lstat(step).catch(undefinedWhenMissing);
    if (found === undefined) {
      break;
    }
    if (!found.isDirectory()) {
      throw new SyncError(
        `${segments.slice(0, index).join('/')} in ${folder} is a link or a file, so Repotted cannot sync ${file} into it.`,
      );
    }
  }
  return path.join(folder, ...segments);
}

async function gitBlobIdOnDisk(target: string, file: string): Promise<string | undefined> {
  const found = await lstat(target).catch(undefinedWhenMissing);
  if (found === undefined) {
    return undefined;
  }
  if (!found.isFile()) {
    throw new SyncError(`${file} in the synced folder is a link or a folder, so Repotted cannot sync it.`);
  }
  return gitBlobId(await readFile(target));
}

// macOS and Windows folders cannot hold two paths that differ only in case side by side.
function caseClash(files: Iterable<string>): [string, string] | undefined {
  const lowered = new Map<string, string>();
  for (const file of files) {
    const other = lowered.get(file.toLowerCase());
    if (other !== undefined) {
      return [other, file];
    }
    lowered.set(file.toLowerCase(), file);
  }
  return undefined;
}

// Links are not followed.
async function localFiles(folder: string, prefix = ''): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const entry of await readdir(path.join(folder, prefix), { withFileTypes: true })) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.name.startsWith('.')) {
      continue;
    }
    if (entry.isDirectory()) {
      for (const [file, content] of await localFiles(folder, relative)) {
        files.set(file, content);
      }
    } else if (entry.isFile() && isProfilePath(relative)) {
      files.set(relative, await readFile(path.join(folder, relative)));
    }
  }
  return files;
}

const repositoryInfo = z.looseObject({ id: z.number(), default_branch: z.string() });
const sha = z.looseObject({ sha: z.string() });
const reference = z.looseObject({ object: sha });
const commitInfo = z.looseObject({ tree: sha });
const treeInfo = z.looseObject({
  truncated: z.boolean(),
  tree: z.array(
    z.looseObject({
      path: z.string(),
      type: z.string(),
      mode: z.string(),
      sha: z.string(),
      size: z.number().optional(),
    }),
  ),
});
const blobInfo = z.looseObject({ content: z.string(), encoding: z.literal('base64') });

interface Remote {
  /** Null when the repository has no commits yet. */
  readonly head: { commit: string; tree: string } | null;
  readonly files: Map<string, { id: string; mode: string; size: number | undefined }>;
  /** Every regular file on the branch, by its path in the repository. */
  readonly regularFiles: ReadonlyMap<string, { readonly id: string; readonly mode: string }>;
}

function branchPath(repo: RepoRef, branch: string): string {
  return `${repoPath(repo)}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
}

async function readRemote(github: GitHub, repo: RepoRef, branch: string, folder: string): Promise<Remote> {
  let commit: string;
  try {
    commit = reference.parse(await github.request('GET', branchPath(repo, branch))).object.sha;
  } catch (error) {
    // GitHub answers 409 for a repository with no commits.
    if (error instanceof GitHubError && error.status === 409) {
      return { head: null, files: new Map(), regularFiles: new Map() };
    }
    if (error instanceof GitHubError && error.status === 404) {
      throw new SyncError(
        `${repo.owner}/${repo.name} has no branch named ${branch}, or Repotted cannot read it. The Repotted App needs the Contents permission, read and write.`,
        { cause: error },
      );
    }
    throw error;
  }
  const tree = commitInfo.parse(await github.request('GET', `${repoPath(repo)}/git/commits/${commit}`)).tree.sha;
  const listing = treeInfo.parse(await github.request('GET', `${repoPath(repo)}/git/trees/${tree}?recursive=1`));
  if (listing.truncated) {
    throw new SyncError(
      `${repo.owner}/${repo.name} has more files than GitHub lists at once. Keep the profiles in a smaller repository.`,
    );
  }
  const prefix = folder === '' ? '' : `${folder}/`;
  const files: Remote['files'] = new Map();
  const regularFiles = new Map<string, { id: string; mode: string }>();
  for (const item of listing.tree) {
    // Only regular files: a link (120000) or submodule is not a profile.
    if (item.type !== 'blob' || (item.mode !== '100644' && item.mode !== '100755')) {
      continue;
    }
    regularFiles.set(item.path, { id: item.sha, mode: item.mode });
    if (!item.path.startsWith(prefix)) {
      continue;
    }
    const file = item.path.slice(prefix.length);
    if (!isProfilePath(file)) {
      continue;
    }
    files.set(file, { id: item.sha, mode: item.mode, size: item.size });
  }
  const clash = caseClash(files.keys());
  if (clash !== undefined) {
    throw new SyncError(
      `${repo.owner}/${repo.name} has both ${clash[0]} and ${clash[1]}, which differ only in case. Rename one.`,
    );
  }
  return { head: { commit, tree }, files, regularFiles };
}

const comparison = z.looseObject({ status: z.string() });

async function headDescendsFromLastSyncedCommit(
  github: GitHub,
  repo: RepoRef,
  commit: string | null,
  head: Remote['head'],
): Promise<boolean> {
  if (commit === null || head === null) {
    return false;
  }
  if (commit === head.commit) {
    return true;
  }
  try {
    const { status } = comparison.parse(
      await github.request('GET', `${repoPath(repo)}/compare/${commit}...${head.commit}?per_page=1`),
    );
    return status === 'ahead' || status === 'identical';
  } catch (error) {
    // GitHub no longer has the commit, or it shares no history with the branch.
    if (error instanceof GitHubError && (error.status === 404 || error.status === 422)) {
      return false;
    }
    throw error;
  }
}

export async function readBlob(github: GitHub, repo: RepoRef, id: string): Promise<Uint8Array> {
  const blob = blobInfo.parse(await github.request('GET', `${repoPath(repo)}/git/blobs/${id}`));
  return fromBase64(blob.content);
}

const mostBlobsPerQuery = 100;
const mostBytesPerQuery = 1_000_000;
const mostConcurrentBlobRequests = 8;

const queriedBlobs = z.looseObject({
  data: z.looseObject({ repository: z.record(z.string(), z.unknown()) }),
});
const queriedBlob = z.looseObject({ text: z.string() });
const queryProblem = z.looseObject({ message: z.string().catch('') });
const queryProblems = z.looseObject({ errors: z.array(queryProblem).catch([]) });

/**
 * GitHub can answer a query that is over a rate limit with status 200. The
 * hourly limit is GraphQL's own, so REST can still answer; a secondary one
 * asks for no more requests at all.
 */
function throwIfSecondaryRateLimited(answer: unknown): void {
  const problems = [queryProblem.safeParse(answer).data, ...(queryProblems.safeParse(answer).data?.errors ?? [])];
  const limit = problems.find((problem) => /secondary rate limit/iu.test(problem?.message ?? ''));
  if (limit !== undefined) {
    throw new GitHubError(403, limit.message, { rateLimited: true });
  }
}

/** Leaves out every blob whose text is not exactly its content, such as one that is binary, cut short or re-encoded. */
async function queryBlobs(github: GitHub, repo: RepoRef, ids: readonly string[]): Promise<[string, Uint8Array][]> {
  const parameters = ids.map((_, index) => `, $id${index}: GitObjectID!`).join('');
  const fields = ids.map((_, index) => `blob${index}: object(oid: $id${index}) { ... on Blob { text } }`).join(' ');
  let answer: unknown;
  try {
    answer = await github.request('POST', '/graphql', {
      query: `query($owner: String!, $name: String!${parameters}) { repository(owner: $owner, name: $name) { ${fields} } }`,
      variables: {
        owner: repo.owner,
        name: repo.name,
        ...Object.fromEntries(ids.map((id, index) => [`id${index}`, id])),
      },
    });
  } catch (error) {
    // GitHub documents a 401 for a query that lacks a permission too, so only a blob's own read tells that the sign-in ended.
    if (error instanceof GitHubError && error.rateLimited) {
      throw error;
    }
    return [];
  }
  throwIfSecondaryRateLimited(answer);
  const blobs = queriedBlobs.safeParse(answer).data?.data.repository ?? {};
  const read = await Promise.all(
    ids.map(async (id, index): Promise<[string, Uint8Array][]> => {
      const text = queriedBlob.safeParse(blobs[`blob${index}`]).data?.text;
      const content = text === undefined ? undefined : new TextEncoder().encode(text);
      return content !== undefined && (await gitBlobId(content)) === id ? [[id, content]] : [];
    }),
  );
  return read.flat();
}

interface BlobToRead {
  readonly id: string;
  readonly size?: number | undefined;
}

function queryBatches(blobs: readonly BlobToRead[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  for (const [id, size] of new Map(blobs.map((blob) => [blob.id, blob.size ?? 0]))) {
    if (size > mostBytesPerQuery) {
      continue;
    }
    if (batches.length === 0 || batch.length === mostBlobsPerQuery || bytes + size > mostBytesPerQuery) {
      batch = [];
      bytes = 0;
      batches.push(batch);
    }
    batch.push(id);
    bytes += size;
  }
  return batches;
}

/**
 * Many blobs come a batch at a time through GraphQL, and each one a query
 * can't give, for whatever reason, by itself. The few that fit in one round
 * of requests skip GraphQL, which would take as long.
 */
export async function readBlobs<Blob extends BlobToRead>(
  github: GitHub,
  repo: RepoRef,
  blobs: readonly Blob[],
): Promise<(Blob & { readonly content: Uint8Array })[]> {
  const batches = blobs.length > mostConcurrentBlobRequests ? queryBatches(blobs) : [];
  const queried = new Map(
    (await mapConcurrently(batches, mostConcurrentBlobRequests, (ids) => queryBlobs(github, repo, ids))).flat(),
  );
  return mapConcurrently(blobs, mostConcurrentBlobRequests, async (blob) => ({
    ...blob,
    content: queried.get(blob.id) ?? (await readBlob(github, repo, blob.id)),
  }));
}

/** Undefined when the changes can't be joined, or GitHub no longer has the file as both sides last agreed on it. */
async function joinedContent(
  github: GitHub,
  repo: RepoRef,
  {
    baseId,
    ours,
    remoteId,
    prefer,
  }: {
    /** Undefined for a file made on both sides, which joins as if both started from an empty one. */
    readonly baseId: string | undefined;
    readonly ours: Uint8Array;
    readonly remoteId: string;
    readonly prefer: SyncOptions['prefer'];
  },
): Promise<Uint8Array | undefined> {
  const text = (content: Uint8Array): string => new TextDecoder().decode(content);
  let before: Uint8Array = new Uint8Array();
  try {
    if (baseId !== undefined) {
      before = await readBlob(github, repo, baseId);
    }
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
  const theirs = await readBlob(github, repo, remoteId);
  const joined = joinProfileChanges(
    { before: text(before), ours: text(ours), theirs: text(theirs) },
    prefer === undefined ? undefined : prefer === 'local' ? 'ours' : 'theirs',
  );
  const content = joined === undefined ? undefined : new TextEncoder().encode(joined);
  return content === undefined || isTooLarge(content.byteLength) ? undefined : content;
}

/**
 * Resolves references where a delete and a create may be one move, for the commit message alone. The deleted files
 * are read from GitHub, and only when a file with references was made.
 */
async function withReferencesResolved(
  github: GitHub,
  repo: RepoRef,
  changes: readonly ProfileFileChange[],
  {
    folder,
    local,
    remote,
  }: { readonly folder: string; readonly local: ReadonlyMap<string, Uint8Array>; readonly remote: Remote },
): Promise<readonly ProfileFileChange[]> {
  const pairs = createsByDelete(changes);
  const paired = new Set([...pairs.keys(), ...pairs.values()]);
  const unpaired = changes.filter((change) => !paired.has(change));
  const deleted = unpaired.flatMap(({ file, kind }) => {
    const blob = kind === 'delete' ? remote.files.get(file) : undefined;
    return blob === undefined ? [] : [{ file, id: blob.id, size: blob.size }];
  });
  if (deleted.length === 0) {
    return changes;
  }
  const created = unpaired.flatMap(({ file, kind }) => {
    const content = kind === 'create' ? local.get(file) : undefined;
    return content === undefined ? [] : [{ file, content }];
  });
  const resolvedTextsOf = (files: readonly { readonly file: string; readonly content: Uint8Array }[]) =>
    files.flatMap(({ file, content }): [string, string][] => {
      const text = new TextDecoder().decode(content);
      const resolved = withRewrittenReferences(text, (reference) =>
        path.resolve(folder, path.dirname(file), reference),
      );
      return resolved === text ? [] : [[file, resolved]];
    });
  const createdTexts = resolvedTextsOf(created);
  if (createdTexts.length === 0) {
    return changes;
  }
  const texts = new Map([...createdTexts, ...resolvedTextsOf(await readBlobs(github, repo, deleted))]);
  return changes.map((change) => ({ ...change, textWithResolvedReferences: texts.get(change.file) }));
}

interface TreeChange {
  /** From the repository's root. */
  readonly path: string;
  readonly mode: string;
  /** Null deletes the file. */
  readonly content: Uint8Array | null;
}

type BlobInTree = { readonly sha: string | null } | { readonly content: string };

async function blobInTree(
  github: GitHub,
  repo: RepoRef,
  content: Uint8Array | null,
  blobIdsOnBranch: ReadonlySet<string>,
): Promise<BlobInTree> {
  if (content === null) {
    return { sha: null };
  }
  const id = await gitBlobId(content);
  if (blobIdsOnBranch.has(id)) {
    return { sha: id };
  }
  // GitHub writes inline text out as UTF-8, so only bytes that decode and encode to themselves can go inline.
  // Empty text goes as a blob too, in case GitHub reads it as content left out, and so does text with a NUL.
  const text = new TextDecoder().decode(content);
  if (text !== '' && !text.includes('\0') && (await gitBlobId(new TextEncoder().encode(text))) === id) {
    return { content: text };
  }
  const body = { content: toBase64(content), encoding: 'base64' };
  return { sha: sha.parse(await github.request('POST', `${repoPath(repo)}/git/blobs`, body)).sha };
}

// Cautious, for one request body. A larger commit is spread over trees that build on each other.
const mostInlineTextLengthPerTree = 1_000_000;

/** Commits onto `head` and fast-forwards the branch, which GitHub refuses once the branch moved past `head`. */
async function commitToBranch(
  github: GitHub,
  repo: RepoRef,
  branch: string,
  { head, regularFiles }: { readonly head: NonNullable<Remote['head']> } & Pick<Remote, 'regularFiles'>,
  changes: readonly TreeChange[],
  message: string,
): Promise<string> {
  const blobIdsOnBranch = new Set([...regularFiles.values()].map(({ id }) => id));
  let tree = head.tree;
  let entries: unknown[] = [];
  let inlineTextLength = 0;
  const buildOnTree = async (): Promise<void> => {
    const body = { base_tree: tree, tree: entries };
    tree = sha.parse(await github.request('POST', `${repoPath(repo)}/git/trees`, body)).sha;
    entries = [];
    inlineTextLength = 0;
  };
  // Every delete goes in the first tree: in a later one it could take out a file an earlier tree put in its place.
  const deletesFirst = [...changes].sort((a, b) => Number(a.content !== null) - Number(b.content !== null));
  for (const { path: file, mode, content } of deletesFirst) {
    const blob = await blobInTree(github, repo, content, blobIdsOnBranch);
    const textLength = 'content' in blob ? blob.content.length : 0;
    if (inlineTextLength > 0 && inlineTextLength + textLength > mostInlineTextLengthPerTree) {
      await buildOnTree();
    }
    entries.push({ path: file, mode, type: 'blob', ...blob });
    inlineTextLength += textLength;
  }
  await buildOnTree();
  const commit = sha.parse(
    await github.request('POST', `${repoPath(repo)}/git/commits`, {
      message,
      tree,
      parents: [head.commit],
    }),
  ).sha;
  await github.request('PATCH', branchPath(repo, branch), { sha: commit, force: false });
  return commit;
}

function branchMovedOn(error: unknown): boolean {
  return error instanceof GitHubError && /fast.?forward/iu.test(error.message);
}

const mostCommitAttempts = 4;

type Action = 'pull' | 'push' | 'conflict' | 'same';

// Each id is the file's blob id on that side; undefined is a file that does not exist there.
function decide(
  base: string | undefined,
  local: string | undefined,
  remote: string | undefined,
  prefer: SyncOptions['prefer'],
): Action {
  if (local === remote) {
    return 'same';
  }
  if (local === base) {
    return 'pull';
  }
  if (remote === base) {
    return 'push';
  }
  if (prefer === 'local') {
    return 'push';
  }
  if (prefer === 'remote') {
    return 'pull';
  }
  return 'conflict';
}

/**
 * A file changed on both sides since the last sync is left alone on each and
 * reported, unless `prefer` names the side to keep. Local changes go to the
 * branch as one commit, which only fast-forwards the branch. Only YAML profiles
 * sync; hidden files and folders stay out of it on both sides.
 */
export async function syncFolder(github: GitHub, directory: string, options: SyncOptions = {}): Promise<SyncResult> {
  const folder = path.resolve(directory);
  await mkdir(folder, { recursive: true });
  const saved = await readState(folder);
  const requested = options.repository === undefined ? undefined : parseRepo(options.repository);
  const named = requested === undefined ? undefined : `${requested.owner}/${requested.name}`;
  // The name the folder first synced with, which GitHub matched without case.
  const repositoryName = saved?.repository ?? named;
  if (repositoryName === undefined) {
    throw new SyncError(`${folder} does not sync with a repository yet. Name one with --repository.`);
  }
  const prefix = repositoryFolder(options.path ?? saved?.path);
  if (saved !== undefined && ((named !== undefined && !sameName(saved.repository, named)) || saved.path !== prefix)) {
    const current = saved.path === '' ? saved.repository : `${saved.repository} (${saved.path})`;
    throw new SyncError(`${folder} syncs with ${current}. Use another folder for another repository.`);
  }
  const repo = parseRepo(repositoryName);
  let branch = saved?.branch ?? 'the default branch';
  try {
    const info = repositoryInfo.parse(await github.request('GET', repoPath(repo)));
    branch = info.default_branch;
    // A repository made again under the same name shares nothing with what the
    // folder last agreed on, so the sync starts over as a first sync: nothing
    // is deleted on either side, and a file that differs is a conflict.
    const base = new Map(saved === undefined || saved.id !== info.id ? [] : Object.entries(saved.files));
    const inTurn = options.inTurn ?? ((work) => work());
    const pulled = new Set<string>();
    const pushed = new Set<string>();
    const readNeeded = async (): Promise<Readonly<Record<string, number>>> => (await readState(folder))?.needed ?? {};
    const record = async (
      commit: string | null,
      files: ReadonlyMap<string, string>,
      needed: Readonly<Record<string, number>>,
    ): Promise<void> => {
      await writeState(folder, {
        repository: repositoryName,
        id: info.id,
        path: prefix,
        branch,
        commit,
        files: Object.fromEntries(files),
        needed,
      });
    };

    // Each attempt starts from what both sides hold now, so a branch that moved
    // under a commit, or a first file that started an empty repository, only
    // means another pass.
    for (let attempt = 0; attempt < mostCommitAttempts; attempt += 1) {
      const remote = await readRemote(github, repo, branch, prefix);
      // Neither does a branch whose history no longer holds the last sync's
      // commit, such as an emptied repository, a force push or another
      // default branch.
      const kept =
        attempt > 0 ||
        base.size === 0 ||
        (await headDescendsFromLastSyncedCommit(github, repo, saved?.commit ?? null, remote.head));
      if (!kept) {
        base.clear();
      }
      const { local, needed } = await inTurn(async () => ({
        local: await localFiles(folder),
        needed: await readNeeded(),
      }));
      const localIds = new Map(
        await Promise.all([...local].map(async ([file, content]) => [file, await gitBlobId(content)] as const)),
      );
      const localClash = caseClash(localIds.keys());
      if (localClash !== undefined) {
        throw new SyncError(
          `${folder} has both ${localClash[0]} and ${localClash[1]}, which differ only in case. Rename one.`,
        );
      }
      const files = [...new Set([...base.keys(), ...localIds.keys(), ...remote.files.keys()])].sort();
      const toPush: string[] = [];
      const toPull: { file: string; remoteId: string | undefined }[] = [];
      const toJoin: { file: string; remoteId: string; content: Uint8Array }[] = [];
      const conflicts: string[] = [];
      const refused: RefusedFile[] = [];
      const notPulled: RefusedFile[] = [];
      const idsOnGitHub = new Set([...remote.files.values()].map(({ id }) => id));
      const idsHere = new Set(localIds.values());
      const next = new Map<string, string>();
      const leaveForNextSync = (file: string): void => {
        const kept = base.get(file);
        if (kept !== undefined) {
          next.set(file, kept);
        }
      };
      const keep = (file: string): void => {
        conflicts.push(file);
        leaveForNextSync(file);
      };
      const push = (file: string, content: Uint8Array | undefined): void => {
        // Refusing the new name of a file that the other side holds would leave that side only the delete, here and in pull.
        const refusalFor = idsOnGitHub.has(localIds.get(file) ?? '') ? secretsRefusal : pushRefusal;
        const refusal = content === undefined ? undefined : refusalFor(file, content);
        if (refusal === undefined) {
          toPush.push(file);
        } else {
          refused.push(refusal);
          leaveForNextSync(file);
        }
      };
      const pull = (file: string, remoteId: string | undefined): void => {
        const refusal = idsHere.has(remoteId ?? '')
          ? undefined
          : sizeRefusal(file, remote.files.get(file)?.size ?? 0, 'brought from');
        if (refusal === undefined) {
          toPull.push({ file, remoteId });
        } else {
          notPulled.push(refusal);
          leaveForNextSync(file);
        }
      };
      const changedMeanwhile = options.joinsChanges === true ? leaveForNextSync : keep;

      for (const file of files) {
        const remoteId = remote.files.get(file)?.id;
        const localId = localIds.get(file);
        const prefer = options.only === undefined || options.only.includes(file) ? options.prefer : undefined;
        const baseId = base.get(file);
        const ours = local.get(file);
        if (
          options.joinsChanges === true &&
          ours !== undefined &&
          remoteId !== undefined &&
          !isTooLarge(ours.byteLength) &&
          !isTooLarge(remote.files.get(file)?.size ?? 0) &&
          // Two files of one name are otherwise two profiles, but a repository has its own settings once.
          (baseId !== undefined ||
            (saved?.files[file] === undefined && repositoryOfOwnSettingsPath(file) !== undefined)) &&
          decide(baseId, localId, remoteId, undefined) === 'conflict'
        ) {
          const content = await joinedContent(github, repo, { baseId, ours, remoteId, prefer });
          if (content !== undefined) {
            toJoin.push({ file, remoteId, content });
            continue;
          }
        }
        const action = decide(baseId, localId, remoteId, prefer);
        if (action === 'same') {
          // Both sides agree, which a retry builds on.
          if (localId === undefined) {
            base.delete(file);
          } else {
            next.set(file, localId);
            base.set(file, localId);
          }
        } else if (action === 'pull' && remoteId === undefined && Object.hasOwn(needed, file)) {
          push(file, ours);
        } else if (action === 'pull') {
          pull(file, remoteId);
        } else if (action === 'push') {
          push(file, ours);
        } else {
          keep(file);
        }
      }

      // Deletes go first, so a file GitHub renamed only in case is not deleted
      // after its new name is written, on a disk that does not tell them apart.
      toPull.sort((a, b) => Number(a.remoteId !== undefined) - Number(b.remoteId !== undefined));
      const deleted = new Set(toPull.filter((pull) => pull.remoteId === undefined).map((pull) => pull.file));
      const toRead: { file: string; id: string; size: number | undefined }[] = [];
      for (const { file, remoteId } of toPull) {
        const other = [...localIds.keys()].find(
          (name) => name !== file && name.toLowerCase() === file.toLowerCase() && !deleted.has(name),
        );
        if (remoteId !== undefined && other !== undefined) {
          throw new SyncError(`${other} here and ${file} on GitHub differ only in case. Rename one of them.`);
        }
        if (remoteId !== undefined) {
          toRead.push({ file, id: remoteId, size: remote.files.get(file)?.size });
        }
      }
      const pulls: { readonly file: string; readonly id?: string; readonly content?: Uint8Array }[] = [
        ...[...deleted].map((file) => ({ file })),
        ...(await readBlobs(github, repo, toRead)),
      ];
      const takenIn: string[] = [];
      await inTurn(async () => {
        const neededNow = await readNeeded();
        for (const { file, id: remoteId, content } of pulls) {
          if (remoteId === undefined && Object.hasOwn(neededNow, file)) {
            // Needed since this pass read the folder, so the next sync sends it.
            leaveForNextSync(file);
            continue;
          }
          const target = await pullTarget(folder, file);
          // A file edited here since the sync read it, such as by a save while
          // it ran, keeps the edit and waits, as a conflict or for the next sync.
          if ((await gitBlobIdOnDisk(target, file)) !== localIds.get(file)) {
            changedMeanwhile(file);
            continue;
          }
          if (remoteId === undefined || content === undefined) {
            await rm(target, { force: true });
            base.delete(file);
          } else {
            await mkdir(path.dirname(target), { recursive: true });
            await replaceFile(target, content);
            next.set(file, remoteId);
            base.set(file, remoteId);
          }
          pulled.add(file);
          takenIn.push(file);
        }
        for (const { file, remoteId, content } of toJoin) {
          const target = await pullTarget(folder, file);
          if ((await gitBlobIdOnDisk(target, file)) !== localIds.get(file)) {
            changedMeanwhile(file);
            continue;
          }
          await replaceFile(target, content);
          const id = await gitBlobId(content);
          local.set(file, content);
          localIds.set(file, id);
          base.set(file, remoteId);
          next.set(file, remoteId);
          pulled.add(file);
          takenIn.push(file);
          if (id !== remoteId) {
            toPush.push(file);
          }
        }
        // GitHub can still refuse the push, which must not make what both sides already agree on look changed here.
        const agreed = new Map(next);
        for (const file of toPush) {
          const id = base.get(file);
          if (id !== undefined) {
            agreed.set(file, id);
          }
        }
        // A first sync that agreed on nothing leaves no record, so a folder whose push is refused can sync elsewhere.
        if (toPush.length > 0 && (saved !== undefined || agreed.size > 0)) {
          await record(remote.head?.commit ?? null, agreed, neededNow);
        }
      });
      takenIn.forEach((file) => options.onTakenIn?.(file));
      for (const file of toPush) {
        const other = [...remote.files.keys()].find(
          (name) => name !== file && name.toLowerCase() === file.toLowerCase() && !toPush.includes(name),
        );
        if (localIds.has(file) && other !== undefined) {
          throw new SyncError(`${file} here and ${other} on GitHub differ only in case. Rename one of them.`);
        }
      }

      let commit = remote.head?.commit ?? null;
      try {
        if (toPush.length > 0) {
          const changes = toPush.map((file): ProfileFileChange => {
            const localId = localIds.get(file);
            const remoteId = remote.files.get(file)?.id;
            return localId === undefined
              ? { file, kind: 'delete', contentId: remoteId }
              : { file, kind: remoteId === undefined ? 'create' : 'update', contentId: localId };
          });
          const message = (subset: readonly ProfileFileChange[]): string =>
            options.message ?? configCommitMessage(profileFileChanges(subset));
          if (remote.head === null) {
            // The git data API refuses a repository with no commits, so the
            // first file starts the branch and the next pass commits the rest.
            const first = toPush.find((file) => local.has(file));
            const content = first === undefined ? undefined : local.get(first);
            if (first === undefined || content === undefined) {
              continue;
            }
            await github.request(
              'PUT',
              `${repoPath(repo)}/contents/${pathInRepository(prefix, first).split('/').map(encodeURIComponent).join('/')}`,
              {
                message: message(changes.filter((change) => change.file === first)),
                content: toBase64(content),
                branch,
              },
            );
            pushed.add(first);
            base.set(first, await gitBlobId(content));
            continue;
          }
          commit = await commitToBranch(
            github,
            repo,
            branch,
            { ...remote, head: remote.head },
            toPush.map((file) => ({
              path: pathInRepository(prefix, file),
              mode: remote.files.get(file)?.mode ?? '100644',
              content: local.get(file) ?? null,
            })),
            message(
              options.message === undefined
                ? await withReferencesResolved(github, repo, changes, { folder, local, remote }).catch(() => changes)
                : changes,
            ),
          );
          for (const file of toPush) {
            const id = localIds.get(file);
            if (id !== undefined) {
              next.set(file, id);
            }
            pushed.add(file);
          }
        }
      } catch (error) {
        // The branch is no longer at the commit this one builds on. What this
        // pass pulled is on disk now and compares as the same next time.
        if (branchMovedOn(error)) {
          continue;
        }
        throw error;
      }

      await inTurn(async () => {
        const neededSince = Object.entries(await readNeeded()).filter(
          // What needs a file can itself be in conflict or refused, and is not on GitHub before that is settled.
          ([file, times]) => conflicts.length > 0 || refused.length > 0 || needed[file] !== times,
        );
        await record(commit, next, Object.fromEntries(neededSince));
      });
      return {
        repository: repositoryName,
        path: prefix,
        branch,
        commit,
        pulled: [...pulled].sort(),
        pushed: [...pushed].sort(),
        conflicts: conflicts.sort(),
        refused: [...refused, ...notPulled],
      };
    }
  } catch (error) {
    throw explainSyncRefusal(error, repositoryName, branch);
  }
  throw new SyncError(`${repositoryName} kept changing during the sync. Sync again.`);
}

export interface UnsyncedProfile {
  /** By its path in the folder. */
  readonly file: string;
  readonly kind: 'create' | 'update' | 'delete';
}

/** What changed in the folder since its last sync, which the next one takes to GitHub. All of it before a first sync. */
export async function profilesChangedSinceSync(directory: string): Promise<readonly UnsyncedProfile[]> {
  const folder = path.resolve(directory);
  const synced = (await readState(folder))?.files ?? {};
  const local = await localFiles(folder);
  const changed: UnsyncedProfile[] = Object.keys(synced)
    .filter((file) => !local.has(file) && isProfilePath(file))
    .map((file) => ({ file, kind: 'delete' }));
  for (const [file, content] of local) {
    const id = synced[file];
    if (id !== (await gitBlobId(content))) {
      changed.push({ file, kind: id === undefined ? 'create' : 'update' });
    }
  }
  return changed.sort((left, right) => (left.file < right.file ? -1 : 1));
}

/**
 * Has the next sync send the files to GitHub should it no longer have them,
 * where it would otherwise take their deletes in: for a file that was just
 * made again here, or that something made here needs.
 */
export async function keepOnNextSync(directory: string, files: readonly string[]): Promise<void> {
  const folder = path.resolve(directory);
  const saved = await readState(folder);
  if (saved !== undefined) {
    const needed = { ...saved.needed };
    for (const file of files) {
      needed[file] = (needed[file] ?? 0) + 1;
    }
    await writeState(folder, { ...saved, needed });
  }
}

/** A file beside the profiles whose change has to land in the same commit as theirs. */
export interface CompanionFile {
  /** By its path in the profiles folder. */
  readonly file: string;
  /**
   * Given the file as the commit's parent holds it, undefined when it lacks
   * the file, so it runs again when the branch moves. Answering undefined
   * leaves the file as it is, and throwing commits nothing.
   */
  readonly change: (
    text: string | undefined,
  ) => { readonly text: string; readonly changes: readonly ConfigChange[] } | undefined;
}

export interface ProfileCommit {
  /** By path in the profiles folder, what each file holds after the commit, or null for one it deletes. */
  readonly files: ReadonlyMap<string, string | null>;
  /** What the commit is named after; the files themselves when left out. */
  readonly changes?: readonly ConfigChange[];
  readonly companion?: CompanionFile | undefined;
}

/**
 * Changes profiles on the branch and the companion file, if any, in one
 * commit, so neither lands without the other, then the same profiles in the
 * synced folder and its record. A profile GitHub holds another version of
 * than the last sync did is refused, as is a new one whose name is taken
 * there or whose secrets aren't only names, and nothing is committed.
 */
export async function commitProfileChanges(
  github: GitHub,
  directory: string,
  { files, changes, companion }: ProfileCommit,
): Promise<void> {
  const folder = path.resolve(directory);
  const saved = await readState(folder);
  if (saved === undefined) {
    throw new SyncError(`${folder} has not synced with a repository yet.`);
  }
  for (const [file, content] of files) {
    const refusal = content === null ? undefined : pushRefusal(file, new TextEncoder().encode(content));
    if (refusal !== undefined) {
      throw new SyncError(`${refusal.reason}. Nothing was committed.`);
    }
  }
  const repo = parseRepo(saved.repository);
  const changeHere = async (commit = saved.commit): Promise<void> => {
    const synced = new Map(Object.entries(saved.files).filter(([file]) => !files.has(file)));
    for (const [file, text] of files) {
      const target = await pullTarget(folder, file);
      if (text === null) {
        await rm(target, { force: true });
      } else {
        const content = new TextEncoder().encode(text);
        await mkdir(path.dirname(target), { recursive: true });
        await replaceFile(target, content);
        synced.set(file, await gitBlobId(content));
      }
    }
    await writeState(folder, {
      ...saved,
      commit,
      files: Object.fromEntries(synced),
      needed: Object.fromEntries(Object.entries(saved.needed ?? {}).filter(([file]) => !files.has(file))),
    });
  };
  try {
    const info = repositoryInfo.parse(await github.request('GET', repoPath(repo)));
    if (info.id !== saved.id) {
      throw new SyncError(`${saved.repository} is not the repository of the last sync. Sync again.`);
    }
    const branch = info.default_branch;
    for (let attempt = 0; attempt < mostCommitAttempts; attempt += 1) {
      const remote = await readRemote(github, repo, branch, saved.path);
      if (remote.head === null) {
        throw new SyncError(`${saved.repository} has no commits any more. Sync again.`);
      }
      const onBranch = [...files.keys()].filter((file) => remote.files.has(file));
      for (const file of onBranch) {
        const remoteId = remote.files.get(file)?.id;
        // A sync that failed partway may have pulled it without recording it.
        if (remoteId !== saved.files[file] && remoteId !== (await gitBlobIdOnDisk(path.join(folder, file), file))) {
          throw new SyncError(
            `${file} changed on GitHub since the last sync, so nothing was committed. Review it, and choose a version if you are asked to, then try again.`,
          );
        }
      }
      const arriving = new Set(
        [...files].filter(([, content]) => content !== null).map(([file]) => file.toLowerCase()),
      );
      const taken = [...remote.files.keys()].find((file) => !files.has(file) && arriving.has(file.toLowerCase()));
      if (taken !== undefined) {
        throw new SyncError(`${taken} is already on GitHub, so nothing was committed. Sync, then try again.`);
      }
      const writes = [...files].filter(([file, content]) => content !== null || remote.files.has(file));
      const treeChanges: TreeChange[] = writes.map(([file, content]) => ({
        path: pathInRepository(saved.path, file),
        mode: remote.files.get(file)?.mode ?? '100644',
        content: content === null ? null : new TextEncoder().encode(content),
      }));
      let companionChange: ReturnType<CompanionFile['change']>;
      if (companion !== undefined) {
        const companionPath = pathInRepository(saved.path, companion.file);
        const entry = remote.regularFiles.get(companionPath);
        companionChange = companion.change(
          entry === undefined ? undefined : new TextDecoder().decode(await readBlob(github, repo, entry.id)),
        );
        if (companionChange !== undefined) {
          treeChanges.push({
            path: companionPath,
            mode: entry?.mode ?? '100644',
            content: new TextEncoder().encode(companionChange.text),
          });
        }
      }
      if (treeChanges.length === 0) {
        await changeHere();
        return;
      }
      const message = configCommitMessage(
        changes ??
          profileFileChanges(
            writes.map(([file, content]) => ({
              file,
              kind: content === null ? 'delete' : remote.files.has(file) ? 'update' : 'create',
            })),
          ),
        companionChange?.changes,
      );
      try {
        const commit = await commitToBranch(
          github,
          repo,
          branch,
          { ...remote, head: remote.head },
          treeChanges,
          message,
        );
        // On top of a commit made elsewhere, the folder still lacks what that one changed.
        await changeHere(remote.head.commit === saved.commit ? commit : saved.commit);
        return;
      } catch (error) {
        if (!branchMovedOn(error)) {
          throw error;
        }
      }
    }
  } catch (error) {
    throw explainSyncRefusal(error, saved.repository, saved.branch);
  }
  throw new SyncError(`${saved.repository} kept changing. Try again.`);
}
