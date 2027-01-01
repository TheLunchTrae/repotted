import type { Dirent } from 'node:fs';
import { mkdir, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';

import {
  type Document,
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  stringify,
  visit,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import { z } from 'zod';

import { unknownKeys } from '#unknown-key-handling';

import { repoPattern } from '../github/client.js';
import { isDeepEqual } from '../shared/equal.js';
import { pathFromFolder } from '../shared/file-paths.js';
import { errorCode, replaceFile } from '../shared/files.js';
import { deepFrozen, RecentResults } from '../shared/recent-results.js';
import { getIn, isRecord } from '../shared/records.js';
import { visibleText } from '../shared/visible-text.js';
import type { ConfigurationProblem } from './editing.js';
import { variableReferencesOf, withLinkedVariables, withRewrittenVariableReferences } from './environment-variables.js';
import { describeOwnerType, draftOwnerConflicts, type OwnerConflict, ownerConflicts, type OwnerType } from './owner.js';
import { ProfileError, problemsOnLines } from './profile-error.js';
import {
  documentText,
  moveLeadingCommentAndBlankLine,
  profileFields,
  removeTopLevelKey,
  tidyEditedDocument,
  type UnknownField,
  unknownFieldMessage,
} from './profile-fields.js';
import { assertProfileTextSize, readProfileFile } from './profile-size.js';
import {
  actionsSettings,
  type ActionPolicyEntry,
  type DefinitionKind,
  definitionSectionOf,
  definitionSections,
  profileReferences,
  type AutolinkEntry,
  customProperties,
  type DraftAutolink,
  type DraftEntry,
  duplicateEntries,
  type ListSection,
  listSections,
  listSectionEntries,
  entryName,
  type EnvironmentEntryInFile,
  environmentKey,
  isListSection,
  type LabelEntry,
  labelKey,
  mergeSettings as mergeSettingsSchema,
  type NamedEntry,
  pagesSite,
  profile,
  type Profile,
  profileFile,
  type ProfileFile,
  profileFileKind,
  type ProfileFileKind,
  repositorySettings,
  ruleset,
  type RulesetEntry,
  type RulesetTarget,
  type SecretEntry,
  securitySettings,
  type ValueProblem,
  type Variable,
  type VariableEntry,
} from './schema.js';
import { activeProfileSettings, activeSettings } from './setting-dependencies.js';
import { variablesLikeSecrets } from './variable-values.js';
import { parseYaml, yamlDocument, yamlDocumentIfValid } from './yaml-text.js';

function schemaError(source: string, noun: string, issues: z.core.$ZodIssue[]): ProfileError {
  return new ProfileError(
    `${visibleText(source)} is not a valid ${noun}:\n${problemsOnLines(new z.ZodError(issues))}`,
    {
      problems: issues.map((issue) => ({ file: source, path: issue.path, message: issue.message })),
    },
  );
}

/** For a profile merged from several files, whose problems can each be in another one. */
function mergedProfileError(source: string, problems: readonly ConfigurationProblem[]): ProfileError {
  const lines = problems.flatMap(({ file, path: at, message }) => [
    `✖ ${message}`,
    ...(at.length === 0 ? [] : [`  → at ${z.core.toDotPath(at)}${file === source ? '' : ` in ${file}`}`]),
  ]);
  return new ProfileError(`${visibleText(source)} is not a valid profile:\n${lines.map(visibleText).join('\n')}`, {
    problems,
  });
}

type OwnProfile = Omit<ProfileFile, ListSection | 'drafts'> & {
  autolinks?: AutolinkEntry[] | undefined;
  actions_policies?: ActionPolicyEntry[] | undefined;
  rulesets?: RulesetEntry[] | undefined;
  environments?: EnvironmentEntryInFile[] | undefined;
  variables?: VariableEntry[] | undefined;
  secrets?: SecretEntry[] | undefined;
  labels?: LabelEntry[] | undefined;
};

export interface Drafts extends Partial<Record<SettingsSection, Readonly<Record<string, unknown>> | undefined>> {
  autolinks?: DraftAutolink[] | undefined;
  actions_policies?: DraftEntry[] | undefined;
  rulesets?: DraftEntry[] | undefined;
  environments?: DraftEntry[] | undefined;
  variables?: DraftEntry[] | undefined;
  secrets?: DraftEntry[] | undefined;
  labels?: DraftEntry[] | undefined;
  unset?: string[] | undefined;
}

function isDraft(entry: object): boolean {
  return 'draft' in entry && entry.draft === true;
}

function isDraftEntry(entry: object): entry is DraftEntry {
  return isDraft(entry);
}

function isDraftAutolink(entry: object): entry is DraftAutolink {
  return isDraft(entry);
}

function partition<Entry extends object, Draft extends object>(
  list: readonly (Entry | Draft)[] | undefined,
  draft: (item: Entry | Draft) => item is Draft,
): [Entry[] | undefined, Draft[] | undefined] {
  const entries: Entry[] = [];
  const drafts: Draft[] = [];
  for (const item of list ?? []) {
    if (draft(item)) {
      drafts.push(item);
    } else {
      entries.push(item);
    }
  }
  // An empty list stays as written, but a list of only drafts names nothing that applies.
  return [
    list === undefined || (entries.length === 0 && drafts.length > 0) ? undefined : entries,
    drafts.length > 0 ? drafts : undefined,
  ];
}

/**
 * Changes a chain's merged profile before it is checked, so only the result
 * has to be a valid profile. `unmatched` names each part of the change that
 * changed nothing.
 */
export type Adjust = (data: unknown) => { readonly data: unknown; readonly unmatched: readonly string[] };

export interface LayerRead {
  readonly layer: ProfileFile;
  readonly adjust?: Adjust | undefined;
  /**
   * The profiles the file builds on, in order, each resolved from the file's
   * folder; later ones override earlier ones.
   */
  readonly listedProfiles?: readonly string[] | undefined;
}

export interface Layer<Read extends LayerRead> {
  /** As `profile` or `staged apply`, in errors. */
  readonly noun: string;
  /** Checks the whole file and yields its layer, its adjust, and anything else the file says, from one parse. */
  readonly schema: z.ZodType<Read>;
  /** The keys in a file that `schema` would drop without a word. */
  readonly unknownFields: (data: unknown) => readonly UnknownField[];
  readonly ownTopLevelKeys: ReadonlySet<string>;
  /** Finishes a read that depends on files it doesn't build on, named from the file's folder. */
  readonly settle?: (read: Read, folder: string, listedProfiles: readonly string[]) => Promise<Read>;
  /** What a file that doesn't exist reads as; without it, a missing file is refused. */
  readonly textWhenMissing?: string;
  /** Runs on every save, after the edits, so a save leaves the whole file tidy. */
  readonly tidyBeforeSave?: (document: Document) => void;
  /** Throws when the edited file, resolved, is not one to save. */
  readonly check: (edited: ResolvedLayer<Read>) => void;
}

const ownSettingsHoldNoDrafts = "A repository's own settings cannot hold drafts";

/** What only a repository's own settings can say, and what they can't. */
function ownSettingsProblems(file: ProfileFile): ValueProblem[] {
  if (file.kind === 'repository') {
    return [
      ...(file.apply_to === undefined
        ? [{ path: ['apply_to'], message: "A repository's own settings must name the repository, as owner/name" }]
        : []),
      ...(file.drafts !== undefined || listSections.some((list) => file[list]?.some(isDraft) === true)
        ? [{ path: ['drafts'], message: ownSettingsHoldNoDrafts }]
        : []),
    ];
  }
  return [
    ...(file.apply_to === undefined
      ? []
      : [{ path: ['apply_to'], message: "Only a repository's own settings, of kind repository, name a repository" }]),
    ...(file.actions?.selected_actions?.additional_patterns_allowed === undefined
      ? []
      : [
          {
            path: ['actions', 'selected_actions', 'additional_patterns_allowed'],
            message: "Only a repository's own settings can add to the allowed patterns. Set patterns_allowed instead",
          },
        ]),
  ];
}

const profileLayer: Layer<LayerRead> = {
  noun: 'profile',
  schema: z
    .preprocess((value) => profileFields(value).known, profileFile)
    .superRefine((value, context) => {
      for (const problem of ownSettingsProblems(value)) {
        context.addIssue({ code: 'custom', message: problem.message, path: [...problem.path] });
      }
    })
    .transform((layer) => ({ layer })),
  unknownFields: (data) => profileFields(data).unknown,
  ownTopLevelKeys: new Set(['references', ...Object.keys(profileReferences.shape).map((key) => `references.${key}`)]),
  tidyBeforeSave: tidyEditedDocument,
  check: () => undefined,
};

interface Sourced<Entry> {
  readonly entry: Entry;
  readonly file: string;
}

function mergeByKey(
  list: ListSection,
  base: Sourced<NamedEntry>[] | undefined,
  override: Sourced<NamedEntry>[] | undefined,
): Sourced<NamedEntry>[] | undefined {
  if (base === undefined || override === undefined) {
    return override ?? base;
  }
  const key = ({ entry }: Sourced<NamedEntry>): string => listSectionEntries[list].key(entryName(list, entry));
  const replacements = new Map(override.map((item) => [key(item), item]));
  const merged = base.map((item) => replacements.get(key(item)) ?? item);
  const baseKeys = new Set(base.map(key));
  return [...merged, ...override.filter((item) => !baseKeys.has(key(item)))];
}

type Settings = Record<string, unknown>;

export const settingsSections = ['repository', 'merge', 'actions', 'security', 'custom_properties', 'pages'] as const;

export type SettingsSection = (typeof settingsSections)[number];

const sectionSchemas: Readonly<Record<SettingsSection, z.ZodObject | undefined>> = {
  repository: repositorySettings,
  merge: mergeSettingsSchema,
  actions: actionsSettings,
  security: securitySettings,
  // Custom properties are named by the organization, so any name goes.
  custom_properties: undefined,
  pages: pagesSite.extend({ absent: z.literal(true) }),
};

function unwrapObject(field: unknown): z.ZodObject | undefined {
  const inner = field instanceof z.ZodOptional ? field.unwrap() : field;
  return inner instanceof z.ZodObject ? inner : undefined;
}

/**
 * Keys whose value is itself an object of settings, such as
 * `selected_actions`, merge key by key, one level down, so an override can
 * change one of them and keep the rest.
 */
function groupSchema(section: SettingsSection, key: string): z.ZodObject | undefined {
  return unwrapObject(sectionSchemas[section]?.shape[key]);
}

function isSettingsSection(name: string | undefined): name is SettingsSection {
  return settingsSections.some((section) => section === name);
}

/**
 * One setting, such as `repository.has_wiki` or
 * `actions.selected_actions.verified_allowed`; a group of settings, such as
 * `actions.selected_actions`; or nothing.
 */
export function settingPath(path: readonly string[]): 'setting' | 'group' | undefined {
  const [section, key, inner, ...rest] = path;
  if (!isSettingsSection(section) || key === undefined || rest.length > 0) {
    return undefined;
  }
  const schema = sectionSchemas[section];
  if (schema === undefined) {
    return inner === undefined ? 'setting' : undefined;
  }
  const field: unknown = schema.shape[key];
  if (field === undefined) {
    return undefined;
  }
  const group = groupSchema(section, key);
  if (inner === undefined) {
    return group === undefined ? 'setting' : 'group';
  }
  return group?.shape[inner] === undefined ? undefined : 'setting';
}

export type Unset =
  | { readonly kind: 'setting'; readonly path: readonly string[] }
  | { readonly kind: 'entry'; readonly list: ListSection; readonly name: string };

export function parseUnset(key: string): Unset | undefined {
  const slash = key.indexOf('/');
  if (slash !== -1) {
    const list = key.slice(0, slash);
    const name = key.slice(slash + 1);
    return isListSection(list) && name !== '' ? { kind: 'entry', list, name } : undefined;
  }
  const parts = key.split('.');
  return settingPath(parts) === 'setting' ? { kind: 'setting', path: parts } : undefined;
}

/** Two spellings of one environment's or label's name are one unset. */
export function unsetKey(unset: Unset): string {
  return unset.kind === 'setting'
    ? unset.path.join('.')
    : `${unset.list}/${listSectionEntries[unset.list].key(unset.name)}`;
}

export function setsWhatUnsetNames(layer: Readonly<Record<string, unknown>>, unset: Unset): boolean {
  if (unset.kind === 'setting') {
    return getIn(layer, unset.path) !== undefined;
  }
  const { key, nameField } = listSectionEntries[unset.list];
  const entries: unknown = layer[unset.list];
  return (
    Array.isArray(entries) &&
    entries.some((entry) => {
      const name: unknown = isRecord(entry) ? entry[nameField] : undefined;
      return typeof name === 'string' && key(name) === key(unset.name);
    })
  );
}

function unsetProblems(keys: readonly string[] | undefined, drafts: Readonly<Record<string, unknown>>): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const key of keys ?? []) {
    const unset = parseUnset(key);
    if (unset === undefined) {
      problems.push(
        `${key} in drafts.unset names no setting or list entry, as in repository.has_wiki or rulesets/Main`,
      );
      continue;
    }
    if (seen.has(unsetKey(unset))) {
      problems.push(`${key} is in drafts.unset more than once`);
    }
    seen.add(unsetKey(unset));
    if (setsWhatUnsetNames(drafts, unset)) {
      problems.push(`${key} is both in drafts.unset and changed by a draft; keep one`);
    }
  }
  return problems;
}

