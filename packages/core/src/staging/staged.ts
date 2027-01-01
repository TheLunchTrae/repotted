import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Document } from 'yaml';
import { z } from 'zod';

import { type GitHub, parseRepo, repoPattern } from '../github/client.js';
import { type OneTimeChanges, oneTimeChanges } from '../plan/one-time.js';
import { authoritativeSchema, type AuthoritativeSection } from '../plan/ownership.js';
import { createPlan, OwnerMismatchError, type Plan, skippedDrafts } from '../plan/plan.js';
import { closestKnownKey, suggestingKnownKeys } from '../profiles/closest-known-key.js';
import {
  layerSettings,
  type OverriddenSetting,
  type SettingsByKey,
  settingsByKey,
} from '../profiles/layered-settings.js';
import { ProfileError, problemsOnLines } from '../profiles/profile-error.js';
import { profileFields, tidyEditedDocument } from '../profiles/profile-fields.js';
import {
  type Adjust,
  type Drafts,
  editLayer,
  type OverrideWarning,
  editProfile,
  environmentMovedBetweenFolders,
  flattenSettings,
  type Layer,
  parseUnset,
  placeOfUnknownKey,
  previewLayer,
  type ProfileEdit,
  type ProfileSources,
  type ResolvedLayer,
  type ResolvedProfile,
  resolveLayer,
  resolveProfile,
  resolveProfilesTogether,
  settingPath,
  settingsSections,
  setsWhatUnsetNames,
  type UnknownKey,
  unknownKeyWarning,
  type Unset,
  unsetKey,
} from '../profiles/profile.js';
import {
  listSections,
  listSectionEntries,
  entryName,
  isListSection,
  labelKey,
  type Profile,
  profileFile,
  type ProfileFile,
} from '../profiles/schema.js';
import { parseYaml } from '../profiles/yaml-text.js';
import { isDeepEqual } from '../shared/equal.js';
import { isNetworkPath, pathFromFolder, relativeOrDrivePathPattern } from '../shared/file-paths.js';
import { getIn, isRecord, removeAtPathAndPruneEmptyParents } from '../shared/records.js';
import { hiddenCharacterIn, visibleText } from '../shared/visible-text.js';

/**
 * An exclusion key names a whole section, as `pages`; a setting or a group of
 * settings, as `repository.has_wiki` or `actions.selected_actions`; or one
 * entry of a list, as `rulesets/Main`.
 */
type Exclusion = { readonly kind: 'section'; readonly section: string } | Unset;

function parseExclusion(key: string): Exclusion | undefined {
  if (key.includes('/')) {
    return parseUnset(key);
  }
  if (
    Object.hasOwn(profileFile.shape, key) &&
    !['extends', 'drafts', 'owner_type', 'kind', 'apply_to', 'references'].includes(key)
  ) {
    return { kind: 'section', section: key };
  }
  const parts = key.split('.');
  return settingPath(parts) === undefined ? undefined : { kind: 'setting', path: parts };
}

export function assertExclusionKey(key: string, excluded: boolean): void {
  if (parseExclusion(key) === undefined) {
    throw new ProfileError(
      `Cannot ${excluded ? 'exclude' : 'include'} ${key}: it names no section, setting, or list entry, as in repository.has_wiki or rulesets/Main`,
    );
  }
}

/** Two spellings of one environment's or label's name are one exclusion. */
function exclusionKey(key: string): string {
  const exclusion = parseExclusion(key);
  return exclusion?.kind === 'entry' ? unsetKey(exclusion) : key;
}

function namesEntry(exclusion: Exclusion, list: string, name: string): boolean {
  if (exclusion.kind !== 'entry' || exclusion.list !== list) {
    return false;
  }
  const { key } = listSectionEntries[exclusion.list];
  return key(name) === key(exclusion.name);
}

function sets(layer: Readonly<Record<string, unknown>>, exclusion: Exclusion): boolean {
  return exclusion.kind === 'section' ? layer[exclusion.section] !== undefined : setsWhatUnsetNames(layer, exclusion);
}

/** A secret that is deleted is in no entry of its own, so an exclusion would leave it out of nothing. */
function deletesSecretOf(layer: { readonly one_time?: OneTimeChanges | undefined }, exclusion: Exclusion): boolean {
  return (layer.one_time?.deleted_secrets ?? []).some(({ name, environment }) => {
    const [list, entry] = environment === undefined ? ['secrets', name] : ['environments', environment];
    return exclusion.kind === 'section' ? exclusion.section === list : namesEntry(exclusion, list, entry);
  });
}

/** Full ownership deletes entries that no profile names, so leaving one out changes what applies. */
function ownsWhatIsNamed(authoritative: readonly AuthoritativeSection[], exclusion: Exclusion): boolean {
  const named = exclusion.kind === 'section' ? exclusion.section : exclusion.kind === 'entry' ? exclusion.list : null;
  return authoritative.some((section) => section === named);
}

