import { signal } from '@preact/signals';
import {
  type BranchChanges,
  type GitHub,
  isRecord,
  listBranches,
  listProfiles,
  profilesChangedSinceSync,
  profilesDifferBetweenCommits,
  readBranchChanges,
  resolveProfile,
  sectionsInShownOrder,
} from '@repotted/core';

import { mkdir, readFile, rm } from '../../engine/files.js';
import { join, relative } from '../../engine/path.js';
import { isSignedOut } from '../account/account.js';
import { kindOf, entryNounByList, settingNames, sectionTitles } from '../apply/comparison.js';
import { narrowed } from '../apply/narrowed.js';
import { type NewEntryField, newEntryFields } from '../apply/new-entry-fields.js';
import { valueInFewWords } from '../apply/value-in-few-words.js';
import { failureMessage, messageOf } from '../failure.js';
import { changedPreferenceNames } from '../preferences/changed-preferences.js';
import { preferencesFile, valuesIn } from '../preferences/shared-preferences.js';
import { secretNamesIn } from '../profile-editor/secret-names.js';
import { branchPreviewFolder } from '../storage/kept-files.js';
import { readRepositoryFile } from '../storage/repository-files.js';
import { profilePaths, writeFileMakingFolder } from './profile-files.js';
import type { ProfilesSource } from './profiles.js';

type ResolvedProfile = Awaited<ReturnType<typeof resolveProfile>>;
type Section = (typeof sectionsInShownOrder)[number];

export interface PreviewRow {
  readonly kind: 'changes' | 'adds' | 'removes';
  readonly label: string;
  /** Its place in the profile, such as `merge.allow_squash_merge`, or what happens to a whole entry. */
  readonly key: string;
  readonly before: string;
  readonly after: string;
  /** What an entry the branch adds holds, on the one row that stands for it. */
  readonly fields?: readonly NewEntryField[];
  readonly fromOtherFile: string | undefined;
}

export interface PreviewSection {
  /** A section of a profile, or `profile` for what the profile is: its owner type. */
  readonly section: Section | 'profile';
  readonly title: string;
  readonly rows: readonly PreviewRow[];
}

/** `through-reference`: its file is the same, but a reusable definition it references changes. */
export type PreviewStatus = 'added' | 'removed' | 'changed' | 'renamed' | 'through-reference';

export interface PreviewedProfile {
  /** On the default branch for a removed profile. */
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly status: PreviewStatus;
  readonly movedFromPath: string | undefined;
  readonly fileOnBranch: string | undefined;
  readonly problemOnBranch: string | undefined;
  readonly problemFixedByBranch: string | undefined;
  readonly sections: readonly PreviewSection[];
  readonly changedFileText: { readonly before: string; readonly after: string } | undefined;
}

export interface PreviewedBranch {
  readonly branch: string;
  readonly defaultBranch: string;
  readonly branchCommit: string;
  readonly commitsBehindDefaultBranch: number;
  readonly changedFilesTruncated: boolean;
  readonly localProfilesOlderThanDefaultBranch: boolean;
  readonly profilesChangedSinceLastSync: readonly string[];
  /** What of the shared preferences it changes, or no names when a version of them can't be read. */
  readonly changedSharedPreferences: { readonly names: readonly string[] } | undefined;
  readonly branchProfilesFolder: string;
  readonly changedProfiles: readonly PreviewedProfile[];
  readonly unchangedProfileCount: number;
}

export type PreviewState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly branch: string }
  | { readonly kind: 'failed'; readonly branch: string; readonly message: string }
  | ({ readonly kind: 'ready' } & PreviewedBranch);

export type BranchList =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | {
      readonly kind: 'listed';
      readonly defaultBranch: string;
      readonly branches: readonly string[];
      readonly moreBranchesThanListed: boolean;
    };

export interface ProfilesFolderReader {
  readFolderWithoutSyncing<Result>(work: (folder: string, source: ProfilesSource) => Promise<Result>): Promise<Result>;
}

const syncRecord = '.repotted-sync.json';

async function copyVisibleProfiles(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const path of await profilePaths(from)) {
    await writeFileMakingFolder(join(to, path), await readFile(join(from, path)));
  }
}