/** Finishing a draft whose `drafts.unset` names what the file itself does not set would change nothing there. */
function unsetWarnings(link: Link): string[] {
  return (link.drafts.unset ?? []).flatMap((key) => {
    const unset = parseUnset(key);
    return unset === undefined || setsWhatUnsetNames(link.parsed, unset)
      ? []
      : [
          `Draft unset ${key} in ${path.basename(link.file)}: the file does not set it, so finishing the draft changes nothing`,
        ];
  });
}

interface ParsedLayer<Read extends LayerRead> {
  readonly read: Read;
  readonly own: OwnProfile;
  readonly drafts: Drafts;
  readonly listedProfiles: readonly string[];
  readonly unknownFields: readonly UnknownField[];
}

const parsedTexts = new RecentResults<{ readonly data: unknown }>();

function parsedText(text: string, source?: string): unknown {
  return parsedTexts.get(text, () => {
    assertProfileTextSize(source ?? 'The file', text);
    return { data: parseYaml(text, source) };
  }).data;
}

function parseLayerAfresh<Read extends LayerRead>(text: string, source: string, kind: Layer<Read>): ParsedLayer<Read> {
  const data = parsedText(text, source) ?? {};
  const unknownFields = kind.unknownFields(data);
  const result = kind.schema.safeParse(data);
  const refused = unknownKeys === 'refused' ? unknownFields : [];
  if (!result.success || refused.length > 0) {
    throw schemaError(source, kind.noun, [
      ...refused.map((field) => ({
        code: 'custom' as const,
        path: [...field.path],
        message: unknownFieldMessage(field),
        input: undefined,
      })),
      ...(result.error?.issues ?? []),
    ]);
  }
  const layer = result.data.layer;
  const section = definitionSectionOf(layer.kind);
  if (layer.kind !== undefined && section !== undefined) {
    const extra = Object.keys(layer).filter((key) => !['kind', 'owner_type', section, 'drafts'].includes(key));
    const draftSections = Object.keys(layer.drafts ?? {}).filter((key) => key !== section && key !== 'unset');
    const foreignUnset = (layer.drafts?.unset ?? []).some((key) => {
      const unset = parseUnset(key);
      return unset === undefined || (unset.kind === 'setting' ? unset.path[0] : unset.list) !== section;
    });
    if (extra.length > 0 || draftSections.length > 0 || foreignUnset) {
      throw new ProfileError(
        `${visibleText(source)}: ${layer.kind} definitions may only set that section (${section}), its drafts, and owner_type`,
      );
    }
    const targets = new Set(layer[section]?.map((entry) => listSectionEntries[section].key(entry.name)));
    if (targets.size !== 1) {
      throw new ProfileError(`${visibleText(source)}: ${layer.kind} definitions must describe exactly one target name`);
    }
  }
  const { autolinks, actions_policies, rulesets, environments, variables, secrets, labels, drafts, ...settings } =
    layer;
  const [ownAutolinks, draftAutolinks] = partition<AutolinkEntry, DraftAutolink>(autolinks, isDraftAutolink);
  const [ownPolicies, draftPolicies] = partition<ActionPolicyEntry, DraftEntry>(actions_policies, isDraftEntry);
  const [ownRulesets, draftRulesets] = partition<RulesetEntry, DraftEntry>(rulesets, isDraftEntry);
  const [ownEnvironments, draftEnvironments] = partition<EnvironmentEntryInFile, DraftEntry>(
    environments,
    isDraftEntry,
  );
  const [ownVariables, draftVariables] = partition<VariableEntry, DraftEntry>(variables, isDraftEntry);
  const [ownSecrets, draftSecrets] = partition<SecretEntry, DraftEntry>(secrets, isDraftEntry);
  const [ownLabels, draftLabels] = partition<LabelEntry, DraftEntry>(labels, isDraftEntry);
  const own = {
    autolinks: ownAutolinks,
    actions_policies: ownPolicies,
    rulesets: ownRulesets,
    environments: ownEnvironments,
    variables: ownVariables,
    secrets: ownSecrets,
    labels: ownLabels,
  };
  const ownDrafts = {
    ...drafts,
    autolinks: draftAutolinks,
    actions_policies: draftPolicies,
    rulesets: draftRulesets,
    environments: draftEnvironments,
    variables: draftVariables,
    secrets: draftSecrets,
    labels: draftLabels,
  };
  // Checked in each file, since a merge pairs entries by name and would keep only the last of two.
  const problems = [
    ...listSections.flatMap((list) => duplicateEntries(list, own[list], layer[list], false)),
    ...listSections.flatMap((list) => duplicateEntries(list, ownDrafts[list], layer[list], true)),
    ...unsetProblems(drafts?.unset, ownDrafts).map((message) => ({ path: ['drafts', 'unset'], message })),
  ];
  if (problems.length > 0) {
    throw new ProfileError(
      `${visibleText(source)} is not a valid ${kind.noun}:\n${problems.map(({ message }) => visibleText(`✖ ${message}`)).join('\n')}`,
      { problems: problems.map((problem) => ({ ...problem, file: source })) },
    );
  }
  return {
    read: result.data,
    own: { ...settings, ...own },
    drafts: ownDrafts,
    listedProfiles: result.data.listedProfiles ?? [],
    unknownFields,
  };
}

const parsedProfileLayers = new RecentResults<ParsedLayer<LayerRead>>();

function parseLayer<Read extends LayerRead>(text: string, source: string, kind: Layer<Read>): ParsedLayer<Read> {
  if (!Object.is(kind, profileLayer)) {
    return parseLayerAfresh(text, source, kind);
  }
  const parsed = parsedProfileLayers.get(`${source}\0${text}`, () => parseLayerAfresh(text, source, profileLayer));
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- kind is profileLayer here, so Read is LayerRead
  return parsed as ParsedLayer<Read>;
}

/** `[key]`, or `[group, key]` inside a group such as `selected_actions`. */
type SettingPath = readonly [string] | readonly [string, string];

function isGroup(section: SettingsSection, key: string, value: unknown): value is Readonly<Record<string, unknown>> {
  return groupSchema(section, key) !== undefined && isRecord(value);
}

export function flattenSettings(
  section: SettingsSection,
  settings: Readonly<Record<string, unknown>>,
): [SettingPath, unknown][] {
  return Object.entries(settings).flatMap(([key, value]): [SettingPath, unknown][] =>
    isGroup(section, key, value)
      ? Object.entries(value).map(([inner, setting]) => [[key, inner], setting])
      : [[[key], value]],
  );
}

function unflattenSettings(settings: Iterable<readonly [SettingPath, unknown]>): Settings {
  const result: Settings = {};
  for (const [[key, inner], value] of settings) {
    if (inner === undefined) {
      result[key] = value;
    } else {
      const current = result[key];
      result[key] = { ...(isRecord(current) ? current : {}), [inner]: value };
    }
  }
  return result;
}

interface SourcedSetting extends Sourced<unknown> {
  readonly path: SettingPath;
}

/** By path joined with dots, as `has_wiki` or `selected_actions.verified_allowed`. */
type SourcedSettings = Map<string, SourcedSetting>;

type SourcedLayer<Layer extends OwnProfile | Drafts> = {
  settings: Partial<Record<SettingsSection, SourcedSettings>>;
} & { [List in ListSection]?: Sourced<NonNullable<Layer[List]>[number]>[] | undefined };

type SourcedProfile = SourcedLayer<OwnProfile>;

type SourcedDrafts = SourcedLayer<Drafts>;