/** Another file, as a staged apply or a batch names it. */
export const namedFile = z
  .string()
  .regex(relativeOrDrivePathPattern, {
    error: ({ input }) =>
      `"${String(input)}" is not a path from this file's folder with / between folders, such as ../profiles/app.yaml, or a path on a local drive, such as D:/profiles/app.yaml`,
  })
  .refine((file) => hiddenCharacterIn(file) === undefined, {
    error: ({ input }) => `"${visibleText(String(input))}" holds a control or invisible character`,
  });

/** As `namedFile` takes it. */
export function pathToNamedFile(folder: string, file: string): string {
  const written = pathFromFolder(folder, file);
  if (isNetworkPath(written)) {
    throw new ProfileError(
      `${file} is on a network share, so only a file on that share can name it, not one in ${folder}`,
    );
  }
  return written;
}

/**
 * The file to name from a folder: its real path, or on Windows the path that
 * was given when the file is on a drive mapped from a network share, which
 * the real path leads to.
 */
export function fileToName(folder: string, realFile: string, givenFile: string): string {
  return isNetworkPath(pathFromFolder(folder, realFile)) ? path.resolve(givenFile) : realFile;
}

const stagedFields = {
  authoritative: authoritativeSchema.optional(),
  apply_to: z.string().regex(repoPattern, 'Use owner/name'),
  exclude: z.array(z.string().min(1)).optional(),
  /** One profile, or several applied in order, later ones overriding earlier ones. */
  extends: z.union([namedFile, z.array(namedFile).min(1)]).optional(),
  /**
   * Every profile the repository uses, in the order they apply, when this
   * apply is of only some of them. It leaves out what the others override.
   */
  assigned_profiles: z.array(namedFile).min(1).optional(),
  one_time: oneTimeChanges.optional(),
};

const stagedShape = { ...profileFile.shape, ...stagedFields };

const stagedFile = z
  .strictObject(stagedShape, { error: suggestingKnownKeys(Object.keys(stagedShape)) })
  .superRefine((value, context) => {
    // Everything a staged apply sets is applied; drafts belong in a profile.
    if (value.drafts !== undefined) {
      context.addIssue({ code: 'custom', message: 'A staged apply cannot hold drafts', path: ['drafts'] });
    }
    for (const list of listSections) {
      for (const [index, entry] of (value[list] ?? []).entries()) {
        if ('draft' in entry) {
          context.addIssue({ code: 'custom', message: 'A staged apply cannot hold drafts', path: [list, index] });
        }
      }
    }
    const seen = new Set<string>();
    for (const [index, key] of (value.exclude ?? []).entries()) {
      const exclusion = parseExclusion(key);
      if (exclusion === undefined) {
        context.addIssue({
          code: 'custom',
          message: `${key} names no section, setting, or list entry, as in repository.has_wiki or rulesets/Main`,
          path: ['exclude', index],
        });
        continue;
      }
      if (seen.has(exclusionKey(key))) {
        context.addIssue({ code: 'custom', message: `${key} is excluded more than once`, path: ['exclude', index] });
      }
      seen.add(exclusionKey(key));
      if (sets(value, exclusion) || deletesSecretOf(value, exclusion)) {
        context.addIssue({
          code: 'custom',
          message: `${key} is both excluded and edited; keep one`,
          path: ['exclude', index],
        });
      }
    }
  });

type StagedFile = z.infer<typeof stagedFile>;

function withoutExclusion(data: unknown, exclusion: Exclusion): unknown {
  if (!isRecord(data)) {
    return data;
  }
  if (exclusion.kind !== 'entry') {
    const kept = structuredClone(data);
    removeAtPathAndPruneEmptyParents(kept, exclusion.kind === 'section' ? [exclusion.section] : exclusion.path);
    return kept;
  }
  const entries = data[exclusion.list];
  return Array.isArray(entries)
    ? {
        ...data,
        [exclusion.list]: entries.filter(
          (entry: unknown) =>
            !isRecord(entry) || !namesEntry(exclusion, exclusion.list, entryName(exclusion.list, entry)),
        ),
      }
    : data;
}

function excluding(
  exclude: readonly string[],
  authoritative: readonly AuthoritativeSection[],
  aliases: string[],
): Adjust {
  return (data) => {
    aliases.length = 0;
    const labels = isRecord(data) && Array.isArray(data['labels']) ? data['labels'] : [];
    for (const entry of labels) {
      if (!isRecord(entry) || typeof entry['name'] !== 'string') {
        continue;
      }
      const previous = Array.isArray(entry['renamed_from'])
        ? entry['renamed_from'].filter((name): name is string => typeof name === 'string')
        : [];
      const names = [entry['name'], ...previous];
      if (names.some((name) => exclude.some((key) => exclusionKey(key) === `labels/${labelKey(name)}`))) {
        aliases.push(...names.map((name) => `labels/${name}`));
      }
    }
    const renamed = new Set(aliases.map(exclusionKey));
    const unmatched: string[] = [];
    const left = [...new Set([...exclude, ...aliases])].reduce<unknown>((current, key) => {
      const exclusion = parseExclusion(key);
      if (exclusion === undefined) {
        return current;
      }
      const next = withoutExclusion(current, exclusion);
      if (isDeepEqual(next, current) && !renamed.has(exclusionKey(key)) && !ownsWhatIsNamed(authoritative, exclusion)) {
        unmatched.push(key);
      }
      return next;
    }, data);
    return { data: left, unmatched };
  };
}