async function readSharedPreferenceChanges(
  github: GitHub,
  place: { readonly repository: string; readonly path: string },
  changes: BranchChanges,
): Promise<PreviewedBranch['changedSharedPreferences']> {
  if (!changes.otherChangedFiles.includes(preferencesFile) && !changes.changedFilesTruncated) {
    return undefined;
  }
  const valuesAt = async (commit: string): Promise<Readonly<Record<string, unknown>>> =>
    valuesIn((await readRepositoryFile(github, place.repository, join(place.path, preferencesFile), commit))?.text);
  try {
    const [before, after] = await Promise.all([valuesAt(changes.mergeBaseCommit), valuesAt(changes.branchCommit)]);
    const names = changedPreferenceNames(before, after);
    return names.length > 0 ? { names } : undefined;
  } catch (error) {
    if (isSignedOut(error)) {
      throw error;
    }
    return { names: [] };
  }
}

async function lastSyncedCommitOf(folder: string): Promise<string | undefined> {
  try {
    const record: unknown = JSON.parse(await readFile(join(folder, syncRecord), 'utf8'));
    return isRecord(record) && typeof record['commit'] === 'string' ? record['commit'] : undefined;
  } catch {
    return undefined;
  }
}

async function layBranchChangesOver(folder: string, changes: BranchChanges): Promise<void> {
  for (const change of changes.changedProfiles) {
    if (change.status === 'removed' || change.status === 'renamed') {
      await rm(join(folder, change.status === 'removed' ? change.profilePath : change.previousProfilePath), {
        force: true,
      });
    }
  }
  for (const change of changes.changedProfiles) {
    if (change.status !== 'removed') {
      await writeFileMakingFolder(join(folder, change.profilePath), change.content);
    }
  }
}

interface Side {
  readonly name: string;
  readonly folder: string;
  readonly file: string;
  readonly text: string;
  readonly resolved: ResolvedProfile | undefined;
  readonly problem: string | undefined;
}

/**
 * A problem names files by their path among the profiles, so the same problem
 * reads the same on both sides. A profile that references a file outside the
 * folder doesn't load: a branch could otherwise point one at the browser's
 * other profiles.
 */
async function readSide(root: string): Promise<Map<string, Side>> {
  const sides = new Map<string, Side>();
  const inside = `${root}/`;
  for (const listing of await listProfiles(root)) {
    const path = relative(root, listing.file);
    const text = await readFile(listing.file, 'utf8').catch(() => '');
    let resolved: ResolvedProfile | undefined;
    let problem = listing.problem ?? undefined;
    if (problem === undefined) {
      try {
        const read = await resolveProfile(listing.file);
        const outside = read.chain.find((file) => !file.startsWith(inside));
        if (outside === undefined) {
          resolved = read;
        } else {
          problem = 'It references a file outside the profiles folder.';
        }
      } catch (error) {
        problem = messageOf(error);
      }
    }
    sides.set(path, {
      name: listing.name,
      folder: listing.folder,
      file: listing.file,
      text,
      resolved,
      problem: problem?.replaceAll(inside, ''),
    });
  }
  return sides;
}

function settingKey(path: string): string {
  return path.slice(path.indexOf('.') + 1);
}

function entryKey(section: Section, entry: unknown): string | undefined {
  const key = isRecord(entry) ? entry[section === 'autolinks' ? 'key_prefix' : 'name'] : undefined;
  return typeof key === 'string' ? key : undefined;
}

function entries(
  section: Section,
  profile: ResolvedProfile | undefined,
): Map<string, Readonly<Record<string, unknown>>> {
  const items: unknown = profile?.profile[section];
  return new Map(
    (Array.isArray(items) ? items : []).flatMap((item: unknown) => {
      const key = entryKey(section, item);
      return key === undefined || !isRecord(item) ? [] : [[key, item] as const];
    }),
  );
}

function secretNameRow(isListedBefore: boolean, isListedAfter: boolean): ReturnType<typeof wholeEntryChange> {
  return isListedBefore === isListedAfter
    ? undefined
    : {
        kind: isListedAfter ? 'adds' : 'removes',
        key: isListedAfter ? 'new secret name' : 'secret name removed',
        before: isListedBefore ? 'Listed' : 'Not listed',
        after: isListedAfter ? 'Listed' : 'Not listed',
      };
}