function mergeSettings(
  section: SettingsSection,
  base: SourcedSettings | undefined,
  override: Settings | undefined,
  file: string,
): SourcedSettings | undefined {
  if (override === undefined) {
    return base;
  }
  // `absent: true` turns the Pages site off whatever the base sets, and a
  // site the override describes replaces a base's `absent`.
  if (section === 'pages' && override['absent'] === true) {
    return new Map([['absent', { entry: true, file, path: ['absent'] }]]);
  }
  const merged = new Map(base);
  if (section === 'pages') {
    merged.delete('absent');
  }
  // A group replaces a base's value that was not one, as a draft's may be, even a group that sets nothing.
  for (const [key, value] of Object.entries(override)) {
    if (isGroup(section, key, value)) {
      merged.delete(key);
    }
  }
  for (const [path, entry] of flattenSettings(section, override)) {
    const [key] = path;
    // A value for a group key that is not a group replaces each of a base's settings in it.
    if (path.length === 1) {
      for (const [joined, item] of merged) {
        if (item.path.length > 1 && item.path[0] === key) {
          merged.delete(joined);
        }
      }
    }
    merged.set(path.join('.'), { entry, file, path });
  }
  return merged;
}

function sourced(entries: readonly NamedEntry[] | undefined, file: string): Sourced<NamedEntry>[] | undefined {
  return entries?.map((entry) => ({ entry, file }));
}

function mergeSections(
  base: Partial<Record<SettingsSection, SourcedSettings>>,
  override: Readonly<Partial<Record<SettingsSection, Settings | undefined>>>,
  file: string,
): Partial<Record<SettingsSection, SourcedSettings>> {
  const settings: Partial<Record<SettingsSection, SourcedSettings>> = {};
  for (const section of settingsSections) {
    const merged = mergeSettings(section, base[section], override[section], file);
    if (merged !== undefined) {
      settings[section] = merged;
    }
  }
  return settings;
}

/**
 * Settings merge key by key, and so do the settings inside a group such as
 * `selected_actions`; an autolink, ruleset, environment, variable, secret or
 * label in the override replaces the base entry of the same name whole. Drafts never merge
 * with what applies.
 */
function mergeLayers<Layer extends OwnProfile | Drafts>(
  base: SourcedLayer<Layer>,
  override: Layer,
  file: string,
): SourcedLayer<Layer> {
  return {
    settings: mergeSections(base.settings, override, file),
    ...Object.fromEntries(
      listSections.map((list) => [list, mergeByKey(list, base[list], sourced(override[list], file))]),
    ),
  };
}

function values(settings: SourcedSettings | undefined): Settings | undefined {
  return settings === undefined
    ? undefined
    : unflattenSettings([...settings.values()].map((item) => [item.path, item.entry] as const));
}

function files(settings: SourcedSettings | undefined): Record<string, string> {
  return Object.fromEntries([...(settings ?? [])].map(([key, item]) => [key, item.file]));
}

function entryFiles<Entry>(list: Sourced<Entry>[] | undefined, key: (entry: Entry) => string): Record<string, string> {
  return Object.fromEntries((list ?? []).map((item) => [key(item.entry), item.file]));
}

function toProfile(merged: SourcedProfile): unknown {
  const data: Record<string, unknown> = {
    ...Object.fromEntries(settingsSections.map((section) => [section, values(merged.settings[section])])),
    ...Object.fromEntries(listSections.map((list) => [list, merged[list]?.map((item) => item.entry)])),
  };
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
}

/** Merging moves entries between lists and leaves drafts out, so an entry's place in the merged list is not its place in a file. */
function placeInItsFile(
  at: readonly PropertyKey[],
  data: unknown,
  chain: readonly Link[],
  source: string,
): Pick<ConfigurationProblem, 'file' | 'path'> {
  const [list, index, ...rest] = at;
  const asMerged = { file: source, path: at };
  if (typeof list !== 'string' || !isListSection(list) || typeof index !== 'number') {
    return asMerged;
  }
  const entries = getIn(data, [list]);
  const entry: unknown = Array.isArray(entries) ? entries[index] : undefined;
  if (!isRecord(entry)) {
    return asMerged;
  }
  const { key } = listSectionEntries[list];
  const name = key(entryName(list, entry));
  for (const [depth, { file, layer }] of chain.entries()) {
    const position = (layer[list] ?? []).findIndex((own) => !isDraft(own) && key(entryName(list, own)) === name);
    if (position !== -1) {
      return { file: depth === 0 ? source : file, path: [list, position, ...rest] };
    }
  }
  return asMerged;
}

function problemLine({ path, message }: ValueProblem): string {
  const at = z.core.toDotPath(path);
  return at === '' ? message : `${message} at ${at}`;
}

function toDrafts(merged: SourcedDrafts, unset: ReadonlyMap<string, Sourced<string>>): Drafts {
  const drafts: Drafts = {
    ...Object.fromEntries(settingsSections.map((section) => [section, values(merged.settings[section])])),
    ...Object.fromEntries(listSections.map((list) => [list, merged[list]?.map((item) => item.entry)])),
    unset: [...unset.values()].map((item) => item.entry),
  };
  // A section or list with no drafts is left out.
  return Object.fromEntries(
    Object.entries(drafts).filter(([, value]: [string, unknown]) =>
      isRecord(value) ? Object.keys(value).length > 0 : Array.isArray(value) && value.length > 0,
    ),
  );
}

function settingProblems(section: SettingsSection, key: string, value: unknown): string[] {
  const schema = sectionSchemas[section];
  const field: unknown = schema === undefined ? customProperties : schema.shape[key];
  if (!(field instanceof z.ZodType)) {
    return [`${section} has no setting ${key}`];
  }
  const result = field.safeParse(schema === undefined ? { [key]: value } : value);
  return (result.error?.issues ?? []).map(problemLine);
}

/**
 * `path` is the setting's own under its section, as
 * `['pull_request_creation_cap', 'max_open_pull_requests']`; a problem's path
 * is under the value, so an item of a list has its index.
 */
export function settingValueProblems(section: string, path: readonly string[], value: unknown): ValueProblem[] {
  const [key, ...under] = path;
  const schema = isSettingsSection(section) ? sectionSchemas[section] : undefined;
  if (key === undefined || schema === undefined) {
    return [];
  }
  const field: unknown = schema.shape[key];
  if (!(field instanceof z.ZodType)) {
    return [{ path: [], message: `${section} has no setting ${path.join('.')}` }];
  }
  const nested = under.reduceRight<unknown>((inner, name) => ({ [name]: inner }), value);
  const result = field.safeParse(nested);
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.slice(under.length),
    message: issue.message,
  }));
}

/** A draft is checked as the entry it would be once finished. */
export function entryValueProblems(
  list: ListSection,
  { draft: _draft, ...entry }: Readonly<Record<string, unknown>>,
): ValueProblem[] {
  const result = listSectionEntries[list].schema.safeParse(entry);
  return (result.error?.issues ?? []).map((issue) => ({ path: issue.path, message: issue.message }));
}

/**
 * A draft label that a label of the profile renames from: the rename applies,
 * since drafts never change what applies, so the draft's label is renamed
 * away, and finishing the draft would be refused.
 */
function renamedDraftWarnings(applied: Profile, drafts: Drafts): string[] {
  return (drafts.labels ?? []).flatMap((draft) => {
    const renaming = (applied.labels ?? []).find(
      (entry) =>
        entry.absent !== true && (entry.renamed_from ?? []).some((old) => labelKey(old) === labelKey(draft.name)),
    );
    return renaming === undefined
      ? []
      : [
          `Draft label "${draft.name}": label "${renaming.name}" is renamed from it, so applying renames "${draft.name}" and finishing this draft would be refused`,
        ];
  });
}

/** A draft may be unfinished, so these are warnings; finishing a draft makes them errors. */
function draftWarnings(drafts: Drafts): string[] {
  const warnings: string[] = [];
  for (const section of settingsSections) {
    for (const [key, value] of Object.entries(drafts[section] ?? {})) {
      warnings.push(...settingProblems(section, key, value).map((line) => `Draft ${section}.${key}: ${line}`));
    }
  }
  for (const list of listSections) {
    for (const entry of drafts[list] ?? []) {
      const draft = `Draft ${listSectionEntries[list].noun} "${entryName(list, entry)}"`;
      warnings.push(...entryValueProblems(list, entry).map((problem) => `${draft}: ${problemLine(problem)}`));
    }
  }
  return warnings;
}

/**
 * Settings go by key, and a setting inside a group by `<group>.<key>`, as
 * `selected_actions.verified_allowed` under `actions`. Autolinks go by prefix,
 * and rulesets, environments, variables, secrets and labels by name.
 */
export type ProfileSources = Readonly<
  Record<SettingsSection | ListSection, Record<string, string>> & {
    /**
     * The same for drafts, by section and then key, prefix or name, and
     * under `unset`, by each key of `drafts.unset`.
     */
    drafts: Readonly<Record<SettingsSection | ListSection | 'unset', Record<string, string>>>;
  }
>;

export interface UnknownKey {
  readonly file: string;
  readonly path: readonly (string | number)[];
  readonly closest_known_key?: string;
}

export interface ResolvedProfile {
  readonly kind?: ProfileFileKind | undefined;
  readonly references?: ProfileFile['references'];
  /** The first file, then each file it builds on, as real paths. */
  readonly chain: readonly string[];
  readonly profile: Profile;
  readonly drafts: Drafts;
  /**
   * Each environment that takes variables from shared definitions, by
   * `environmentKey`, as a file beside the first one would write it. The
   * profile holds the variables themselves instead.
   */
  readonly linked_environments?: Readonly<Record<string, EnvironmentEntryInFile>> | undefined;
  /** What stops each draft from applying as it stands, and each variable that looks like a secret. */
  readonly warnings: readonly string[];
  /** Only when unknown keys are skipped, and a file has one. */
  readonly unknown_keys?: readonly UnknownKey[];
  readonly sources: ProfileSources;
  /** Null when no file in the chain sets the owner type. */
  readonly owner_source: string | null;
  /**
   * What changing the first file's owner type to each type would leave not
   * managed in that file, as `changeOwnerType` does: settings by their path,
   * as `repository.allow_forking` or `drafts.pages.public`, and rulesets and
   * environments by `rulesets/<name>`, which it drops or writes without what
   * the type doesn't have.
   */
  readonly owner_changes: Readonly<Record<OwnerType, readonly string[]>>;
}

/** The profile's environments with their references to shared variables, each as a file beside the first one would write it. */
export function environmentsAsWritten({
  profile,
  linked_environments: linked,
}: {
  readonly profile: object;
  readonly linked_environments?: ResolvedProfile['linked_environments'];
}): readonly unknown[] {
  const environments = getIn(profile, ['environments']);
  return (Array.isArray(environments) ? environments : []).map((entry: unknown) => {
    const key = isRecord(entry) && typeof entry['name'] === 'string' ? environmentKey(entry['name']) : undefined;
    return key !== undefined && linked !== undefined && Object.hasOwn(linked, key) ? linked[key] : entry;
  });
}