interface StagedRead {
  readonly own: StagedFile;
  readonly aliases: readonly string[];
  readonly layer: ProfileFile;
  readonly adjust: Adjust;
  readonly listedProfiles: readonly string[];
  /** What all of the repository's profiles give together, when the file names them. */
  readonly assignedSettings: SettingsByKey | undefined;
  /** Those profiles by their real paths, in order, when this apply's own profiles are all among them. */
  readonly assignedProfiles: readonly string[] | undefined;
  readonly unknownKeysOfAssigned: readonly UnknownKey[];
  /** The keys of what this apply's profiles set and the repository gets from another of its profiles instead. */
  readonly leftToOtherProfiles: readonly string[];
}

function sameWithout(keys: readonly string[], data: unknown): unknown {
  return keys.reduce<unknown>((left, key) => {
    const exclusion = parseExclusion(key);
    return exclusion === undefined ? left : withoutExclusion(left, exclusion);
  }, data);
}

/** What the one-off edits set stays, since they apply over every profile. */
async function withoutWhatOthersOverride(
  read: StagedRead,
  folder: string,
  listedProfiles: readonly string[],
): Promise<StagedRead> {
  const assigned = read.own.assigned_profiles?.map((profile) => path.resolve(folder, profile));
  if (assigned === undefined || listedProfiles.length === 0) {
    return read;
  }
  const { settings: assignedSettings, layers, unknownKeys: unknownKeysOfAssigned } = await layerSettings(assigned);
  if (!listedProfiles.every((profile) => layers.has(profile))) {
    return { ...read, assignedSettings, unknownKeysOfAssigned };
  }
  const applied = settingsByKey((await resolveProfilesTogether(listedProfiles)).profile);
  const leftToOtherProfiles = [...applied].flatMap(([key, value]) => {
    const exclusion = parseExclusion(key);
    return isDeepEqual(assignedSettings.get(key), value) || (exclusion !== undefined && sets(read.own, exclusion))
      ? []
      : [key];
  });
  return {
    ...read,
    assignedSettings,
    assignedProfiles: [...layers.keys()],
    unknownKeysOfAssigned,
    leftToOtherProfiles,
    adjust: (data) => read.adjust(sameWithout(leftToOtherProfiles, data)),
  };
}

/** Its schema refuses a section it doesn't know. */
const leavesSectionsToSchema = { keepsUnknownSections: true };

function tidyStagedDocument(document: Document): void {
  tidyEditedDocument(document, leavesSectionsToSchema);
}

const stagedLayer: Layer<StagedRead> = {
  noun: 'staged apply',
  schema: stagedFile.transform((own): StagedRead => {
    const {
      apply_to: _repository,
      authoritative = [],
      assigned_profiles: _assigned,
      exclude = [],
      extends: listed,
      one_time: _oneTime,
      ...layer
    } = own;
    const aliases: string[] = [];
    return {
      own,
      aliases,
      layer,
      adjust: excluding(exclude, authoritative, aliases),
      listedProfiles: listed === undefined ? [] : typeof listed === 'string' ? [listed] : listed,
      assignedSettings: undefined,
      assignedProfiles: undefined,
      unknownKeysOfAssigned: [],
      leftToOtherProfiles: [],
    };
  }),
  unknownFields: (data) => profileFields(data, leavesSectionsToSchema).unknown,
  settle: withoutWhatOthersOverride,
  ownTopLevelKeys: new Set(['exclude', 'authoritative', 'assigned_profiles', 'one_time']),
  tidyBeforeSave: tidyStagedDocument,
  check: () => undefined,
};

function unmatchedWarning(key: string): string {
  return `Excluding ${key} leaves nothing out, since the profile sets nothing it names`;
}

function namesSource(exclusion: Exclusion, section: string, name: string): boolean {
  if (exclusion.kind === 'section') {
    return exclusion.section === section;
  }
  if (exclusion.kind === 'entry') {
    return namesEntry(exclusion, section, name);
  }
  const [owner, ...rest] = exclusion.path;
  const named = rest.join('.');
  return owner === section && (name === named || name.startsWith(`${named}.`));
}

type Sources = Omit<ProfileSources, 'drafts'>;