/** What a branch does to an entry as a whole, or undefined where it changes only what is in it. */
function wholeEntryChange(
  noun: string,
  from: Readonly<Record<string, unknown>> | undefined,
  to: Readonly<Record<string, unknown>> | undefined,
): Pick<PreviewRow, 'kind' | 'key' | 'before' | 'after' | 'fields'> | undefined {
  const standing = (entry: typeof from): 'Not set' | 'Set' | 'Deleted' =>
    entry === undefined ? 'Not set' : entry['absent'] === true ? 'Deleted' : 'Set';
  const before = standing(from);
  const after = standing(to);
  if (before === after) {
    return undefined;
  }
  if (after === 'Deleted') {
    return { kind: 'removes', key: `${noun} deleted from repositories`, before, after };
  }
  const fields = newEntryFields(to ?? {});
  if (before === 'Deleted') {
    return { kind: 'changes', key: `${noun} no longer deleted`, before, after, fields };
  }
  return after === 'Set'
    ? { kind: 'adds', key: `new ${noun}`, before, after: 'Added', fields }
    : { kind: 'removes', key: `${noun} removed`, before, after: 'Removed' };
}

export function previewSections(
  before: ResolvedProfile | undefined,
  after: ResolvedProfile | undefined,
  root: { readonly before: string; readonly after: string },
): PreviewSection[] {
  const sourceOf = (section: Section, key: string, removed: boolean): string | undefined => {
    const side = removed ? before : after;
    const files: Readonly<Record<string, string>> | undefined = side?.sources[section];
    const file = files?.[key];
    return file === undefined || file === side?.chain[0]
      ? undefined
      : relative(removed ? root.before : root.after, file);
  };
  const sections: PreviewSection[] = [];
  const profileRows: PreviewRow[] = [];
  const ownerBefore = before?.profile.owner_type;
  const ownerAfter = after?.profile.owner_type;
  if (ownerBefore !== ownerAfter) {
    const owner = (type: string | undefined): string =>
      type === 'user' ? 'Personal accounts' : type === 'organization' ? 'Organizations' : 'Any owner';
    profileRows.push({
      kind: kindOf(ownerBefore, ownerAfter),
      label: 'For',
      key: 'owner_type',
      before: owner(ownerBefore),
      after: owner(ownerAfter),
      fromOtherFile: undefined,
    });
  }
  if (profileRows.length > 0) {
    sections.push({ section: 'profile', title: 'Profile', rows: profileRows });
  }
  for (const section of sectionsInShownOrder) {
    const rows: PreviewRow[] = [];
    const noun = entryNounByList[section];
    if (noun === undefined) {
      const from: unknown = before?.profile[section];
      const to: unknown = after?.profile[section];
      for (const change of narrowed(section, isRecord(from) ? from : {}, isRecord(to) ? to : {})) {
        const { label, named } = settingNames(change.path);
        const removed = change.to === undefined;
        // A setting inside a group, such as `selected_actions.verified_allowed`, goes by its path in the section.
        const key = settingKey(change.path).replace(/\[.*$/u, '');
        rows.push({
          kind: kindOf(change.from, change.to),
          label,
          key: change.path,
          before: named(change.from),
          after: named(change.to),
          fromOtherFile: sourceOf(section, key, removed) ?? sourceOf(section, key.split('.')[0] ?? key, removed),
        });
      }
    } else {
      const was = entries(section, before);
      const now = entries(section, after);
      for (const key of [...new Set([...was.keys(), ...now.keys()])].sort()) {
        const from = was.get(key);
        const to = now.get(key);
        const fromOtherFile = sourceOf(section, key, to === undefined);
        const whole =
          section === 'secrets'
            ? secretNameRow(from !== undefined, to !== undefined)
            : wholeEntryChange(noun, from, to);
        if (whole !== undefined) {
          rows.push({ label: key, ...whole, fromOtherFile });
          continue;
        }
        const [secretsBefore, secretsAfter] = [secretNamesIn(from), secretNamesIn(to)];
        for (const name of new Set([...secretsBefore, ...secretsAfter])) {
          const change = secretNameRow(secretsBefore.includes(name), secretsAfter.includes(name));
          if (change !== undefined) {
            rows.push({ label: `${key}: ${name}`, ...change, fromOtherFile });
          }
        }
        const fields = new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})]);
        fields.delete('secrets');
        for (const field of fields) {
          for (const change of narrowed(field, from?.[field], to?.[field])) {
            rows.push({
              kind: kindOf(change.from, change.to),
              label: key,
              key: change.path,
              before: valueInFewWords(change.from, 'Not set'),
              after: valueInFewWords(change.to, 'Not set'),
              fromOtherFile,
            });
          }
        }
      }
    }
    if (rows.length > 0) {
      sections.push({ section, title: sectionTitles[section], rows });
    }
  }
  return sections;
}