interface Link {
  /** The file's real path, so the same file always has the same name. */
  readonly file: string;
  /** What the paths in the file are relative to. */
  readonly directory: string;
  /** As the file has it, with the drafts among the entries. */
  readonly layer: ProfileFile;
  readonly parsed: OwnProfile;
  /** As `parsed`, with the variables each environment references in place of the references. */
  readonly applied: OwnProfile;
  /** The definitions those variables come from. They set nothing outside their environments. */
  readonly environmentVariables: readonly Link[];
  readonly drafts: Drafts;
  readonly unknownFields: readonly UnknownField[];
  /**
   * The place, in the first file's list, of the profile that brings this file,
   * as itself or as a reference. Undefined for the first file and its references.
   */
  readonly listedAt: number | undefined;
}

function linkWithoutReferences(
  file: string,
  { read, own, drafts, unknownFields }: ParsedLayer<LayerRead>,
  listedAt?: number,
  directory = path.dirname(file),
): Link {
  return {
    file,
    directory,
    layer: read.layer,
    parsed: own,
    applied: own,
    environmentVariables: [],
    drafts,
    unknownFields,
    listedAt,
  };
}

function linksWithEnvironmentVariables(links: readonly Link[]): Link[] {
  return links.flatMap((link) => [link, ...link.environmentVariables]);
}

export function suggestionFor({ closest_known_key: closest }: UnknownKey): string {
  return closest === undefined ? '' : ` Did you mean "${closest}"?`;
}

/** For a plan that skips the key. */
export function unknownKeyWarning(key: UnknownKey): string {
  return visibleText(
    `Skipped ${z.core.toDotPath([...key.path])} in ${path.basename(key.file)}, a key Repotted doesn't know.${suggestionFor(key)}`,
  );
}

/** A file can be in the chain more than once, as when two environments reference it. */
function unknownKeysIn(chain: readonly Link[]): UnknownKey[] {
  const fieldsByFile = new Map(linksWithEnvironmentVariables(chain).map((link) => [link.file, link.unknownFields]));
  return [...fieldsByFile].flatMap(([file, fields]) =>
    fields.map(({ path: at, closestKnownKey }) => ({
      file,
      path: at,
      ...(closestKnownKey === undefined ? {} : { closest_known_key: closestKnownKey }),
    })),
  );
}

/** The entry as a file in `to` would write it, when a file in `from` has it. */
export function environmentMovedBetweenFolders<Entry extends NamedEntry>(
  entry: Entry,
  from: string,
  to: string,
): Entry {
  return from === to
    ? entry
    : withRewrittenVariableReferences(entry, (reference) => pathFromFolder(to, path.resolve(from, reference)));
}

interface Chain<Read extends LayerRead> {
  readonly head: Read;
  readonly text: string;
  /** The first file, then every file it builds on, nearest first. */
  readonly links: readonly [Link, ...Link[]];
  /** The real path of each profile the first file lists, in its order. */
  readonly listedProfiles: readonly string[];
}

async function readText(
  file: string,
  noun: string,
  textWhenMissing?: string,
  replacementText?: string,
): Promise<{ file: string; text: string }> {
  try {
    const resolved = await realpath(file);
    return { file: resolved, text: replacementText ?? (await readProfileFile(resolved)) };
  } catch (error) {
    if (textWhenMissing !== undefined && errorCode(error) === 'ENOENT') {
      return { file, text: replacementText ?? textWhenMissing };
    }
    if (error instanceof ProfileError) {
      throw error;
    }
    throw new ProfileError(`Cannot read ${noun} ${visibleText(file)}`, { cause: error });
  }
}

type DefinitionSection = (typeof definitionSections)[DefinitionKind];

/** `at` is where the list of references is in the link's file. */
async function definitionsReferencedAt(
  link: Link,
  section: DefinitionSection,
  references: readonly string[],
  at: readonly PropertyKey[],
  linkDefinition: (file: string, parsed: ParsedLayer<LayerRead>, listedAt?: number) => Link | Promise<Link>,
): Promise<Link[]> {
  const links: Link[] = [];
  const targets = new Map<string, string>();
  for (const [index, reference] of references.entries()) {
    const file = path.resolve(link.directory, reference);
    try {
      const read = await readText(file, 'reusable definition');
      const parsed = parseLayer(read.text, read.file, profileLayer);
      if (definitionSectionOf(parsed.own.kind) !== section) {
        throw new ProfileError(`${visibleText(file)} is not a reusable ${section} definition`);
      }
      if (links.some((existing) => existing.file === read.file)) {
        throw new ProfileError(`${visibleText(file)} is referenced more than once`);
      }
      for (const { name } of [...(parsed.own[section] ?? []), ...(parsed.drafts[section] ?? [])]) {
        const key = listSectionEntries[section].key(name);
        const previous = targets.get(key);
        if (previous !== undefined && previous !== read.file) {
          throw new ProfileError(
            visibleText(`${section} target "${name}" is supplied by both ${previous} and ${read.file}`),
          );
        }
        targets.set(key, read.file);
      }
      links.push(await linkDefinition(read.file, parsed, link.listedAt));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ProfileError(`${visibleText(link.file)}: ${message}`, {
        cause: error,
        problems: [{ file: link.file, path: [...at, index], message }],
      });
    }
  }
  return links;
}

async function linkTo(
  file: string,
  parsed: ParsedLayer<LayerRead>,
  listedAt?: number,
  directory?: string,
): Promise<Link> {
  const link = linkWithoutReferences(file, parsed, listedAt, directory);
  const { environments } = link.parsed;
  if (environments?.some((entry) => variableReferencesOf(entry).length > 0) !== true) {
    return link;
  }
  const environmentVariables: Link[] = [];
  const withVariables: EnvironmentEntryInFile[] = [];
  for (const entry of environments) {
    if (entry.absent === true) {
      withVariables.push(entry);
      continue;
    }
    const place = link.layer.environments?.indexOf(entry) ?? 0;
    const definitions = await definitionsReferencedAt(
      link,
      'variables',
      variableReferencesOf(entry),
      ['environments', place, 'references', 'variables'],
      linkWithoutReferences,
    );
    environmentVariables.push(...definitions);
    withVariables.push(
      withLinkedVariables(
        entry,
        definitions.flatMap((definition) => definition.parsed.variables ?? []),
      ),
    );
  }
  return { ...link, applied: { ...link.parsed, environments: withVariables }, environmentVariables };
}

async function readListedProfile(file: string, listingFile: string | undefined, listedAt: number): Promise<Link> {
  const { file: resolved, text } = await readText(file, profileLayer.noun);
  if (resolved === listingFile) {
    throw new ProfileError(`${resolved} lists itself`);
  }
  return linkTo(resolved, parseLayer(text, resolved, profileLayer), listedAt);
}

async function referencedLinks(link: Link): Promise<Link[]> {
  const links: Link[] = [];
  for (const section of Object.values(definitionSections)) {
    const references = link.parsed.references?.[section] ?? [];
    links.push(...(await definitionsReferencedAt(link, section, references, ['references', section], linkTo)));
  }
  return links;
}

async function withReferencedLinks(links: readonly Link[]): Promise<Link[]> {
  const result: Link[] = [];
  for (const link of links) {
    result.push(...(await referencedLinks(link)), link);
  }
  return result;
}

interface Listed {
  /** Applied first, later ones overriding earlier ones. */
  readonly appliedFirst: readonly Link[];
  readonly listedProfiles: readonly string[];
}

/** Each listed profile applies with the definitions it references, in the order the profiles are listed. */
async function readListed(
  listed: readonly string[],
  folder: string | undefined,
  listingFile: string | undefined,
  namedTwice: (named: string) => string,
): Promise<Listed> {
  const links: Link[] = [];
  for (const [index, profile] of listed.entries()) {
    const start = folder === undefined ? path.resolve(profile) : path.resolve(folder, profile);
    const link = await readListedProfile(start, listingFile, index);
    if (links.some((earlier) => earlier.file === link.file)) {
      throw new ProfileError(namedTwice(link.file));
    }
    links.push(link);
  }
  const overridden = links.slice(0, -1).find((link) => link.parsed.kind === 'repository');
  if (overridden !== undefined) {
    throw new ProfileError(
      `${overridden.file} holds the own settings of ${overridden.parsed.apply_to ?? 'a repository'}, which apply over every profile, so it must come last`,
    );
  }
  return { appliedFirst: await withReferencedLinks(links), listedProfiles: links.map((link) => link.file) };
}

async function readChain<Read extends LayerRead>(
  file: string,
  kind: Layer<Read>,
  replacementText?: string,
): Promise<Chain<Read>> {
  const first = await readText(path.resolve(file), kind.noun, kind.textWhenMissing, replacementText);
  const head = parseLayer(first.text, first.file, kind);
  const { appliedFirst, listedProfiles } = await readListed(
    head.listedProfiles,
    path.dirname(first.file),
    first.file,
    (named) => `${first.file} names ${named} more than once in extends`,
  ).catch((error: unknown) => {
    if (error instanceof ProfileError && error.problems.length > 0) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ProfileError(message, {
      cause: error,
      problems: [{ file: first.file, path: ['extends'], message }],
    });
  });
  const own = await linkTo(first.file, head);
  return {
    head: head.read,
    text: first.text,
    links: [own, ...(await referencedLinks(own)).toReversed(), ...appliedFirst.toReversed()],
    listedProfiles,
  };
}

/** The file each setting and entry of the merge comes from; a merge of no files has none. */
export function sourcesOf(
  merged: SourcedProfile | SourcedDrafts,
): Record<SettingsSection | ListSection, Record<string, string>> {
  return {
    repository: files(merged.settings.repository),
    merge: files(merged.settings.merge),
    actions: files(merged.settings.actions),
    security: files(merged.settings.security),
    custom_properties: files(merged.settings.custom_properties),
    pages: files(merged.settings.pages),
    autolinks: entryFiles<{ key_prefix: string }>(merged.autolinks, (entry) => entry.key_prefix),
    actions_policies: entryFiles<{ name: string }>(merged.actions_policies, (entry) => entry.name),
    rulesets: entryFiles<{ name: string }>(merged.rulesets, (entry) => entry.name),
    environments: entryFiles<{ name: string }>(merged.environments, (entry) => entry.name),
    variables: entryFiles<{ name: string }>(merged.variables, (entry) => entry.name),
    secrets: entryFiles<{ name: string }>(merged.secrets, (entry) => entry.name),
    labels: entryFiles<{ name: string }>(merged.labels, (entry) => entry.name),
  };
}