function sourcesWithoutExclusions(sources: Sources, exclusions: readonly Exclusion[]): Sources {
  const kept = Object.entries(sources).map(([section, files]): [string, Record<string, string>] => [
    section,
    Object.fromEntries(
      Object.entries(files).filter(([name]) => !exclusions.some((exclusion) => namesSource(exclusion, section, name))),
    ),
  ]);
  // Every section is replaced; the spread only gives the result its sections' type.
  return { ...sources, ...Object.fromEntries(kept) };
}

export interface StagedApply {
  readonly authoritative: readonly AuthoritativeSection[];
  readonly file: string;
  readonly repository: string;
  /**
   * The profiles it starts from, as real paths, in the order they apply; later
   * ones override earlier ones. Empty when it starts from the repository as it is.
   */
  readonly profiles: readonly string[];
  readonly exclude: readonly string[];
  readonly one_time?: OneTimeChanges;
  readonly chain: readonly string[];
  readonly profile: Profile;
  readonly linked_environments?: ResolvedProfile['linked_environments'];
  /** The drafts of the profile it starts from. The staged apply itself holds none. */
  readonly drafts: Drafts;
  /** What stops each of those drafts from applying as it stands, and each variable that looks like a secret. */
  readonly warnings: readonly string[];
  readonly unknown_keys?: ResolvedProfile['unknown_keys'];
  readonly sources: ProfileSources;
}

async function readStagedFile(file: string): Promise<StagedFile> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new ProfileError(`Cannot read staged apply ${file}`, { cause: error });
  }
  const result = stagedFile.safeParse(parseYaml(text, file) ?? {});
  if (!result.success) {
    throw new ProfileError(`${file} is not a valid staged apply:\n${problemsOnLines(result.error)}`);
  }
  return result.data;
}

function staged({
  head: { own, leftToOtherProfiles },
  resolved,
  unmatched,
  listedProfiles,
  overrideWarnings,
}: ResolvedLayer<StagedRead>): StagedApply {
  const exclude = own.exclude ?? [];
  const exclusions = [...exclude, ...leftToOtherProfiles].flatMap((key) => parseExclusion(key) ?? []);
  const { drafts, ...settled } = resolved.sources;
  return {
    file: resolved.chain[0] ?? '',
    repository: own.apply_to,
    authoritative: own.authoritative ?? [],
    profiles: listedProfiles,
    exclude,
    ...(own.one_time === undefined ? {} : { one_time: own.one_time }),
    chain: resolved.chain,
    profile: resolved.profile,
    ...(resolved.linked_environments === undefined ? {} : { linked_environments: resolved.linked_environments }),
    drafts: resolved.drafts,
    warnings: [
      ...resolved.warnings,
      ...overrideWarnings.map((warning) => warning.message),
      ...unmatched.map(unmatchedWarning),
    ],
    ...(resolved.unknown_keys === undefined ? {} : { unknown_keys: resolved.unknown_keys }),
    sources: { ...sourcesWithoutExclusions(settled, exclusions), drafts },
  };
}

/** A profile that changes after an exclusion was added may set nothing it names, which is a warning. */
export async function resolveStagedApply(file: string): Promise<StagedApply> {
  return staged(await resolveLayer(file, stagedLayer));
}

/** Each profile as the staged apply names it, from its own folder. Refuses one that doesn't resolve. */
async function pathsFrom(file: string, profiles: readonly string[]): Promise<string[]> {
  const folder = await realpath(path.dirname(path.resolve(file))).catch(() => path.dirname(path.resolve(file)));
  const relativePaths: string[] = [];
  for (const profile of profiles) {
    const base = (await resolveProfile(profile)).chain[0] ?? path.resolve(profile);
    relativePaths.push(pathToNamedFile(folder, fileToName(folder, base, profile)));
  }
  return relativePaths;
}

/**
 * `profiles` apply in order, later ones overriding earlier ones; none starts
 * from the repository as it is. The file must not exist yet, so a staged apply
 * in progress is never lost, and nothing is written when the profiles don't
 * resolve, alone or together.
 */