async function compareSides(
  roots: { readonly before: string; readonly after: string },
  changes: BranchChanges,
): Promise<{ changedProfiles: PreviewedProfile[]; unchangedProfileCount: number }> {
  const [before, after] = await Promise.all([readSide(roots.before), readSide(roots.after)]);
  const moved = new Map(
    changes.changedProfiles.flatMap((change) =>
      change.status === 'renamed' ? [[change.profilePath, change.previousProfilePath] as const] : [],
    ),
  );
  const movedAway = new Set(moved.values());
  const changedProfiles: PreviewedProfile[] = [];
  let unchangedProfileCount = 0;
  for (const [path, now] of after) {
    const previous = moved.get(path);
    const was = before.get(previous ?? path);
    const sections = now.resolved === undefined ? [] : previewSections(was?.resolved, now.resolved, roots);
    const textChanged = was?.text !== now.text;
    const status: PreviewStatus =
      was === undefined ? 'added' : previous !== undefined ? 'renamed' : textChanged ? 'changed' : 'through-reference';
    if (status === 'through-reference' && sections.length === 0 && now.problem === was?.problem) {
      unchangedProfileCount += 1;
      continue;
    }
    changedProfiles.push({
      path,
      name: now.name,
      folder: now.folder,
      status,
      movedFromPath: previous,
      fileOnBranch: now.file,
      problemOnBranch: now.problem,
      problemFixedByBranch: now.problem === undefined ? was?.problem : undefined,
      sections,
      changedFileText: textChanged ? { before: was?.text ?? '', after: now.text } : undefined,
    });
  }
  for (const [path, was] of before) {
    if (!after.has(path) && !movedAway.has(path)) {
      changedProfiles.push({
        path,
        name: was.name,
        folder: was.folder,
        status: 'removed',
        movedFromPath: undefined,
        fileOnBranch: undefined,
        problemOnBranch: undefined,
        problemFixedByBranch: undefined,
        sections: [],
        changedFileText: { before: was.text, after: '' },
      });
    }
  }
  changedProfiles.sort((a, b) => a.path.localeCompare(b.path));
  return { changedProfiles, unchangedProfileCount };
}

// Only reads from GitHub.
export class BranchPreview {
  readonly state = signal<PreviewState>({ kind: 'idle' });
  readonly branches = signal<BranchList>({ kind: 'idle' });

  readonly #github: GitHub;
  readonly #profiles: ProfilesFolderReader;
  readonly #onSignedOut: () => void;
  #latestLoadTurn = 0;
  #latestListingTurn = 0;
  #previewsMade = 0;
  #currentPreviewFolder: string | undefined;

  constructor(github: GitHub, profiles: ProfilesFolderReader, onSignedOut: () => void) {
    this.#github = github;
    this.#profiles = profiles;
    this.#onSignedOut = onSignedOut;
  }