export interface ResolvedLayer<Read extends LayerRead> {
  readonly head: Read;
  readonly resolved: ResolvedProfile;
  /** Each part of the first file's adjust that changed nothing. */
  readonly unmatched: readonly string[];
  readonly listedProfiles: readonly string[];
  /** Where a later listed profile removes what an earlier one adds, which is easy to miss. */
  readonly overrideWarnings: readonly OverrideWarning[];
}

/** Whether one listed profile brings both, or either comes with the first file itself. */
function sharesListedProfile(left: Link, right: Link): boolean {
  return left.listedAt === undefined || right.listedAt === undefined || left.listedAt === right.listedAt;
}

/**
 * The nearest file that names an owner type sets it. Files that name different
 * ones cannot build on each other or apply together.
 */
function chainOwnerType(chain: readonly Link[]): { type: OwnerType; file: string } | undefined {
  const typed = linksWithEnvironmentVariables(chain).flatMap((link) =>
    link.parsed.owner_type === undefined ? [] : [{ type: link.parsed.owner_type, file: link.file, link }],
  );
  const [first] = typed;
  const other = typed.find((link) => link.type !== first?.type);
  if (first !== undefined && other !== undefined && !sharesListedProfile(first.link, other.link)) {
    throw new ProfileError(
      `${first.file} is for ${describeOwnerType(first.type)}, but ${other.file}, applied with it, is for ${describeOwnerType(other.type)}`,
    );
  }
  if (first !== undefined && other !== undefined) {
    throw new ProfileError(
      `${first.file} is for ${describeOwnerType(first.type)}, but it builds on ${other.file}, which is for ${describeOwnerType(other.type)}`,
    );
  }
  return first;
}

function conflictTarget({ edit }: OwnerConflict): string {
  return 'list' in edit ? `${edit.draft === true ? 'drafts.' : ''}${edit.list}/${edit.name}` : edit.path.join('.');
}

function conflictTargets(conflicts: readonly OwnerConflict[]): string[] {
  return [...new Set(conflicts.map(conflictTarget))];
}

function ownerTypeEdits(layer: ProfileFile, type: OwnerType | undefined): ProfileEdit[] {
  const conflicts = [...ownerConflicts(layer, type, { drafts: true }), ...draftOwnerConflicts(layer.drafts, type)];
  const edits = new Map<string, ProfileEdit>();
  for (const conflict of conflicts) {
    const { edit } = conflict;
    if ('list' in edit) {
      // A ruleset or environment with several conflicts is written once, without all of them.
      edits.set(conflictTarget(conflict), edit);
      continue;
    }
    // A group such as code_quality_setup goes setting by setting, as an edit names one setting.
    const value = getIn(layer, edit.path);
    const group = settingPath(edit.path[0] === 'drafts' ? edit.path.slice(1) : edit.path) === 'group';
    for (const key of group && isRecord(value) ? Object.keys(value) : [undefined]) {
      const at = key === undefined ? edit.path : [...edit.path, key];
      edits.set(at.join('.'), { path: at, value: undefined });
    }
  }
  // A drafts.unset key that names what the change takes out of the file, or a setting in it, names nothing then.
  const removed = [...edits.values()].flatMap((edit) =>
    'list' in edit
      ? edit.draft !== true && edit.entry === undefined
        ? [unsetKey({ kind: 'entry', list: edit.list, name: edit.name })]
        : []
      : edit.path[0] === 'drafts'
        ? []
        : [edit.path.join('.')],
  );
  const unset = layer.drafts?.unset ?? [];
  const kept = unset.filter((key) => {
    const parsed = parseUnset(key);
    if (parsed === undefined) {
      return true;
    }
    const name = unsetKey(parsed);
    return !removed.some((gone) => name === gone || (parsed.kind === 'setting' && name.startsWith(`${gone}.`)));
  });
  const unsetEdits: ProfileEdit[] =
    kept.length === unset.length ? [] : [{ path: ['drafts', 'unset'], value: kept.length === 0 ? undefined : kept }];
  return [{ path: ['owner_type'], value: type }, ...edits.values(), ...unsetEdits];
}

function draftEntryOwnerConflicts(drafts: Drafts, type: OwnerType | undefined): OwnerConflict[] {
  return ownerConflicts({ rulesets: drafts.rulesets, environments: drafts.environments }, type, { drafts: true });
}

function ownerChanges(head: Link | undefined): Record<OwnerType, string[]> {
  const targets = (type: OwnerType): string[] =>
    head === undefined
      ? []
      : conflictTargets([
          ...ownerConflicts(head.parsed, type),
          ...draftOwnerConflicts(head.drafts, type),
          ...draftEntryOwnerConflicts(head.drafts, type),
        ]);
  return { user: targets('user'), organization: targets('organization') };
}

interface RemovableEntry {
  readonly section: ListSection;
  readonly name: string;
  readonly key: string;
  readonly described: string;
  readonly absent: boolean;
}

function removableEntries(parsed: OwnProfile): RemovableEntry[] {
  return listSections.flatMap((section) =>
    (parsed[section] ?? []).map((entry) => {
      const name = entryName(section, entry);
      return {
        section,
        name,
        key: `${section}/${listSectionEntries[section].key(name)}`,
        described: `${listSectionEntries[section].noun} "${name}"`,
        absent: entry.absent === true,
      };
    }),
  );
}

export interface OverrideWarning {
  readonly section: ListSection | 'pages';
  /** The entry's name; none for the Pages site. */
  readonly key?: string;
  readonly message: string;
}

/**
 * A listed profile that removes an entry, or the Pages site, that an earlier
 * one adds wins, since later profiles override earlier ones, which is easy to
 * miss. Removals within one listed profile and its references are not named.
 */
function removalWarnings(links: readonly Link[]): OverrideWarning[] {
  const warnings: OverrideWarning[] = [];
  const appliedBaseFirst = links.filter((link) => link.listedAt !== undefined).toReversed();
  const adders = new Map<string, Link>();
  for (const link of appliedBaseFirst) {
    for (const entry of removableEntries(link.parsed)) {
      const adder = adders.get(entry.key);
      if (!entry.absent) {
        adders.set(entry.key, link);
        continue;
      }
      adders.delete(entry.key);
      if (adder !== undefined && !sharesListedProfile(adder, link)) {
        warnings.push({
          section: entry.section,
          key: entry.name,
          message: `${path.basename(link.file)} removes the ${entry.described} that ${path.basename(adder.file)} adds, since later profiles override earlier ones`,
        });
      }
    }
  }
  let pagesAdder: Link | undefined;
  for (const link of appliedBaseFirst) {
    const pages = link.parsed.pages;
    if (pages === undefined) {
      continue;
    }
    if (pages.absent !== true) {
      pagesAdder = link;
    } else if (pagesAdder !== undefined) {
      if (!sharesListedProfile(pagesAdder, link)) {
        warnings.push({
          section: 'pages',
          message: `${path.basename(link.file)} removes the Pages site that ${path.basename(pagesAdder.file)} sets up, since later profiles override earlier ones`,
        });
      }
      pagesAdder = undefined;
    }
  }
  return warnings;
}

function draftsAsWrittenBeside(first: Link, { drafts, directory }: Link): Drafts {
  return drafts.environments === undefined || directory === first.directory
    ? drafts
    : {
        ...drafts,
        environments: drafts.environments.map((entry) =>
          environmentMovedBetweenFolders(entry, directory, first.directory),
        ),
      };
}

function linkedEnvironments(chain: readonly Link[]): Record<string, EnvironmentEntryInFile> {
  const linked = new Map<string, EnvironmentEntryInFile>();
  for (const { parsed, directory } of chain.toReversed()) {
    for (const entry of parsed.environments ?? []) {
      const key = environmentKey(entry.name);
      if (variableReferencesOf(entry).length === 0) {
        linked.delete(key);
      } else {
        linked.set(key, environmentMovedBetweenFolders(entry, directory, chain[0]?.directory ?? directory));
      }
    }
  }
  return Object.fromEntries(linked);
}

interface ResolvedChain {
  readonly resolved: ResolvedProfile;
  readonly unmatched: readonly string[];
}

function resolveChainAfresh(chain: readonly Link[], source: string, adjust?: Adjust): ResolvedChain {
  const owner = chainOwnerType(chain);
  const merged = chain
    .toReversed()
    .reduce<SourcedProfile>((base, { file, applied }) => mergeLayers(base, applied, file), { settings: {} });
  const mergedDrafts = chain
    .toReversed()
    .reduce<SourcedDrafts>(
      (base, link) => mergeLayers(base, draftsAsWrittenBeside(chain[0] ?? link, link), link.file),
      {
        settings: {},
      },
    );
  // A file's unset stands in for the same key in the files it builds on.
  const unset = new Map<string, Sourced<string>>();
  for (const { file, drafts: own } of chain.toReversed()) {
    for (const key of own.unset ?? []) {
      const parsed = parseUnset(key);
      if (parsed !== undefined) {
        unset.set(unsetKey(parsed), { entry: key, file });
      }
    }
  }
  const drafts = toDrafts(mergedDrafts, unset);
  const repository = chain.find((link) => link.parsed.apply_to !== undefined)?.parsed.apply_to;
  // These come first, as a profile file has them.
  const data: unknown = Object.assign(
    {
      ...(repository === undefined ? {} : { apply_to: repository }),
      ...(owner === undefined ? {} : { owner_type: owner.type }),
    },
    toProfile(merged),
  );
  const adjusted = adjust === undefined ? { data, unmatched: [] } : adjust(data);
  const checked = profile.safeParse(adjusted.data);
  if (!checked.success) {
    throw mergedProfileError(
      source,
      checked.error.issues.map(({ path: at, message }) => ({
        ...placeInItsFile(at, adjusted.data, chain, source),
        message,
      })),
    );
  }
  const applied = checked.data;
  const skippedKeys = unknownKeysIn(chain);
  const appliedEnvironments = new Set((applied.environments ?? []).map((entry) => environmentKey(entry.name)));
  const linked = Object.fromEntries(
    Object.entries(linkedEnvironments(chain)).filter(([key]) => appliedEnvironments.has(key)),
  );
  // Draft settings must suit the owner type too, as they apply once finished.
  const draftConflicts = draftOwnerConflicts(drafts, owner?.type);
  if (draftConflicts.length > 0) {
    throw mergedProfileError(
      source,
      draftConflicts.map(({ message, path: at }) => ({ file: source, path: at, message })),
    );
  }
  return {
    resolved: {
      ...(chain[0]?.parsed.kind === undefined ? {} : { kind: chain[0].parsed.kind }),
      ...(chain[0]?.parsed.references === undefined ? {} : { references: chain[0].parsed.references }),
      chain: [...new Set(linksWithEnvironmentVariables(chain).map((link) => link.file))],
      profile: applied,
      ...(Object.keys(linked).length === 0 ? {} : { linked_environments: linked }),
      drafts,
      warnings: [
        ...chain.flatMap(unsetWarnings),
        ...draftWarnings(drafts),
        ...renamedDraftWarnings(applied, drafts),
        // A draft entry may be unfinished, so what its owner type lacks is a warning until it is finished.
        ...draftEntryOwnerConflicts(drafts, owner?.type).map(({ message }) => message),
        ...[...variablesLikeSecrets(applied), ...variablesLikeSecrets(drafts, { drafts: true })].map(
          ({ message }) => message,
        ),
      ],
      ...(skippedKeys.length === 0 ? {} : { unknown_keys: skippedKeys }),
      sources: {
        ...sourcesOf(merged),
        drafts: {
          ...sourcesOf(mergedDrafts),
          unset: Object.fromEntries([...unset.values()].map((item) => [item.entry, item.file])),
        },
      },
      owner_source: owner?.file ?? null,
      owner_changes: ownerChanges(chain[0]),
    },
    unmatched: adjusted.unmatched,
  };
}