export async function createStagedApply(
  file: string,
  repository: string,
  profiles: readonly string[],
  authoritative: readonly AuthoritativeSection[] = [],
  /** One-off edits it starts with, as a profile writes them. */
  edits: Readonly<Record<string, unknown>> = {},
  oneTime: OneTimeChanges = {},
): Promise<StagedApply> {
  const repo = parseRepo(repository);
  const lines = [
    '# A staged apply: one-off edits for one apply to one repository.',
    profiles.length > 1
      ? '# The profiles it extends apply in order and stay as they are.'
      : '# The profile it extends stays as it is unless these edits are saved to it.',
  ];
  const data: Record<string, unknown> = {
    apply_to: `${repo.owner}/${repo.name}`,
    ...(authoritative.length === 0 ? {} : { authoritative }),
  };
  const shared = Object.keys(edits).filter((key) => Object.hasOwn(stagedFields, key));
  if (shared.length > 0) {
    throw new ProfileError(`One-off edits cannot set ${shared.join(', ')}`);
  }
  if (profiles.length > 1) {
    await resolveProfilesTogether(profiles);
  }
  if (profiles.length > 0) {
    const relativePaths = await pathsFrom(file, profiles);
    data['extends'] = relativePaths.length === 1 ? relativePaths[0] : relativePaths;
  }
  const document = new Document({
    ...data,
    ...(Object.keys(oneTime).length === 0 ? {} : { one_time: oneTime }),
    ...edits,
  });
  tidyStagedDocument(document);
  try {
    await writeFile(file, `${lines.join('\n')}\n${document.toString({ lineWidth: 0 })}`, { flag: 'wx' });
  } catch (error) {
    throw new ProfileError(`Cannot start a staged apply in ${file}`, { cause: error });
  }
  try {
    return await resolveStagedApply(file);
  } catch (error) {
    await rm(file, { force: true });
    throw error;
  }
}

export type StagedEdit =
  | ProfileEdit
  | { readonly exclude: string; readonly excluded: boolean }
  | { readonly authoritative: readonly AuthoritativeSection[] }
  /** Every profile the repository uses, in order, so an apply of some of them leaves out what the others override. */
  | { readonly assignedProfiles: readonly string[] };

/** The file changes only when the result is a valid staged apply. */
export async function editStagedApply(file: string, edits: readonly StagedEdit[]): Promise<StagedApply> {
  const assignedPaths = new Map<StagedEdit, string[]>();
  for (const edit of edits) {
    if ('assignedProfiles' in edit) {
      assignedPaths.set(edit, await pathsFrom(file, edit.assignedProfiles));
    }
  }
  const fileEdits = ({ own }: StagedRead): ProfileEdit[] => {
    const exclude = [...(own.exclude ?? [])];
    const profileEdits: ProfileEdit[] = [];
    for (const edit of edits) {
      if ('authoritative' in edit) {
        profileEdits.push({ path: ['authoritative'], value: authoritativeSchema.parse(edit.authoritative) });
        continue;
      }
      if ('assignedProfiles' in edit) {
        const assigned = assignedPaths.get(edit) ?? [];
        profileEdits.push({ path: ['assigned_profiles'], value: assigned.length === 0 ? undefined : assigned });
        continue;
      }
      if (!('exclude' in edit)) {
        profileEdits.push(edit);
        continue;
      }
      assertExclusionKey(edit.exclude, edit.excluded);
      const index = exclude.findIndex((key) => exclusionKey(key) === exclusionKey(edit.exclude));
      if (edit.excluded && index === -1) {
        exclude.push(edit.exclude);
      } else if (!edit.excluded && index !== -1) {
        exclude.splice(index, 1);
      }
    }
    if (!isDeepEqual(exclude, own.exclude ?? [])) {
      profileEdits.push({ path: ['exclude'], value: exclude.length === 0 ? undefined : exclude });
    }
    return profileEdits;
  };
  const added = new Set(
    edits.flatMap((edit) => ('exclude' in edit && edit.excluded ? [exclusionKey(edit.exclude)] : [])),
  );
  return staged(
    await editLayer(file, fileEdits, {
      ...stagedLayer,
      check: ({ unmatched }) => {
        // A new exclusion that leaves nothing out is most likely a mistyped name.
        const missed = unmatched.find((key) => added.has(exclusionKey(key)));
        if (missed !== undefined) {
          throw new ProfileError(`Cannot exclude ${missed}: the profile it starts from sets nothing it names`);
        }
      },
    }),
  );
}

const copiedEditKeys = ['owner_type', ...settingsSections, ...listSections] as const;

/**
 * `to` takes the one-off edits of `from` in place of its own. What it applies
 * to, starts from, leaves out, and owns stays. The file changes only when the
 * result is a valid staged apply.
 */
export async function copyStagedEdits(from: string, to: string): Promise<StagedApply> {
  const { layer, own } = (await resolveLayer(from, stagedLayer)).head;
  const uncopied = [
    ...Object.keys(layer).filter((key) => !(copiedEditKeys as readonly string[]).includes(key)),
    ...(own.one_time === undefined ? [] : ['one_time']),
  ];
  if (uncopied.length > 0) {
    throw new ProfileError(`Cannot copy the edits of ${from}: it sets ${uncopied.join(', ')}`);
  }
  const [folder, destination] = [path.dirname(await realpath(from)), path.dirname(await realpath(to))];
  const edits = copiedEditKeys.map((key): ProfileEdit => ({
    path: [key],
    value:
      key === 'environments'
        ? layer.environments?.map((entry) => environmentMovedBetweenFolders(entry, folder, destination))
        : layer[key],
  }));
  return staged(await editLayer(to, edits, stagedLayer));
}