  async listBranches(repository: string): Promise<void> {
    const turn = (this.#latestListingTurn += 1);
    this.branches.value = { kind: 'loading' };
    try {
      const listed = await listBranches(this.#github, repository);
      if (turn === this.#latestListingTurn) {
        this.branches.value = { kind: 'listed', ...listed };
      }
    } catch (error) {
      const message = failureMessage(error, this.#onSignedOut);
      if (turn === this.#latestListingTurn) {
        this.branches.value = { kind: 'failed', message };
      }
    }
  }

  /** A page that shows the same branch again, as on the way back from a comparison, reads nothing. */
  async open(branch: string): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'idle' && state.kind !== 'failed' && state.branch === branch) {
      return;
    }
    await this.#load(branch);
  }

  async refresh(): Promise<void> {
    const state = this.state.value;
    if (state.kind !== 'idle') {
      await this.#load(state.branch);
    }
  }

  async close(): Promise<void> {
    this.#latestLoadTurn += 1;
    this.state.value = { kind: 'idle' };
    await this.#removeCurrentPreviewFolder();
  }

  async #removeCurrentPreviewFolder(): Promise<void> {
    const folder = this.#currentPreviewFolder;
    this.#currentPreviewFolder = undefined;
    if (folder !== undefined) {
      await rm(folder, { recursive: true, force: true });
    }
  }

  async #load(branch: string): Promise<void> {
    const turn = (this.#latestLoadTurn += 1);
    this.state.value = { kind: 'loading', branch };
    this.#previewsMade += 1;
    const folder = `${branchPreviewFolder}/${this.#previewsMade}`;
    const roots = { before: `${folder}/before`, after: `${folder}/after` };
    try {
      const { source, lastSyncedCommit, profilesChangedSinceLastSync } = await this.#profiles.readFolderWithoutSyncing(
        async (profiles, from) => {
          if (from.kind !== 'repository') {
            throw new Error(
              'A preview of a branch needs profiles kept in a GitHub repository. Choose one in Settings.',
            );
          }
          await copyVisibleProfiles(profiles, roots.before);
          await copyVisibleProfiles(profiles, roots.after);
          return {
            source: from,
            lastSyncedCommit: await lastSyncedCommitOf(profiles),
            profilesChangedSinceLastSync: (await profilesChangedSinceSync(profiles)).map(({ file }) => file),
          };
        },
      );
      const place = { repository: source.repository, path: source.path };
      const changes = await readBranchChanges(this.#github, branch, place);
      // The branch has been read by now, so not knowing this leaves only its note out.
      const localProfilesOlderThanDefaultBranch =
        lastSyncedCommit === undefined ||
        (await profilesDifferBetweenCommits(this.#github, lastSyncedCommit, changes.defaultBranchCommit, place).catch(
          (error: unknown) => {
            if (isSignedOut(error)) {
              throw error;
            }
            return false;
          },
        ));
      const changedSharedPreferences = await readSharedPreferenceChanges(this.#github, place, changes);
      if (turn !== this.#latestLoadTurn) {
        await rm(folder, { recursive: true, force: true });
        return;
      }
      await layBranchChangesOver(roots.after, changes);
      const { changedProfiles, unchangedProfileCount } = await compareSides(roots, changes);
      await rm(roots.before, { recursive: true, force: true });
      if (turn !== this.#latestLoadTurn) {
        await rm(folder, { recursive: true, force: true });
        return;
      }
      // The folders change hands at once, so nothing can come between the check above and the new state.
      const old = this.#currentPreviewFolder;
      this.#currentPreviewFolder = folder;
      this.state.value = {
        kind: 'ready',
        branch,
        defaultBranch: changes.defaultBranch,
        branchCommit: changes.branchCommit,
        commitsBehindDefaultBranch: changes.commitsBehindDefaultBranch,
        changedFilesTruncated: changes.changedFilesTruncated,
        localProfilesOlderThanDefaultBranch,
        profilesChangedSinceLastSync,
        changedSharedPreferences,
        branchProfilesFolder: roots.after,
        changedProfiles,
        unchangedProfileCount,
      };
      if (old !== undefined) {
        await rm(old, { recursive: true, force: true });
      }
    } catch (error) {
      const message = failureMessage(error, this.#onSignedOut);
      if (turn === this.#latestLoadTurn) {
        this.state.value = { kind: 'failed', branch, message };
        await this.#removeCurrentPreviewFolder();
      }
      await rm(folder, { recursive: true, force: true });
    }
  }
}