/** By the first file's own layer, what it last resolved to, with the own layer of each file in the chain it had then. */
const latestResolvedChains = new WeakMap<
  OwnProfile,
  { readonly layers: readonly OwnProfile[]; readonly result: ResolvedChain }
>();

function resolveChain(chain: readonly Link[], source: string, adjust?: Adjust): ResolvedChain {
  const layers = linksWithEnvironmentVariables(chain).map((link) => link.parsed);
  const [first] = layers;
  if (first === undefined || adjust !== undefined || chain.some((link) => link.listedAt !== undefined)) {
    return resolveChainAfresh(chain, source, adjust);
  }
  const latest = latestResolvedChains.get(first);
  if (latest?.layers.length === layers.length && latest.layers.every((layer, index) => layer === layers[index])) {
    return latest.result;
  }
  const result = deepFrozen(resolveChainAfresh(chain, source));
  latestResolvedChains.set(first, { layers, result });
  return result;
}

export async function resolveLayer<Read extends LayerRead>(
  file: string,
  kind: Layer<Read>,
  replacementText?: string,
): Promise<ResolvedLayer<Read>> {
  const { head: read, links, listedProfiles } = await readChain(file, kind, replacementText);
  const head = (await kind.settle?.(read, path.dirname(links[0].file), listedProfiles)) ?? read;
  return {
    head,
    ...resolveChain(links, path.resolve(file), head.adjust),
    listedProfiles,
    overrideWarnings: removalWarnings(links),
  };
}

/** Replacement text is checked at the file's real path, without writing it. */
export async function resolveProfile(file: string, replacementText?: string): Promise<ResolvedProfile> {
  return (await resolveLayer(file, profileLayer, replacementText)).resolved;
}

/** For profile YAML that is not in a file, such as text an agent sends. References resolve from `directory`. */
export async function parseProfile(text: string, directory: string): Promise<ResolvedProfile> {
  const own = await linkTo('The profile', parseLayer(text, 'The profile', profileLayer), undefined, directory);
  return resolveChain([own, ...(await referencedLinks(own)).toReversed()], 'The profile').resolved;
}

/**
 * The profiles as one, applied in the order given with later ones overriding
 * earlier ones, as a staged apply that lists them applies them.
 */
export async function resolveProfilesTogether(profiles: readonly string[]): Promise<ResolvedProfile> {
  const { appliedFirst } = await readListed(
    profiles,
    undefined,
    undefined,
    (named) => `${named} is given more than once`,
  );
  const [last, ...rest] = appliedFirst.toReversed();
  if (last === undefined) {
    throw new ProfileError('Name at least one profile to apply together');
  }
  return resolveChain([last, ...rest], last.file).resolved;
}

export interface ProfileListing {
  readonly kind?: ProfileFileKind | undefined;
  readonly references?: readonly string[] | undefined;
  /** The file name without its extension. */
  readonly name: string;
  /** The subfolder the file is in, from the listed folder, with `/` separators; '' for the folder itself. */
  readonly folder: string;
  readonly file: string;
  /** Null when it resolves. */
  readonly problem: string | null;
  /** Null when it is for any owner or doesn't resolve. */
  readonly owner_type: OwnerType | null;
  /** The repository whose own settings the file holds, even when it doesn't resolve. */
  readonly repository?: string | undefined;
  /** What a reusable ruleset covers, even when it doesn't resolve; left out when it names none that can be read, or only removes the ruleset. */
  readonly ruleset_target?: RulesetTarget | undefined;
  /** What a reusable variable sets, even when it doesn't resolve; left out when it can't be read, or only removes the variable. */
  readonly variable?: Variable | undefined;
}

/** A definition can hold a draft beside the entry that applies, which is the one that counts. */
function entrySetIn(definition: unknown, section: DefinitionSection): Readonly<Record<string, unknown>> | undefined {
  const listed = getIn(definition, [section]);
  const records = (Array.isArray(listed) ? listed : []).filter(isRecord);
  const entry = records.find((record) => !isDraft(record)) ?? records[0];
  return entry?.['absent'] === true ? undefined : entry;
}

function rulesetTargetIn(definition: unknown): RulesetTarget | undefined {
  return ruleset.shape.target.safeParse(entrySetIn(definition, 'rulesets')?.['target']).data;
}

function variableIn(definition: unknown): Variable | undefined {
  const { name, value } = entrySetIn(definition, 'variables') ?? {};
  return typeof name === 'string' && typeof value === 'string' ? { name, value } : undefined;
}

function repositoryNamedIn(value: unknown): string | undefined {
  const named = getIn(value, ['apply_to']);
  return typeof named === 'string' && repoPattern.test(named.trim()) ? named.trim() : undefined;
}

/** What the file and its environments reference, each once. The paths are relative to the file that contains them. */
export function declaredReferences(text: string): string[] {
  const value = parsedText(text);
  if (!isRecord(value)) {
    return [];
  }
  const { references, environments } = value;
  const listed = Object.values(isRecord(references) ? references : {}).flatMap((item) =>
    Array.isArray(item) ? item.filter((part): part is string => typeof part === 'string') : [],
  );
  return [...new Set([...listed, ...(Array.isArray(environments) ? environments : []).flatMap(variableReferencesOf)])];
}

async function listFolder(
  root: string,
  folder: string,
  entries: Dirent[],
  listings: ProfileListing[],
  beforeEachFile?: () => Promise<void>,
): Promise<void> {
  for (const results of [parsedTexts, parsedProfileLayers]) {
    results.makeRoomFor(listings.length + entries.length);
  }
  const byName = (a: Dirent, b: Dirent): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const entry of entries.filter((item) => /\.ya?ml$/iu.test(item.name) && !item.isDirectory()).sort(byName)) {
    await beforeEachFile?.();
    let file = path.join(root, folder, entry.name);
    let problem: string | null = null;
    let owner: OwnerType | null = null;
    let kind: ProfileFileKind | undefined;
    let repository: string | undefined;
    let references: readonly string[] = [];
    let target: RulesetTarget | undefined;
    let shownVariable: Variable | undefined;
    try {
      const text = await readProfileFile(file);
      const raw = parsedText(text, file);
      references = declaredReferences(text).map((reference) => path.resolve(path.dirname(file), reference));
      kind = isRecord(raw) ? profileFileKind.safeParse(raw['kind']).data : undefined;
      repository = kind === 'repository' ? repositoryNamedIn(raw) : undefined;
      // One that names no repository is nobody's own settings, so it lists as a file with a problem like any other.
      kind = kind === 'repository' && repository === undefined ? undefined : kind;
      target = kind === 'ruleset' ? rulesetTargetIn(raw) : undefined;
      shownVariable = kind === 'variable' ? variableIn(raw) : undefined;
      const { links } = await readChain(file, profileLayer);
      file = links[0].file;
      owner = resolveChain(links, file).resolved.profile.owner_type ?? null;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    listings.push({
      name: entry.name.replace(/\.ya?ml$/iu, ''),
      folder,
      file,
      problem,
      owner_type: owner,
      ...(kind === undefined ? {} : { kind }),
      ...(repository === undefined ? {} : { repository }),
      ...(target === undefined ? {} : { ruleset_target: target }),
      ...(shownVariable === undefined ? {} : { variable: shownVariable }),
      ...(references.length === 0 ? {} : { references }),
    });
  }
  for (const entry of entries.filter((item) => item.isDirectory() && !item.name.startsWith('.')).sort(byName)) {
    const sub = folder === '' ? entry.name : `${folder}/${entry.name}`;
    let inside: Dirent[];
    try {
      inside = await readdir(path.join(root, sub), { withFileTypes: true });
    } catch {
      // A subfolder that cannot be read lists nothing, rather than hiding the rest.
      continue;
    }
    await listFolder(root, sub, inside, listings, beforeEachFile);
  }
}

/** Hidden subfolders, such as .git, and linked ones are left out, as a sync leaves them out. */
export async function listProfiles(directory: string, beforeEachFile?: () => Promise<void>): Promise<ProfileListing[]> {
  const root = path.resolve(directory);
  const listings: ProfileListing[] = [];
  let entries: Dirent[];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    throw new ProfileError(`Cannot read the profiles folder ${root}`, { cause: error });
  }
  await listFolder(root, '', entries, listings, beforeEachFile);
  return listings;
}

/** An undefined `value` removes the setting. */
export interface SettingEdit {
  /** As `['repository', 'has_wiki']` or `['actions', 'selected_actions', 'verified_allowed']`. */
  readonly path: readonly string[];
  readonly value: unknown;
}

/**
 * An undefined `entry` stops naming it here, so the entry of that name in a
 * base profile, if any, applies again. An entry with another name renames the
 * file's entry in place.
 *
 * A file may hold a draft and an entry of the same name, so `draft` says
 * which one the edit finds. The entry written is a draft when it has
 * `draft: true`, so writing an entry without it over a draft finishes the
 * draft in place.
 */
export interface EntryEdit {
  readonly list: Exclude<ListSection, 'autolinks'>;
  readonly name: string;
  /** The original list position when repairing an unnamed or duplicate entry. */
  readonly index?: number | undefined;
  readonly draft?: boolean;
  readonly entry: Readonly<Record<string, unknown>> | undefined;
}