/** Nothing is written, so an editor can show what its unsaved edits give before it saves them. */
export async function previewStagedApply(
  file: string,
  edits: readonly ProfileEdit[],
): Promise<{ before: StagedApply; after: StagedApply }> {
  const { before, after } = await previewLayer(file, edits, stagedLayer);
  return { before: staged(before), after: staged(after) };
}

/** `folders` are the staged apply's and the profile's; without them, the edits clear what the layer sets. */
function layerEdits(layer: ProfileFile, folders?: { readonly from: string; readonly to: string }): ProfileEdit[] {
  const clear = folders === undefined;
  const edits: ProfileEdit[] = [];
  for (const section of settingsSections) {
    const settings: unknown = layer[section];
    if (!isRecord(settings)) {
      continue;
    }
    for (const [setting, value] of flattenSettings(section, settings)) {
      edits.push({ path: [section, ...setting], value: clear ? undefined : value });
    }
  }
  if (layer.autolinks !== undefined) {
    throw new ProfileError('Cannot save autolinks to a profile from a staged apply; copy them into the profile file');
  }
  for (const list of ['actions_policies', 'rulesets', 'environments', 'variables', 'secrets', 'labels'] as const) {
    for (const entry of layer[list] ?? []) {
      edits.push({
        list,
        name: entry.name,
        entry: clear ? undefined : environmentMovedBetweenFolders(entry, folders.from, folders.to),
      });
    }
  }
  return edits;
}

/** Saved to a profile, these would stop applying, since `later` is laid over it. */
function editsOverriddenBy(later: Profile, edits: readonly ProfileEdit[]): string[] {
  return edits.flatMap((edit) => {
    if ('path' in edit) {
      const [section, setting] = edit.path;
      const replacesSite =
        section === 'pages' && later.pages !== undefined && (later.pages.absent === true) !== (setting === 'absent');
      return replacesSite || getIn(later, edit.path) !== undefined ? [edit.path.join('.')] : [];
    }
    const { key } = listSectionEntries[edit.list];
    return later[edit.list]?.some((entry) => key(entry.name) === key(edit.name)) === true
      ? [`${edit.list}/${edit.name}`]
      : [];
  });
}

/**
 * Exclusions stay in the staged apply: they say what this apply leaves out,
 * which a profile cannot say. When the second write fails, the profile already
 * holds the edits and the staged apply still sets the same values, so it
 * resolves the same either way. The second write is refused, as a failed one,
 * when another program changed the staged apply's edits after the first read,
 * since clearing them would lose a change no profile holds.
 */
export async function saveStagedEdits(file: string): Promise<StagedApply> {
  const read = await resolveLayer(file, stagedLayer);
  const before = staged(read);
  if (before.one_time !== undefined) {
    throw new ProfileError(
      `${file} renames entries or deletes secrets, which a profile cannot do, so copy its edits by hand`,
    );
  }
  // Only a repository's own settings name one, and they are always the last file.
  const ownSettings = before.profile.apply_to === undefined ? undefined : before.profiles.at(-1);
  const sources = ownSettings === undefined ? before.profiles : before.profiles.slice(0, -1);
  const kinds = await Promise.all(sources.map(async (source) => (await resolveProfile(source)).kind));
  const [base, ...more] = sources.filter((_, index) => kinds[index] !== 'variable');
  if (base === undefined) {
    const start =
      sources.length > 0
        ? 'shared variables alone'
        : ownSettings === undefined
          ? 'the repository as it is'
          : `the own settings of ${before.repository} alone`;
    throw new ProfileError(`${file} starts from ${start}, so it has no profile to save edits to`);
  }
  if (more.length > 0) {
    throw new ProfileError(
      `${file} starts from ${more.length + 1} profiles, so it has no one profile to save edits to; copy them into the profile they belong in`,
    );
  }
  const layer = read.head.layer;
  const edits = layerEdits(layer, { from: path.dirname(before.file), to: path.dirname(base) });
  if (edits.length === 0) {
    return before;
  }
  // `absent` replaces a whole Pages site when files merge, but an edit sets one key of the profile.
  const pages = (await resolveProfile(base)).profile.pages;
  if (layer.pages !== undefined && pages !== undefined && (layer.pages.absent === true) !== (pages.absent === true)) {
    throw new ProfileError(
      'Cannot save a change between a Pages site and no Pages site to a profile; change pages in the profile file',
    );
  }
  const overridden =
    ownSettings === undefined ? [] : editsOverriddenBy((await resolveProfile(ownSettings)).profile, edits);
  if (overridden.length > 0) {
    throw new ProfileError(
      `Cannot save ${overridden.join(', ')} to a profile: the own settings of ${before.repository} set it too and win, so change it there`,
    );
  }
  const assigned = read.head.assignedProfiles ?? sources;
  for (const later of assigned.slice(assigned.indexOf(base) + 1)) {
    const overriddenThere = editsOverriddenBy((await resolveProfile(later)).profile, edits);
    if (overriddenThere.length > 0) {
      throw new ProfileError(
        `Cannot save ${overriddenThere.join(', ')} to a profile: ${later} applies after it, sets it too and wins, so change it there`,
      );
    }
  }
  await editProfile(base, edits);
  const cleared = await editLayer(
    file,
    (head) => {
      if (!isDeepEqual(head.layer, read.head.layer)) {
        throw new ProfileError(
          `${file} changed after its edits were read, so they are saved to ${base} but not cleared from ${file}`,
        );
      }
      return layerEdits(layer);
    },
    stagedLayer,
  );
  return staged(cleared);
}

