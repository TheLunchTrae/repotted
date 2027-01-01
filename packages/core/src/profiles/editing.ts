import { realpath } from 'node:fs/promises';

import { z } from 'zod';

import { isRecord } from '../shared/records.js';
import type { OwnerType } from './owner.js';
import { ProfileError } from './profile-error.js';
import { profileFields } from './profile-fields.js';
import { assertProfileTextSize, readProfileFile } from './profile-size.js';
import {
  type Drafts,
  flattenSettings,
  type ResolvedProfile,
  resolveProfile,
  settingsSections,
  sourcesOf,
} from './profile.js';
import {
  definitionSections,
  draftSettings,
  isListSection,
  type ListSection,
  listSections,
  listSectionEntries,
  profile,
  profileFile,
  namesReferencedFile,
  profileReferences,
} from './schema.js';
import { parseYaml } from './yaml-text.js';

type Entry = Readonly<Record<string, unknown>>;

export interface ConfigurationProblem {
  readonly file: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/** Invalid configuration is data in the editor, never a profile that can be planned. */
export interface EditableProfile extends Omit<ResolvedProfile, 'profile'> {
  readonly profile: Readonly<Record<string, unknown>> & { readonly owner_type?: OwnerType | undefined };
  readonly problems?: readonly ConfigurationProblem[];
  readonly rawText?: string;
  readonly unknownFields?: readonly string[];
  readonly entryPositions?: Partial<Record<ListSection, readonly (number | undefined)[]>>;
  readonly draftEntryPositions?: Partial<Record<ListSection, readonly (number | undefined)[]>>;
}

function issues(schema: z.ZodType, value: unknown, file: string): ConfigurationProblem[] {
  return (schema.safeParse(value).error?.issues ?? []).map((issue) => ({
    file,
    path: issue.path,
    message: issue.message,
  }));
}

/** The profile's check sees each list without its drafts and malformed items, so an entry's place there is not its place in the file. */
function atPlaceInFile(
  problem: ConfigurationProblem,
  positions: NonNullable<EditableProfile['entryPositions']>,
): ConfigurationProblem {
  const [list, index, ...rest] = problem.path;
  if (typeof list !== 'string' || !isListSection(list) || typeof index !== 'number') {
    return problem;
  }
  return { ...problem, path: [list, positions[list]?.[index] ?? index, ...rest] };
}

type EditingSources = { -readonly [Key in keyof ResolvedProfile['sources']]: ResolvedProfile['sources'][Key] };

function emptySources(): EditingSources {
  return { ...sourcesOf({ settings: {} }), drafts: { ...sourcesOf({ settings: {} }), unset: {} } };
}

function nameOf(list: ListSection, entry: Entry): string {
  const { key, nameField } = listSectionEntries[list];
  const name = entry[nameField];
  return key(typeof name === 'string' ? name : '');
}

function copySettings(
  target: Record<string, unknown>,
  sources: Pick<EditingSources, (typeof settingsSections)[number]>,
  data: Entry,
  file: string,
): void {
  for (const section of settingsSections) {
    const own = data[section];
    if (isRecord(own)) {
      target[section] = own;
      for (const [path] of flattenSettings(section, own)) {
        sources[section][path.join('.')] = file;
      }
    }
  }
}

/** A readable YAML file always opens, even when its configuration or a definition it references is broken. */
export async function readProfileForEditing(file: string, replacementText?: string): Promise<EditableProfile> {
  const original = replacementText ?? (await readProfileFile(file));
  const resolved = await realpath(file);
  assertProfileTextSize(resolved, original);
  const { known, unknown, unused } = profileFields(parseYaml(original, resolved) ?? {});
  const unknownFields = [...unknown.map(({ path }) => path), ...unused].map((path) => z.core.toDotPath([...path]));
  let failure: unknown;
  try {
    return { ...(await resolveProfile(file, original)), rawText: original, unknownFields };
  } catch (error) {
    failure = error;
    // The tolerant read below preserves known values and reports configuration errors by path.
  }
  const sources = emptySources();
  const problems: ConfigurationProblem[] = [];
  const data = isRecord(known) ? known : {};
  problems.push(...issues(profileFile, known, resolved));
  const merged: Record<string, unknown> = {};
  const drafts: Drafts = {};
  const positions: NonNullable<EditableProfile['entryPositions']> = {};
  const draftPositions: EditableProfile['draftEntryPositions'] = {};
  copySettings(merged, sources, data, resolved);
  const type = data['owner_type'];
  const owner: { readonly type: OwnerType; readonly file: string } | undefined =
    type === 'user' || type === 'organization' ? { type, file: resolved } : undefined;
  const rawDrafts = data['drafts'];
  const validDrafts = !isRecord(rawDrafts)
    ? {}
    : Object.fromEntries(
        Object.entries(rawDrafts).filter(([key, value]) => {
          const field: unknown = Reflect.get(draftSettings.shape, key);
          return field instanceof z.ZodType && field.safeParse(value).success;
        }),
      );
  const parsedDrafts = draftSettings.parse(validDrafts);
  const settings: Record<string, unknown> = {};
  copySettings(settings, sources.drafts, parsedDrafts, resolved);
  Object.assign(drafts, settings);
  if (parsedDrafts.unset !== undefined) {
    drafts.unset = parsedDrafts.unset;
    for (const key of drafts.unset) {
      sources.drafts.unset[key] = resolved;
    }
  }
  for (const list of listSections) {
    const raw = data[list];
    const own = Array.isArray(raw) ? raw : [];
    const applying = own.flatMap((entry, index) =>
      isRecord(entry) && entry['draft'] !== true ? [{ entry, index }] : [],
    );
    if (raw !== undefined) {
      merged[list] = applying.map(({ entry }) => entry);
      positions[list] = applying.map(({ index }) => index);
    }
    for (const { entry } of applying) {
      sources[list][nameOf(list, entry)] = resolved;
    }
    // Draft entries already accept unfinished values; only their identity is required here.
    const ownDrafts = own.flatMap((entry, index) =>
      isRecord(entry) && entry['draft'] === true
        ? [
            {
              entry: { ...entry, name: typeof entry['name'] === 'string' ? entry['name'] : '', draft: true as const },
              index,
            },
          ]
        : [],
    );
    if (list !== 'autolinks' && ownDrafts.length > 0) {
      drafts[list] = ownDrafts.map(({ entry }) => entry);
      draftPositions[list] = ownDrafts.map(({ index }) => index);
      for (const { entry } of ownDrafts) {
        sources.drafts[list][nameOf(list, entry)] = resolved;
      }
    }
  }
  const edited = { ...merged, ...(owner === undefined ? {} : { owner_type: owner.type }) };
  const unique = [
    ...problems,
    ...issues(profile, edited, resolved).map((problem) => atPlaceInFile(problem, positions)),
  ].filter(
    (problem, index, all) =>
      all.findIndex(
        (other) =>
          other.file === problem.file &&
          other.path.join('.') === problem.path.join('.') &&
          other.message === problem.message,
      ) === index,
  );
  if (unique.length === 0 && failure instanceof ProfileError) {
    unique.push(
      ...(failure.problems.length === 0 ? [{ file: resolved, path: [], message: failure.message }] : failure.problems),
    );
  }
  const declaredReferences = data['references'];
  const references: Record<string, unknown> = {};
  if (isRecord(declaredReferences)) {
    for (const section of Object.values(definitionSections)) {
      const paths = declaredReferences[section];
      if (Array.isArray(paths)) {
        references[section] = paths.filter(namesReferencedFile);
      }
    }
  }
  return {
    chain: [resolved],
    profile: edited,
    drafts,
    sources,
    ...(Object.keys(references).length === 0 ? {} : { references: profileReferences.parse(references) }),
    warnings: [],
    owner_source: owner?.file ?? null,
    owner_changes: { user: [], organization: [] },
    problems: unique,
    rawText: original,
    unknownFields,
    entryPositions: positions,
    draftEntryPositions: draftPositions,
  };
}