export type ProfileEdit = SettingEdit | EntryEdit;

function isEditable(path: readonly string[]): boolean {
  if (
    path.length === 1 &&
    [
      // Only taken out: a profile that names one is refused until it is gone.
      'extends',
      'owner_type',
      'drafts',
      ...settingsSections,
      ...listSections,
    ].includes(path[0] ?? '')
  ) {
    return true;
  }
  const inDrafts = path[0] === 'drafts';
  return (
    settingPath(inDrafts ? path.slice(1) : path) !== undefined || (inDrafts && path.length === 2 && path[1] === 'unset')
  );
}

/**
 * What a list item is known by: a pattern's name and type, a status check's
 * context, a reviewer's id and type, or a rule's type.
 */
function identity(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  for (const key of ['name', 'context', 'id']) {
    if (value[key] !== undefined) {
      return JSON.stringify([key, value[key], value['type'] ?? null]);
    }
  }
  return value['type'] === undefined ? undefined : JSON.stringify(['type', value['type']]);
}

/**
 * Changes only the keys that differ, so the rest keep their place and
 * comments. A scalar keeps its comment when only its value changes, and a list
 * keeps the items it still holds.
 */
export function updateMap(document: Document, map: YAMLMap, value: Readonly<Record<string, unknown>>): void {
  // A list reuses each item that is the same, then each known by the same
  // name, so those keep their comments wherever they move.
  const updateSeq = (seq: YAMLSeq, items: readonly unknown[]): void => {
    const unused = [...seq.items];
    const take = (matches: (current: unknown, next: unknown) => boolean, next: unknown): unknown => {
      const at = unused.findIndex((item) => matches(isNode(item) ? item.toJSON() : item, next));
      return at === -1 ? undefined : unused.splice(at, 1)[0];
    };
    const same = items.map((next) => take(isDeepEqual, next));
    seq.items = items.map((next, index) => {
      const item =
        same[index] ??
        take((current, wanted) => identity(wanted) !== undefined && identity(current) === identity(wanted), next);
      if (item === undefined) {
        return document.createNode(next);
      }
      if (isMap(item) && isRecord(next)) {
        updateMap(document, item, next);
      }
      return item;
    });
  };
  map.items = map.items.filter((pair) => {
    const name = isScalar(pair.key) ? pair.key.value : pair.key;
    return typeof name === 'string' && Object.hasOwn(value, name);
  });
  for (const [name, next] of Object.entries(value)) {
    const current: unknown = map.get(name, true);
    if (isMap(current) && isRecord(next)) {
      updateMap(document, current, next);
    } else if (isSeq(current) && Array.isArray(next)) {
      updateSeq(current, next);
    } else if (!isNode(current) || !isDeepEqual(current.toJSON(), next)) {
      map.set(
        name,
        isScalar(current) && (next === null || typeof next !== 'object') ? next : document.createNode(next),
      );
    }
  }
}

/** An edit could leave a YAML anchor or alias dangling, or expand it. */
export function holdsYamlAnchorOrAlias(node: Document | YAMLSeq): boolean {
  let shares = false;
  visit(node, (_, item) => {
    if (isAlias(item) || (isNode(item) && item.anchor !== undefined)) {
      shares = true;
      return visit.BREAK;
    }
    return undefined;
  });
  return shares;
}

/** Whether another part of the file, too, would change with what the path names, or lose what it copies. */
function sharesPartsWithOtherSettings(document: Document, path: readonly string[]): boolean {
  const copiedAnchors = new Set<string>();
  visit(document, {
    Alias: (_, { source }) => {
      copiedAnchors.add(source);
    },
  });
  const isCopied = (node: unknown): boolean =>
    isNode(node) && node.anchor !== undefined && copiedAnchors.has(node.anchor);
  const around = path.slice(1).map((_, index) => document.getIn(path.slice(0, index + 1), true));
  if (around.some((node) => isAlias(node) || isCopied(node))) {
    return true;
  }
  let holdsCopied = false;
  const target = document.getIn(path, true);
  if (isNode(target)) {
    visit(target, (_, node) => {
      holdsCopied ||= isCopied(node);
    });
  }
  return holdsCopied;
}