export interface PlanExclusion {
  /** The change's index in the plan's changes. */
  readonly change: number;
  /** Null for the whole change, as for a ruleset. */
  readonly field: string | null;
  readonly key: string;
  /**
   * Whether the staged apply's own edits set what the key names. Such a value
   * is left out by undoing the edit, since a staged apply refuses to exclude
   * what it edits.
   */
  readonly edited: boolean;
}

export interface StagedPlan {
  readonly staged: StagedApply;
  readonly plan: Plan;
  readonly exclusions: readonly PlanExclusion[];
  /** What the profiles set that the plan doesn't write, since a profile that applies later sets it otherwise. */
  readonly overridden: readonly OverriddenSetting[];
}

export function stagedExcludes(staged: StagedApply, key: string): boolean {
  return staged.exclude.some((excluded) => exclusionKey(excluded) === exclusionKey(key));
}

/** What stands in the staged apply itself, or that a warning names already, isn't said again. */
async function overriddenInApply(
  staged: StagedApply,
  { own, assignedProfiles }: StagedRead,
  warnings: readonly OverrideWarning[],
): Promise<OverriddenSetting[]> {
  const assigned = assignedProfiles ?? staged.profiles;
  if (assigned.length < 2) {
    return [];
  }
  const isNamed = (key: string): boolean => {
    const exclusion = parseExclusion(key);
    return (
      exclusion !== undefined &&
      (sets(own, exclusion) ||
        warnings.some(({ section, key: name }) =>
          name === undefined
            ? key.startsWith(`${section}.`)
            : isListSection(section) && namesEntry(exclusion, section, name),
        ))
    );
  };
  return (await layerSettings(assigned)).overridden.filter(
    ({ key, profile }) => staged.profiles.includes(profile) && !stagedExcludes(staged, key) && !isNamed(key),
  );
}

/**
 * Full ownership in an apply of some of a repository's profiles removes
 * nothing that another of them supplies.
 */
function suppliedByOtherProfiles({ assignedSettings }: StagedRead, { authoritative, profile }: StagedApply): string[] {
  const applied = settingsByKey(profile);
  return [...(assignedSettings ?? [])].flatMap(([key, entry]) => {
    const [section] = key.split('/', 1);
    if (applied.has(key) || !authoritative.some((owned) => owned === section)) {
      return [];
    }
    const renamedFrom = getIn(entry, ['renamed_from']);
    return [key, ...(Array.isArray(renamedFrom) ? renamedFrom.map((name) => `${section}/${String(name)}`) : [])];
  });
}

/**
 * A field in a group gives the whole group, which GitHub writes at once and
 * may tie together, as it ties the OIDC subject's claim keys to its default.
 */
function settingKey(section: string, field: string): string | undefined {
  const [key] = field.split('.');
  return key !== undefined && settingPath([section, key]) !== undefined ? `${section}.${key}` : undefined;
}

function planExclusions(plan: Plan, own: StagedFile): PlanExclusion[] {
  const exclusion = (change: number, field: string | null, key: string | undefined): PlanExclusion[] => {
    const parsed = key === undefined ? undefined : parseExclusion(key);
    return key === undefined || parsed === undefined
      ? []
      : [{ change, field, key, edited: sets(own, parsed) || deletesSecretOf(own, parsed) }];
  };
  return plan.changes.flatMap((change, index) => {
    // A branch policy leaves out with its environment.
    if (change.entry !== undefined) {
      return exclusion(index, null, `${change.section}/${change.entry.name}`);
    }
    if (change.section === 'pages') {
      return exclusion(index, null, 'pages');
    }
    return change.fields.flatMap((field) => exclusion(index, field.field, settingKey(change.section, field.field)));
  });
}

/**
 * A skipped key can be a section that is misspelled or in the wrong place, or
 * in an entry of one, and full ownership would delete what it was meant to list.
 */
function refuseToOwnWithUnknownKeys(authoritative: readonly AuthoritativeSection[], keys: readonly UnknownKey[]): void {
  for (const key of keys) {
    const resembled = closestKnownKey(key.key, authoritative);
    const affected =
      key.path.length === 1 || !key.holdsSingleValue
        ? authoritative
        : authoritative.filter((section) => section === key.path[0] || section === resembled);
    if (affected.length > 0) {
      const problem = `Full ownership of ${affected.join(', ')} deletes what no profile lists, and Repotted doesn't know the key ${placeOfUnknownKey(key)}.`;
      throw new ProfileError(
        visibleText(
          `${problem} ${key.suggestion ?? 'It may have been meant to list something.'} Correct or remove it first.`,
        ),
      );
    }
  }
}

/**
 * `accept` sees the staged apply as the plan's one read of its file finds it,
 * before GitHub is read, and throws to refuse it.
 */
export async function planStagedApply(
  github: GitHub,
  file: string,
  accept: (staged: StagedApply) => void = () => undefined,
): Promise<StagedPlan> {
  const read = await resolveLayer(file, stagedLayer);
  const resolved = staged(read);
  accept(resolved);
  const skippedKeys = resolved.unknown_keys ?? [];
  refuseToOwnWithUnknownKeys(resolved.authoritative, [...skippedKeys, ...read.head.unknownKeysOfAssigned]);
  const keptFromOwnership = [
    ...new Set([...resolved.exclude, ...read.head.aliases, ...suppliedByOtherProfiles(read.head, resolved)]),
  ];
  const created = await createPlan(
    github,
    parseRepo(resolved.repository),
    resolved.profile,
    skippedDrafts(resolved.drafts),
    {
      ...(resolved.authoritative.length === 0 ? {} : { authoritative: resolved.authoritative }),
      ...(keptFromOwnership.length === 0 ? {} : { exclude: keptFromOwnership }),
    },
    resolved.one_time,
  ).catch((error: unknown) => {
    // With no profile, the owner type came with the edits, so there is no profile to copy.
    if (error instanceof OwnerMismatchError && resolved.profiles.length === 0) {
      throw new OwnerMismatchError(parseRepo(resolved.repository), error.profile, error.repository, 'edits');
    }
    throw error;
  });
  // Live reads can overlap a source edit. Do not return a plan whose inputs
  // have already changed, including rename aliases protected by exclusions.
  const latest = await resolveLayer(file, stagedLayer);
  const current = staged(latest);
  const inputs = (value: StagedApply, head: StagedRead): unknown => [
    value.repository,
    value.profiles,
    value.profile,
    value.authoritative,
    value.exclude,
    value.one_time,
    head.aliases,
    suppliedByOtherProfiles(head, value),
  ];
  if (!isDeepEqual(inputs(resolved, read.head), inputs(current, latest.head))) {
    throw new ProfileError('The staged apply or its sources changed while GitHub was being read. Review a fresh plan.');
  }
  const plan = {
    ...created,
    source: { staged: resolved.file },
    warnings: [
      ...created.warnings,
      ...skippedKeys.map((key) => ({ message: unknownKeyWarning(key) })),
      ...read.overrideWarnings,
      ...read.unmatched.map((exclusion) => ({ exclusion, message: unmatchedWarning(exclusion) })),
    ],
  };
  return {
    staged: resolved,
    plan,
    exclusions: planExclusions(plan, read.head.own),
    overridden: await overriddenInApply(resolved, read.head, read.overrideWarnings),
  };
}

/** All that `planStagedApply` works from except what it reads from GitHub, as text to compare. */
export async function planInputsBesidesGitHub(file: string): Promise<string> {
  const text = await readFile(file, 'utf8');
  const read = await resolveLayer(file, stagedLayer);
  const resolved = staged(read);
  return JSON.stringify([
    text,
    resolved,
    read.head.aliases,
    read.head.unknownKeysOfAssigned,
    suppliedByOtherProfiles(read.head, resolved),
    await overriddenInApply(resolved, read.head, read.overrideWarnings),
  ]);
}

/** A label is left out under its old names too, since applying it would rename the label that has one. */
function renamesLabelThatIsNamed(profile: StagedApply['profile'], exclusion: Exclusion): boolean {
  return (profile.labels ?? []).some((label) =>
    (('renamed_from' in label ? label.renamed_from : undefined) ?? []).some((oldName) =>
      namesEntry(exclusion, 'labels', oldName),
    ),
  );
}

/** Whether excluding the key would leave anything out that isn't left out already. */
export function stagedCanExclude(staged: StagedApply, key: string): boolean {
  const exclusion = parseExclusion(key);
  return (
    exclusion !== undefined &&
    !stagedExcludes(staged, key) &&
    (sets(staged.profile, exclusion) ||
      renamesLabelThatIsNamed(staged.profile, exclusion) ||
      ownsWhatIsNamed(staged.authoritative, exclusion))
  );
}

export async function discardStagedApply(file: string): Promise<void> {
  await readStagedFile(file);
  await rm(file);
}

export async function stagedRepository(file: string): Promise<string> {
  return (await readStagedFile(file)).apply_to;
}