/** A written entry takes the place of the one it replaces, and a new name goes at the end. */
function editEntry(document: Document, edit: EntryEdit, seen: Set<string>): void {
  const { key, noun: kind } = listSectionEntries[edit.list];
  const from = edit.draft === true;
  const to = edit.entry === undefined ? from : edit.entry['draft'] === true;
  const noun = (draft: boolean): string => (draft ? `draft ${kind}` : kind);
  const name = edit.entry === undefined ? edit.name : edit.entry['name'];
  if (typeof name !== 'string') {
    throw new ProfileError(`The entry for ${edit.name} needs a name`);
  }
  const touched = new Map([
    [
      `${edit.list}:${String(from)}:${edit.index === undefined ? key(edit.name) : `#${edit.index}`}`,
      `${noun(from)} ${edit.name}`,
    ],
    [`${edit.list}:${String(to)}:${edit.index === undefined ? key(name) : `#${edit.index}`}`, `${noun(to)} ${name}`],
  ]);
  for (const [each, label] of touched) {
    if (seen.has(each)) {
      throw new ProfileError(`The ${label} is edited more than once`);
    }
    seen.add(each);
  }
  const found: unknown = document.get(edit.list, true);
  if (found !== undefined && !isSeq(found)) {
    throw new ProfileError(`Cannot edit ${edit.list}: it is not a list`);
  }
  const list = isSeq(found) ? found : undefined;
  if (list !== undefined && holdsYamlAnchorOrAlias(list)) {
    throw new ProfileError(`Cannot edit ${edit.list}: the file shares parts of them with YAML anchors and aliases`);
  }
  const find = (wanted: string, draft: boolean): number =>
    list?.items.findIndex(
      (item) => isMap(item) && key(String(item.get('name'))) === key(wanted) && (item.get('draft') === true) === draft,
    ) ?? -1;
  const index = edit.index ?? find(edit.name, from);
  if (edit.entry === undefined) {
    if (list !== undefined && index !== -1) {
      list.items.splice(index, 1);
      if (list.items.length === 0) {
        document.delete(edit.list);
      }
    }
    return;
  }
  const other = find(name, to);
  // Positional repairs can rename another duplicate later in the same edit.
  // The complete edited file is checked for duplicate names before saving.
  if (edit.index === undefined && other !== -1 && other !== index) {
    const action =
      key(name) !== key(edit.name)
        ? `rename ${edit.name}`
        : to
          ? `make ${edit.name} a draft`
          : `finish the draft ${edit.name}`;
    const article = /^[aeiou]/iu.test(noun(to)) ? 'an' : 'a';
    throw new ProfileError(`Cannot ${action}: the file already has ${article} ${noun(to)} named ${name}`);
  }
  const item: unknown = list?.items[index];
  if (list === undefined) {
    document.set(edit.list, document.createNode([edit.entry]));
  } else if (isMap(item)) {
    updateMap(document, item, edit.entry);
  } else {
    // An empty list can only be written as `[]`. Its first entry is written as a block, as a list is by default.
    if (list.items.length === 0) {
      list.flow = false;
    }
    list.items.push(document.createNode(edit.entry));
  }
}

/** A file that doesn't name `owner_type` yet gets it first, with any comment over the file's first key kept above it. */
function setOwnerType(document: Document, value: unknown): void {
  const contents = document.contents;
  if (document.has('owner_type') || !isMap(contents)) {
    document.set('owner_type', value);
    return;
  }
  const pair = document.createPair('owner_type', value);
  const first = contents.items[0]?.key;
  if (isScalar(first) && isScalar(pair.key)) {
    moveLeadingCommentAndBlankLine(first, pair.key);
  }
  contents.items.unshift(pair);
}

/** The place in its list of an item a path names by position, as `['rulesets', '2']`. */
function listItemIndex(path: readonly string[]): number | undefined {
  const [list = '', index = ''] = path;
  return path.length === 2 && isListSection(list) && /^\d+$/u.test(index) ? Number(index) : undefined;
}

/** A section left empty goes too, so removing a setting leaves no trace. */
function deleteLeavingNoEmptySection(document: Document, path: readonly string[]): void {
  document.deleteIn(path);
  for (let depth = path.length - 1; depth > 0; depth -= 1) {
    const parent = document.getIn(path.slice(0, depth));
    if (isMap(parent) && parent.items.length === 0) {
      document.deleteIn(path.slice(0, depth));
    }
  }
}

interface EditedLayer<Read extends LayerRead> {
  /** The file's text from before the edits. */
  readonly original: string;
  readonly result: ResolvedLayer<Read>;
  readonly file: string;
  readonly text: string;
}

async function editChain<Read extends LayerRead>(
  file: string,
  edits: readonly ProfileEdit[] | ((head: Read) => readonly ProfileEdit[]),
  layer: Layer<Read>,
): Promise<EditedLayer<Read>> {
  const own = await readText(path.resolve(file), layer.noun, layer.textWhenMissing);
  const original = own.text;
  const document: Document = yamlDocument(original, own.file);
  const changes = typeof edits === 'function' ? edits(parseLayer(original, own.file, layer).read) : edits;
  if (!isMap(document.contents)) {
    document.contents = document.createNode({});
  }
  const seen = new Set<string>();
  const position = (edit: ProfileEdit): number => ('list' in edit ? edit.index : listItemIndex(edit.path)) ?? -1;
  // Positions refer to the original list, so removals must run from the end.
  for (const edit of [...changes].sort((a, b) => position(b) - position(a))) {
    if ('list' in edit) {
      editEntry(document, edit, seen);
      continue;
    }
    const key = edit.path.join('.');
    const removesListItem = edit.value === undefined && listItemIndex(edit.path) !== undefined;
    const removesDraftSection =
      edit.value === undefined &&
      edit.path.length === 2 &&
      edit.path[0] === 'drafts' &&
      isSettingsSection(edit.path[1]);
    if (!isEditable(edit.path) && !removesListItem && !removesDraftSection && !layer.ownTopLevelKeys.has(key)) {
      throw new ProfileError(`Cannot edit ${key}: it is not one setting of a profile section, or a draft of one`);
    }
    if (seen.has(key)) {
      throw new ProfileError(`${key} is edited more than once`);
    }
    seen.add(key);
    if (sharesPartsWithOtherSettings(document, edit.path)) {
      throw new ProfileError(
        `Cannot edit ${key}: the file shares it, or part of it, with another setting through YAML anchors and aliases`,
      );
    }
    if (edit.value !== undefined && edit.path.length === 1 && edit.path[0] === 'owner_type') {
      setOwnerType(document, edit.value);
      continue;
    }
    if (edit.value !== undefined) {
      for (let depth = 1; depth < edit.path.length; depth += 1) {
        const parent = edit.path.slice(0, depth);
        if (!isMap(document.getIn(parent, true))) {
          document.setIn(parent, document.createNode({}));
        }
      }
      document.setIn(
        edit.path,
        edit.value !== null && typeof edit.value === 'object' ? document.createNode(edit.value) : edit.value,
      );
      continue;
    }
    if (!document.hasIn(edit.path)) {
      continue;
    }
    if (edit.path.length === 1 && edit.path[0] === 'owner_type') {
      removeTopLevelKey(document, 'owner_type');
      continue;
    }
    deleteLeavingNoEmptySection(document, edit.path);
  }
  layer.tidyBeforeSave?.(document);
  const { links, listedProfiles } = await readChain(own.file, layer, document.toString({ lineWidth: 0 }));
  const [, ...base] = links;
  const indent = /^( +)\S/mu.exec(original)?.[1]?.length ?? 2;
  const resolveEdited = async (): Promise<ResolvedLayer<Read>> => {
    const edited = parseLayer(document.toString({ lineWidth: 0, indent }), own.file, layer);
    const editedLinks = [await linkTo(own.file, edited), ...base];
    const head = (await layer.settle?.(edited.read, path.dirname(own.file), listedProfiles)) ?? edited.read;
    return {
      head,
      ...resolveChain(editedLinks, own.file, head.adjust),
      listedProfiles,
      overrideWarnings: removalWarnings(editedLinks),
    };
  };
  let result = await resolveEdited();
  let removed = false;
  for (const section of settingsSections) {
    const settings = result.resolved.profile[section];
    if (settings === undefined) {
      continue;
    }
    for (const { key } of activeSettings(section, settings).inactive) {
      const at = [section, ...key.split('.')];
      if (!document.hasIn(at) || sharesPartsWithOtherSettings(document, at)) {
        continue;
      }
      deleteLeavingNoEmptySection(document, at);
      removed = true;
    }
  }
  if (removed) {
    result = await resolveEdited();
  }
  layer.check(result);
  return {
    original,
    result,
    file: own.file,
    text: documentText(document, original),
  };
}

/**
 * The file is read once, and `edits` says what to change from what that read
 * yields, so the edits and the text they change agree.
 */
export async function editLayer<Read extends LayerRead>(
  file: string,
  edits: readonly ProfileEdit[] | ((head: Read) => readonly ProfileEdit[]),
  layer: Layer<Read>,
): Promise<ResolvedLayer<Read>> {
  const edited = await editChain(file, edits, layer);
  try {
    await replaceFile(edited.file, edited.text, { create: false });
  } catch (error) {
    throw new ProfileError(`Cannot save ${layer.noun} ${edited.file}`, { cause: error });
  }
  return edited.result;
}

/**
 * Keeps the file's comments, line endings and indentation; YAML layout such
 * as quoting may be normalized. The file changes only when the result, with
 * the definitions it references, is a valid profile.
 */
export async function editProfile(file: string, edits: readonly ProfileEdit[]): Promise<ResolvedProfile> {
  return (await editLayer(file, edits, profileLayer)).resolved;
}

/** Checks the corrected result even when the saved configuration is invalid. */
export async function previewProfileChanges(file: string, edits: readonly ProfileEdit[]): Promise<ResolvedProfile> {
  return (await editChain(file, edits, profileLayer)).result.resolved;
}

export async function previewLayer<Read extends LayerRead>(
  file: string,
  edits: readonly ProfileEdit[],
  layer: Layer<Read>,
): Promise<{ before: ResolvedLayer<Read>; after: ResolvedLayer<Read> }> {
  const { original, result } = await editChain(file, edits, layer);
  return { before: await resolveLayer(file, layer, original), after: result };
}

export interface ProfilePreview {
  readonly before: ResolvedProfile;
  readonly after: ResolvedProfile;
}

export async function previewProfile(file: string, edits: readonly ProfileEdit[]): Promise<ProfilePreview> {
  const { before, after } = await previewLayer(file, edits, profileLayer);
  return { before: before.resolved, after: after.resolved };
}

function overrides(own: Link, { edit }: OwnerConflict): boolean {
  if (!('list' in edit)) {
    return false;
  }
  const { key } = listSectionEntries[edit.list];
  return (own.parsed[edit.list] ?? []).some((entry) => key(entry.name) === key(edit.name));
}

/**
 * A base the file builds on sets what the type lacks and the file doesn't
 * override it: the change edits only the file, so only the base can drop it.
 */
async function blockingBase(file: string, type: OwnerType | undefined, error: unknown): Promise<Error | undefined> {
  if (type === undefined || !(error instanceof ProfileError)) {
    return undefined;
  }
  // A file that no longer reads keeps the error it gave.
  const chain = await readChain(file, profileLayer).catch(() => undefined);
  if (chain === undefined) {
    return undefined;
  }
  const [own, ...base] = chain.links;
  // What the change removes from the file no longer overrides the base.
  const removed = new Set(
    ownerConflicts(own.parsed, type)
      .filter(({ edit }) => 'list' in edit && edit.entry === undefined)
      .map(conflictTarget),
  );
  for (const link of base) {
    const targets = conflictTargets(
      ownerConflicts(link.parsed, type).filter(
        (conflict) => removed.has(conflictTarget(conflict)) || !overrides(own, conflict),
      ),
    );
    if (targets.length > 0) {
      return new ProfileError(
        `${own.file} can't be for ${describeOwnerType(type)}, because ${link.file}, which it builds on, sets ${targets.join(', ')}, which ${describeOwnerType(type)} don't have. Change ${path.basename(link.file)} first.`,
        { cause: error },
      );
    }
  }
  return undefined;
}

/** The base profiles stay as they are, so the file changes only when they agree with the type. */
export async function changeOwnerType(file: string, type: OwnerType | undefined): Promise<ResolvedProfile> {
  try {
    return (await editLayer(file, (head) => ownerTypeEdits(head.layer, type), profileLayer)).resolved;
  } catch (error) {
    throw (await blockingBase(file, type, error)) ?? error;
  }
}

export function stringifyProfile(value: Profile & { readonly kind?: DefinitionKind }): string {
  const settings = activeProfileSettings(value);
  // Only a repository's own settings name a repository, so the text reads back as those.
  return stringify(settings.apply_to === undefined ? settings : { kind: 'repository', ...settings }, { lineWidth: 0 });
}

/** A repository's own settings and the profiles they apply over, in order, which the file itself doesn't name. */
export interface OwnSettings {
  readonly file: string;
  readonly repository: string;
  readonly profiles: readonly string[];
}

function ownSettingsLayer({ repository, profiles }: OwnSettings): Layer<LayerRead> {
  return {
    ...profileLayer,
    noun: "repository's own settings",
    schema: profileLayer.schema
      .superRefine(({ layer }, context) => {
        if (layer.apply_to?.toLowerCase() !== repository.toLowerCase()) {
          context.addIssue({
            code: 'custom',
            message: `The file is not for ${repository}'s own settings`,
            path: ['apply_to'],
          });
        }
      })
      .transform((read) => ({ ...read, listedProfiles: profiles })),
    textWhenMissing: stringify({ kind: 'repository', apply_to: repository }),
  };
}

/** Throws unless the text is the repository's own settings, whatever values in it still need putting right. */
export function assertOwnSettings(text: string, repository: string): void {
  const file = parseYaml(text);
  const named = getIn(file, ['apply_to']);
  if (
    !isRecord(file) ||
    file['kind'] !== 'repository' ||
    typeof named !== 'string' ||
    named.toLowerCase() !== repository.toLowerCase()
  ) {
    throw new ProfileError(
      `The own settings of ${repository} need "kind: repository" and "apply_to: ${repository}" at the top of the file`,
    );
  }
  const hasDraftEntry = listSections.some((list) => {
    const entries = file[list];
    return Array.isArray(entries) && entries.some((entry) => getIn(entry, ['draft']) === true);
  });
  if (file['drafts'] !== undefined || hasDraftEntry) {
    throw new ProfileError(ownSettingsHoldNoDrafts);
  }
}

/** Throws when the text by itself, whatever it references, is not a profile, a definition or own settings. */
export function assertProfileText(text: string, source: string): void {
  resolveChain([linkWithoutReferences(source, parseLayer(text, source, profileLayer))], source);
}

/** A file that doesn't exist yet reads as own settings that set nothing. */
export async function resolveOwnSettings(own: OwnSettings): Promise<ResolvedProfile> {
  return (await resolveLayer(own.file, ownSettingsLayer(own))).resolved;
}

/** The file goes once nothing is left in it, and a missing one is made by its first edit. */
export async function editOwnSettings(own: OwnSettings, edits: readonly ProfileEdit[]): Promise<ResolvedProfile> {
  const { file, text, result } = await editChain(own.file, edits, ownSettingsLayer(own));
  const setsNothing = Object.keys(result.head.layer).every((key) => ['kind', 'apply_to', 'owner_type'].includes(key));
  try {
    if (setsNothing) {
      await rm(file, { force: true });
    } else {
      await mkdir(path.dirname(file), { recursive: true });
      await replaceFile(file, text);
    }
  } catch (error) {
    throw new ProfileError(`Cannot save the own settings of ${own.repository}`, { cause: error });
  }
  return result.resolved;
}

/** Checks the corrected result even when the saved file is invalid. */
export async function previewOwnSettings(own: OwnSettings, edits: readonly ProfileEdit[]): Promise<ResolvedProfile> {
  return (await editChain(own.file, edits, ownSettingsLayer(own))).result.resolved;
}

/** The text as it is when no reference changes, or when it is no valid YAML. */
export function withRewrittenReferences(text: string, rewrite: (reference: string) => string): string {
  const document: Document | undefined = yamlDocumentIfValid(text);
  if (document === undefined) {
    return text;
  }
  const environments = document.get('environments', true);
  let hasChanged = false;
  for (const holder of [document.contents, ...(isSeq(environments) ? environments.items : [])]) {
    const references = isMap(holder) ? holder.get('references', true) : undefined;
    for (const { value } of isMap(references) ? references.items : []) {
      for (const item of isSeq(value) ? value.items : []) {
        if (isScalar(item) && typeof item.value === 'string') {
          const rewritten = rewrite(item.value);
          hasChanged ||= rewritten !== item.value;
          item.value = rewritten;
        }
      }
    }
  }
  return hasChanged ? documentText(document, text) : text;
}
