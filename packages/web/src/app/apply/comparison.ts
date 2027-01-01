import { computed, signal } from '@preact/signals';
import {
  createPlan,
  getIn,
  type GitHub,
  type NamedSecret,
  isRecord,
  listSectionEntries,
  lockChanges,
  type OverriddenSetting,
  parseRepo,
  type Plan,
  readAccess,
  resolveProfile,
  sectionsInShownOrder,
  settingCondition,
  skippedDrafts,
  type StagedApply,
  visibleText,
} from '@repotted/core';

import { dirname } from '../../engine/path.js';
import { failureMessage } from '../failure.js';
import { settingSections } from '../profile-editor/setting-fields.js';
import { hasWords, searchWords } from '../profile-editor/setting-search.js';
import { type FillerRecords, noFillerRecords } from '../repositories/filler-secrets.js';
import { profileName, profileNameBeside } from '../repositories/repository-profiles.js';
import { bypassActorInWords, type NewEntryField, newEntryFields } from './new-entry-fields.js';
import { valueInFewWords } from './value-in-few-words.js';

type Change = Plan['changes'][number];
type Warning = Plan['warnings'][number];
type Skipped = Plan['skipped'][number];
type Section = (typeof sectionsInShownOrder)[number];

export interface CompareRow {
  readonly kind: 'changes' | 'adds' | 'removes';
  readonly label: string;
  /** Its place in the profile, such as `merge.allow_squash_merge`, or what happens to a whole entry. */
  readonly key: string;
  readonly now: string;
  readonly wanted: string;
  /** What a new entry or site holds, on the one row that stands for it. */
  readonly fields?: readonly NewEntryField[];
  readonly lockReason: string | undefined;
  /** In an apply, what leaves the row's change out of it, such as `repository.has_wiki` or `rulesets/Main`. */
  readonly leaveOut?: string | undefined;
  /**
   * In an apply, whether the row comes from one of the apply's one-off
   * edits, which is changed or undone on the edits and not left out.
   */
  readonly oneOff?: boolean;
  /** In an apply, whether the repository's own settings set it, in place of its profiles or added to them. */
  readonly ownSetting?: boolean;
}

/** Which file sets each value of an apply, and which of those files hold the repository's own settings. */
export interface OwnSettingSources {
  readonly sources?: StagedApply['sources'];
  readonly files: readonly string[];
}

/** `change` is the change's index in the engine's staged plan; a null `field` leaves the whole change out. */
export interface RowExclusion {
  readonly change: number;
  readonly field: string | null;
  readonly key: string;
  /** Whether the apply's own one-off edits set what the key names. */
  readonly edited: boolean;
}

export interface CompareSection {
  readonly section: Section;
  readonly title: string;
  readonly rows: readonly CompareRow[];
}

/**
 * Something the profile sets that the plan changes nothing of. GitHub
 * nearly always has it as the profile sets it; the exception is a setting
 * the engine leaves out without a word because it can't apply with the
 * options chosen, such as a runner for a code scanning setup that is not
 * configured. So a row says there is no change, not what GitHub holds.
 */
export interface MatchRow {
  /**
   * Set for a secret, which no apply changes. One that is missing or holds the filler value still needs its value, so
   * it is no match and no difference, and always shows.
   */
  readonly secret?: 'missing' | 'filler' | 'set';
  readonly label: string;
  /** Its place in the profile for a setting, or what kind of entry it is. */
  readonly key: string;
  /** The value the profile sets; nothing for an entry, which is unchanged whole. */
  readonly value: string | undefined;
}

export function needsSecretValue({ secret }: MatchRow): boolean {
  return secret === 'missing' || secret === 'filler';
}

export interface MatchSection {
  readonly section: Section;
  readonly title: string;
  readonly rows: readonly MatchRow[];
}

export interface ShownSection extends CompareSection {
  readonly matches: readonly MatchRow[];
}

export interface Compared {
  readonly repository: string;
  readonly file: string;
  readonly profileName: string;
  readonly sections: readonly CompareSection[];
  readonly matching: readonly MatchSection[];
  /**
   * Where the Repotted App's access to the repository is reviewed on GitHub:
   * its installation's settings, `install` when it isn't installed there,
   * or undefined when GitHub wouldn't say.
   */
  readonly appAccess: { readonly settings: string } | 'install' | undefined;
  readonly skippedDrafts: readonly string[];
  readonly warnings: readonly string[];
}

export interface ComparedProfile {
  readonly file: string;
  readonly name: string;
  /** The folder the profiles are kept in, which paths in a message are given from; the profile's own when left out. */
  readonly folder?: string;
  readonly backLink?: ComparisonBackLink;
}

export interface ComparisonBackLink {
  readonly to: string;
  readonly label: string;
}

export type ComparisonState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'comparing'; readonly repository: string; readonly file: string; readonly profileName: string }
  | {
      readonly kind: 'failed';
      readonly repository: string;
      readonly file: string;
      readonly profileName: string;
      readonly message: string;
    }
  | ({ readonly kind: 'compared' } & Compared);

export const sectionTitles: Readonly<Record<Section, string>> = {
  repository: 'Repository',
  merge: 'Merge',
  security: 'Security',
  actions: 'Actions',
  custom_properties: 'Custom properties',
  pages: 'Pages',
  autolinks: 'Autolinks',
  actions_policies: 'Actions policies',
  rulesets: 'Rulesets',
  environments: 'Environments',
  variables: 'Variables',
  secrets: 'Secrets',
  labels: 'Labels',
};

export const entryNounByList: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(listSectionEntries).map(([list, { noun }]) => [list, noun]),
);

const fields = settingSections.flatMap((section) => section.groups.flatMap((group) => group.fields));

export const allowedPatternsPath = 'actions.selected_actions.patterns_allowed';
export const addedPatternsPath = 'actions.selected_actions.additional_patterns_allowed';

/** A plan has no row of its own for added patterns, only for the list they join. */
const fieldsWithRows = fields.filter((field) => field.path.join('.') !== addedPatternsPath);

export function kindOf(from: unknown, to: unknown): CompareRow['kind'] {
  return from === undefined ? 'adds' : to === undefined ? 'removes' : 'changes';
}

export function settingNames(path: string): { label: string; named: (value: unknown) => string } {
  const field = fields.find((item) => item.path.join('.') === path);
  return {
    label: field?.label ?? path.slice(path.indexOf('.') + 1),
    named: (value) =>
      field?.options.find((option) => JSON.stringify(option.value) === JSON.stringify(value))?.label ??
      valueInFewWords(value, 'Not set'),
  };
}

export function exclusionLabel(key: string): string {
  const slash = key.indexOf('/');
  if (slash !== -1) {
    const noun = entryNounByList[key.slice(0, slash)] ?? 'entry';
    return visibleText(`${noun.charAt(0).toUpperCase()}${noun.slice(1)}: ${key.slice(slash + 1)}`);
  }
  if (key === 'pages') {
    return 'GitHub Pages site';
  }
  const section = sectionsInShownOrder.find((name) => name === key);
  if (section !== undefined) {
    return sectionTitles[section];
  }
  const labels = fieldsWithRows
    .filter((field) => field.path.join('.') === key || field.path.join('.').startsWith(`${key}.`))
    .map((field) => field.label);
  if (labels.length > 0) {
    return labels.join(', ');
  }
  const label = settingNames(key).label.replaceAll('_', ' ');
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

const fieldGroups = settingSections.flatMap((section) =>
  section.groups.flatMap((group) => group.fields.map((field) => ({ path: field.path.join('.'), group: group.title }))),
);

function quotedList(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length === 1 ? (quoted[0] ?? '') : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1) ?? ''}`;
}

/**
 * The label of the setting at `path` in `section`. A group of settings is
 * named by its few labels, or by the editor groups that hold more of them.
 * A custom property, or a setting the editor doesn't show, keeps its name.
 */
function quotedSettingLabels(section: string, path: string): string {
  const full = `${section}.${path}`;
  const exact = fields.find((field) => field.path.join('.') === full);
  if (exact !== undefined) {
    return quotedList([exact.label]);
  }
  const under = fieldsWithRows.filter((field) => field.path.join('.').startsWith(`${full}.`));
  if (under.length === 0) {
    return quotedList([path]);
  }
  if (under.length <= 3) {
    return quotedList(under.map((field) => field.label));
  }
  const groups = fieldGroups.filter((item) => item.path.startsWith(`${full}.`)).map((item) => item.group);
  return quotedList([...new Set(groups)]);
}

function settingValueName(section: string, path: string, value: unknown): string {
  const named = settingNames(`${section}.${path}`).named(value);
  return named === 'On' || named === 'Off' ? named.toLowerCase() : `“${named}”`;
}

/** An exclusion of a staged apply, as `rulesets/Main`, `actions.access_level` or `labels`, in the review's words. */
function excludedName(key: string): string {
  const slash = key.indexOf('/');
  if (slash !== -1) {
    return `${entryNounByList[key.slice(0, slash)] ?? 'entry'} "${key.slice(slash + 1)}"`;
  }
  const dot = key.indexOf('.');
  const section = sectionsInShownOrder.find((name) => name === (dot === -1 ? key : key.slice(0, dot)));
  if (section === undefined) {
    return key;
  }
  return dot === -1
    ? sectionTitles[section]
    : `${quotedSettingLabels(section, key.slice(dot + 1))} in ${sectionTitles[section]}`;
}

function skipReason(section: string, inactiveWhile: Warning['inactive_while'], message: string): string {
  return inactiveWhile === undefined
    ? message
    : `it does not apply while ${quotedSettingLabels(section, inactiveWhile.key)} is ${inactiveWhile.values
        .map((value) => settingValueName(section, inactiveWhile.key, value))
        .join(' or ')}`;
}

export function entryFieldLabel(field: string): string {
  return field === 'bypass_actors' ? 'Bypass list' : field.replaceAll('_', ' ');
}

/** A plan warning as the review shows it, naming each setting by its label rather than its profile key. */
export function reviewNote({
  section,
  key,
  field,
  cause,
  exclusion,
  inactive_while: inactiveWhile,
  message,
}: Warning): string {
  if (exclusion !== undefined) {
    return `Excluding ${excludedName(exclusion)} leaves nothing out, since the profile sets nothing it names`;
  }
  if (cause === undefined || section === undefined) {
    return message;
  }
  const noun = entryNounByList[section];
  const where =
    noun !== undefined && key !== undefined
      ? `${field === undefined ? '' : `“${entryFieldLabel(field)}” of `}${noun} "${key}"`
      : key === undefined
        ? sectionTitles[section]
        : `${quotedSettingLabels(section, field === undefined ? key : `${key}.${field}`)} in ${sectionTitles[section]}`;
  return `Skipped ${where}: ${skipReason(section, inactiveWhile, message)}`;
}

/** A review note, with the setting or entry it names, by section and profile key, for one that names one. */
export interface LinkedReviewNote {
  readonly text: string;
  readonly about: { readonly section: string; readonly key: string } | undefined;
  /** What the plan skipped, so the review can't tell whether it would change: a section, or a setting, entry or field in it. */
  readonly skipped?: { readonly section: string; readonly key?: string; readonly field?: string } | undefined;
}

export function linkedReviewNote(warning: Warning): LinkedReviewNote {
  const { section, key, field, cause, exclusion } = warning;
  return {
    text: reviewNote(warning),
    skipped:
      exclusion === undefined && cause !== undefined && section !== undefined
        ? { section, ...(key === undefined ? {} : { key }), ...(field === undefined ? {} : { field }) }
        : undefined,
    about:
      exclusion === undefined && cause !== undefined && section !== undefined && key !== undefined
        ? { section, key: field === undefined || entryNounByList[section] !== undefined ? key : `${key}.${field}` }
        : undefined,
  };
}

/** A draft the plan leaves out, as the review lists it. */
export function draftNote({ section, target, unset }: Skipped): string {
  const noun = entryNounByList[section];
  const named =
    noun !== undefined
      ? `${noun.charAt(0).toUpperCase()}${noun.slice(1)} "${target}"`
      : section === 'pages' && target === 'absent'
        ? 'GitHub Pages site (turns the site off)'
        : `${quotedSettingLabels(section, target)} in ${sectionTitles[section]}`;
  return unset === true ? `${named} (stops managing it)` : named;
}

function settingRow(path: string, from: unknown, to: unknown, lock: string | undefined): CompareRow {
  const { label, named } = settingNames(path);
  return { kind: kindOf(from, to), label, key: path, now: named(from), wanted: named(to), lockReason: lock };
}

/** What an item of a list is known by, so the same item is compared with itself wherever it sits. */
function identityOf(item: unknown): string | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  if (item['actor_type'] !== undefined) {
    return `${valueInFewWords(item['actor_type'], '')} ${valueInFewWords(item['actor_id'] ?? undefined, 'any')}`.trim();
  }
  if (item['type'] !== undefined && item['id'] !== undefined) {
    return `${valueInFewWords(item['type'], '')} ${valueInFewWords(item['id'], '')}`;
  }
  const known = item['type'] ?? item['context'] ?? item['name'];
  return typeof known === 'string' ? known : undefined;
}

/**
 * What differs between two values of an entry's field, narrowed to where
 * they differ: a key of an object, or an item of a list by what it is known
 * by, so a rule with one changed number is that number and not two whole
 * lists of rules.
 */
export function narrowed(path: string, from: unknown, to: unknown): { path: string; from: unknown; to: unknown }[] {
  if (JSON.stringify(from) === JSON.stringify(to)) {
    return [];
  }
  if (isRecord(from) && isRecord(to)) {
    return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((key) =>
      narrowed(`${path}.${key}`, from[key], to[key]),
    );
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    const before = new Map(from.map((item: unknown) => [identityOf(item), item]));
    const after = new Map(to.map((item: unknown) => [identityOf(item), item]));
    // Items with nothing to know them by, or two known by the same, are compared as the whole list.
    if (!before.has(undefined) && !after.has(undefined) && before.size === from.length && after.size === to.length) {
      return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) =>
        narrowed(`${path}[${key ?? ''}]`, before.get(key), after.get(key)),
      );
    }
  }
  return [{ path, from, to }];
}

/** A group is opened where the editor shows its parts as settings of their own. */
function settingValuesByPath(path: string, values: Readonly<Record<string, unknown>>): [string, unknown][] {
  return Object.entries(values).flatMap(([key, value]): [string, unknown][] => {
    const at = `${path}.${key}`;
    const opens =
      isRecord(value) &&
      !fields.some((field) => field.path.join('.') === at) &&
      fields.some((field) => field.path.join('.').startsWith(`${at}.`));
    return opens ? settingValuesByPath(at, value) : [[at, value]];
  });
}

/**
 * What GitHub makes with the change, less what is left at nothing. A ruleset
 * that names no branches or tags covers none, so that is said. A push ruleset
 * has none to name.
 */
function fieldsOfCreate({ section, fields: made }: Change): readonly NewEntryField[] {
  const values = Object.fromEntries(made.map(({ field, to }) => [field, to]));
  const coversNamedRefs = section === 'rulesets' && values['target'] !== 'push';
  return newEntryFields(coversNamedRefs ? { ...values, conditions: values['conditions'] ?? {} } : values);
}

function rowsOf(change: Change, lock: string | undefined): CompareRow[] {
  if (change.entry !== undefined) {
    const { branch_policy: policy, variable, secret } = change.entry;
    const noun =
      policy !== undefined
        ? `${policy.type} policy`
        : variable !== undefined
          ? 'variable'
          : secret !== undefined
            ? 'secret'
            : (entryNounByList[change.section] ?? 'entry');
    const partOfEntry = policy ?? variable ?? secret;
    const name = partOfEntry === undefined ? change.entry.name : `${change.entry.name}: ${partOfEntry.name}`;
    if (change.action === 'create') {
      const wanted =
        noun === 'variable'
          ? valueInFewWords(change.fields.find(({ field }) => field === 'value')?.to, 'Created')
          : 'Created';
      return [
        {
          kind: 'adds',
          label: name,
          key: `new ${noun}`,
          now: 'Not on GitHub',
          wanted,
          fields: partOfEntry === undefined && noun !== 'variable' ? fieldsOfCreate(change) : [],
          lockReason: lock,
        },
      ];
    }
    if (change.action === 'delete') {
      return [
        {
          kind: 'removes',
          label: name,
          key: `${noun} deleted`,
          now:
            noun === 'secret'
              ? 'Set'
              : valueInFewWords(change.fields.find(({ field }) => field === 'value')?.from, 'On GitHub'),
          wanted: 'Deleted',
          lockReason: lock,
        },
      ];
    }
    return change.fields
      .flatMap((field) => narrowed(field.field, field.from, field.to))
      .map((field) => ({
        kind: kindOf(field.from, field.to),
        label: name,
        key: field.path,
        now: valueInFewWords(field.from, 'Not set'),
        wanted: valueInFewWords(field.to, 'Not set'),
        lockReason: lock,
      }));
  }
  // A settings section GitHub makes or deletes whole, as it does a Pages site, is one row.
  if (change.action !== 'update') {
    const makes = change.action === 'create';
    return [
      {
        kind: makes ? 'adds' : 'removes',
        label: change.section === 'pages' ? 'GitHub Pages site' : change.target,
        key: change.section,
        now: makes ? 'Not on GitHub' : 'On GitHub',
        wanted: makes ? 'Created' : 'Deleted',
        fields: change.fields.flatMap(({ field, to }) =>
          settingValuesByPath(change.section, { [field]: to }).map(([path, value]) => ({
            key: path,
            value: settingNames(path).named(value),
          })),
        ),
        lockReason: lock,
      },
    ];
  }
  return change.fields.flatMap((field) => {
    const path = `${change.section}.${field.field}`;
    // A group of settings, such as the selected actions, is a row for each setting in it that differs.
    const grouped = fields.some((item) => item.path.join('.').startsWith(`${path}.`));
    if (grouped && (isRecord(field.to) || isRecord(field.from))) {
      const from = isRecord(field.from) ? field.from : {};
      const to = isRecord(field.to) ? field.to : {};
      return Object.keys(to)
        .filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key]))
        .map((key) => settingRow(`${path}.${key}`, from[key], to[key], lock));
    }
    return [settingRow(path, field.from, field.to, lock)];
  });
}

function isOwnSetting(change: Change, row: CompareRow, own: OwnSettingSources | undefined): boolean {
  if (own?.sources === undefined || own.files.length === 0) {
    return false;
  }
  const { files } = own;
  const sources = own.sources[change.section];
  const setBy = (key: string): boolean => files.includes(sources[key] ?? '');
  if (change.entry !== undefined) {
    return setBy(change.entry.name);
  }
  const key = row.key.slice(change.section.length + 1);
  return (
    setBy(key) || (key === 'selected_actions.patterns_allowed' && setBy('selected_actions.additional_patterns_allowed'))
  );
}

export function compareSections(
  plan: Plan,
  locks: ReadonlyMap<number, string>,
  exclusions: readonly RowExclusion[] = [],
  own?: OwnSettingSources,
): CompareSection[] {
  const rowsBySection = new Map<Change['section'], CompareRow[]>();
  /** A row with what leaves it out: its field's key for a setting, and its change's for anything made, removed, or listed. */
  const leavable = (index: number, row: CompareRow): CompareRow => {
    const of = exclusions.filter((exclusion) => exclusion.change === index);
    const field = of.find(
      (exclusion) => exclusion.field !== null && (row.key === exclusion.key || row.key.startsWith(`${exclusion.key}.`)),
    );
    const found = field ?? of.find((exclusion) => exclusion.field === null);
    if (found === undefined) {
      return row;
    }
    // The engine refuses to exclude what the apply itself edits, so such a row is undone on the edits instead.
    return found.edited ? { ...row, oneOff: true } : { ...row, leaveOut: found.key };
  };
  // GitHub can't edit an autolink, so a plan remakes one with a delete and a create, which is one change to it here.
  const autolinks = (action: Change['action']): Map<string, number> =>
    new Map(
      plan.changes.flatMap((change, index) =>
        change.section === 'autolinks' && change.action === action ? [[change.entry.name, index] as const] : [],
      ),
    );
  const deleted = autolinks('delete');
  const created = autolinks('create');
  for (const [index, change] of plan.changes.entries()) {
    const remade = change.section === 'autolinks' && deleted.has(change.entry.name) && created.has(change.entry.name);
    if (remade && change.action === 'delete') {
      continue;
    }
    const rows = (
      remade
        ? rowsOf(
            { ...change, action: 'update' },
            locks.get(index) ?? locks.get(deleted.get(change.entry.name) ?? index),
          )
        : rowsOf(change, locks.get(index))
    )
      .map((row) => leavable(index, row))
      .map((row) => (row.oneOff !== true && isOwnSetting(change, row, own) ? { ...row, ownSetting: true } : row));
    rowsBySection.set(change.section, [...(rowsBySection.get(change.section) ?? []), ...rows]);
  }
  return [...rowsBySection]
    .filter(([, rows]) => rows.length > 0)
    .map(([section, rows]) => ({ section, title: sectionTitles[section], rows }));
}

/**
 * A setting or entry the profile sets that the plan skips, because another
 * setting turns it off on GitHub or another of the repository's profiles
 * overrides it, which the review shows greyed out in its section rather than
 * as a note.
 */
export interface SkippedSettingRow {
  readonly kind: 'skipped';
  readonly section: string;
  readonly label: string;
  /** Its place in the profile, such as `actions.allowed_actions`. */
  readonly key: string;
  /** The value the profile sets, which the apply doesn't write. */
  readonly value: string;
  readonly reason: string;
  /** The key of the row it follows, where the plan changes that one: the nearest setting above it that turns it off, or its own from a later profile. */
  readonly after: string | undefined;
  /** The setting or entry it is, as a review note's **Edit** goes to it. */
  readonly about: { readonly section: string; readonly key: string };
}

const settingSectionNames = new Set(settingSections.map((section) => section.section));

/** The settings with a value at or under `at` in a section of the profile, by their place in the profile. */
function settingValuesAt(desired: unknown, section: string, at: string): [string, unknown][] {
  const value = getIn(desired, [section, ...at.split('.')]);
  const path = `${section}.${at}`;
  if (value === undefined) {
    return [];
  }
  return isRecord(value) && !fields.some((field) => field.path.join('.') === path)
    ? settingValuesByPath(path, value)
    : [[path, value]];
}

/** The nearest setting above `key` whose value turns it off, of those the review has a row for. */
function rowTurningOff(section: string, key: string, rowKeys: ReadonlySet<string>): string | undefined {
  const above = settingCondition(section, key)?.otherSettingKeyInSameSection;
  if (above === undefined) {
    return undefined;
  }
  return rowKeys.has(`${section}.${above}`) ? `${section}.${above}` : rowTurningOff(section, above, rowKeys);
}

/**
 * Splits the plan's warnings into the settings it skips because another
 * setting turns them off, as rows, and the rest, as review notes.
 */
export function reviewOfWarnings(
  plan: Plan,
  sections: readonly CompareSection[],
): { readonly skipped: readonly SkippedSettingRow[]; readonly notes: readonly LinkedReviewNote[] } {
  const rowKeys = new Set(sections.flatMap((section) => section.rows.map((row) => row.key)));
  const skipped: SkippedSettingRow[] = [];
  const notes: LinkedReviewNote[] = [];
  for (const warning of plan.warnings) {
    const { section, key, field, cause, exclusion, inactive_while: inactiveWhile, message } = warning;
    const at = key === undefined ? undefined : field === undefined ? key : `${key}.${field}`;
    const values =
      cause === 'not_applicable' &&
      exclusion === undefined &&
      section !== undefined &&
      at !== undefined &&
      settingSectionNames.has(section)
        ? settingValuesAt(plan.desired, section, at)
        : [];
    if (section === undefined || values.length === 0) {
      notes.push(linkedReviewNote(warning));
      continue;
    }
    const reason = `Not applied: ${skipReason(section, inactiveWhile, message)}`;
    for (const [path, value] of values) {
      if (skipped.some((row) => row.key === path)) {
        continue;
      }
      const { label, named } = settingNames(path);
      const own = path.slice(section.length + 1);
      skipped.push({
        kind: 'skipped',
        section,
        label,
        key: path,
        value: named(value),
        reason,
        after: rowTurningOff(section, own, rowKeys),
        about: { section, key: own },
      });
    }
  }
  const shownAt = (row: SkippedSettingRow): number => {
    const at = fields.findIndex((field) => field.path.join('.') === row.key);
    return at === -1 ? fields.length : at;
  };
  // In the order the editor shows them, which the plan's warnings don't keep.
  return { skipped: skipped.toSorted((one, other) => shownAt(one) - shownAt(other)), notes };
}

function overriddenRow(
  { key, value, profile, overridden_by: overriding }: OverriddenSetting,
  byOwnSettings: boolean,
): SkippedSettingRow {
  const reason = byOwnSettings
    ? `Not applied: this repository's own settings set it, over ${profileName(profile)}.`
    : `Not applied: this repository gets it from ${profileNameBeside(overriding, profile)}, which applies after ${profileNameBeside(profile, overriding)}.`;
  const slash = key.indexOf('/');
  if (slash === -1) {
    const section = key.slice(0, key.indexOf('.'));
    const { label, named } = settingNames(key);
    return {
      kind: 'skipped',
      section,
      label,
      key,
      value: named(value),
      reason,
      after: key,
      about: { section, key: key.slice(section.length + 1) },
    };
  }
  const section = key.slice(0, slash);
  const entry = isRecord(value) ? value : {};
  const named = entry['name'] ?? entry['key_prefix'];
  const name = typeof named === 'string' ? named : key.slice(slash + 1);
  return {
    kind: 'skipped',
    section,
    label: name,
    key: entryNounByList[section] ?? 'entry',
    value: entry['absent'] === true ? 'Removed' : `Set by ${profileNameBeside(profile, overriding)}`,
    reason,
    after: undefined,
    about: { section, key: name },
  };
}

/** What a review shows of one repository's plan, besides what the apply leaves out of it. */
export interface PlanReview {
  readonly sections: readonly CompareSection[];
  readonly skippedDrafts: readonly string[];
  readonly warnings: readonly LinkedReviewNote[];
  /** What the profiles set and the plan skips for another setting or profile, which the review shows in its sections. */
  readonly skippedSettings: readonly SkippedSettingRow[];
  /** What the profiles set that needs no change, which the review lists only for a search. */
  readonly matching: readonly MatchSection[];
  /** What the profiles set together, without what the apply leaves out. */
  readonly desired: Plan['desired'];
}

export interface ReviewSection {
  readonly section: string;
  readonly title: string;
  readonly rows: readonly (CompareRow | SkippedSettingRow)[];
}

/**
 * The review's sections with each skipped setting under the row of the
 * setting that turns it off, or last in its section where the plan doesn't
 * change that one. A section the plan only skips settings in comes after
 * those it changes.
 */
export function reviewSections(
  sections: readonly CompareSection[],
  skipped: readonly SkippedSettingRow[],
): ReviewSection[] {
  const withChanges = sections.map((section): ReviewSection => {
    const here = skipped.filter((row) => row.section === section.section);
    return {
      section: section.section,
      title: section.title,
      rows: [
        ...section.rows.flatMap((row) => [row, ...here.filter((item) => item.after === row.key)]),
        ...here.filter((item) => !section.rows.some((row) => row.key === item.after)),
      ],
    };
  });
  const onlySkipped = sectionsInShownOrder
    .filter((name) => !sections.some((section) => section.section === name))
    .flatMap((name): ReviewSection[] => {
      const here = skipped.filter((row) => row.section === name);
      return here.length === 0 ? [] : [{ section: name, title: sectionTitles[name], rows: here }];
    });
  return [...withChanges, ...onlySkipped];
}

function secretRows(secrets: Plan['secrets'], holdsFiller: (secret: NamedSecret) => boolean): MatchRow[] {
  return secrets.map((secret) => ({
    get secret() {
      return holdsFiller(secret) ? 'filler' : secret.state;
    },
    label: secret.name,
    key: secret.environment === undefined ? 'secret' : `secret in ${secret.environment}`,
    value:
      secret.state === 'set'
        ? `Set on GitHub ${new Date(secret.updated_at).toLocaleDateString([], { dateStyle: 'medium' })}`
        : 'Not set on GitHub',
  }));
}

/**
 * Leaves out what the plan didn't read or said it skipped: a section,
 * setting or entry a warning left out, and the settings of a section that is
 * made or deleted whole. The secrets are those of environments too, set and
 * missing.
 */
function matchSections(plan: Plan, holdsFiller: (secret: NamedSecret) => boolean = () => false): MatchSection[] {
  const desired: unknown = plan.desired;
  const wanted = isRecord(desired) ? desired : {};
  const skips = plan.warnings.filter((warning) => warning.cause !== undefined);
  const differing = compareSections(plan, new Map());
  return sectionsInShownOrder.flatMap((section): MatchSection[] => {
    const title = sectionTitles[section];
    const values = wanted[section];
    const changes = plan.changes.filter((change) => change.section === section);
    if (section !== 'secrets' && skips.some((warning) => warning.section === section && warning.key === undefined)) {
      return [];
    }
    let rows: MatchRow[] = [];
    if (section === 'secrets') {
      rows = secretRows(plan.secrets, holdsFiller);
    } else if (Array.isArray(values)) {
      const touched = new Set([
        ...changes.map((change) => change.entry?.name),
        ...skips.flatMap((warning) => (warning.section === section ? [warning.key] : [])),
      ]);
      rows = values.flatMap((entry: unknown): MatchRow[] => {
        const known = isRecord(entry) ? (entry['name'] ?? entry['key_prefix']) : undefined;
        return typeof known !== 'string' || touched.has(known) || (isRecord(entry) && entry['absent'] === true)
          ? []
          : [{ label: known, key: entryNounByList[section] ?? 'entry', value: undefined }];
      });
    } else if (isRecord(values) && !changes.some((change) => change.action !== 'update')) {
      const differs = (differing.find((item) => item.section === section)?.rows ?? []).map((row) => row.key);
      rows = settingValuesByPath(section, values).flatMap(([path, value]): MatchRow[] => {
        const rest = path.slice(section.length + 1);
        const [top = ''] = rest.split('.');
        const skipped = skips.some(
          (warning) =>
            warning.section === section &&
            (warning.field === undefined ? warning.key === top : `${warning.key ?? ''}.${warning.field}` === rest),
        );
        if (skipped || differs.includes(path === addedPatternsPath ? allowedPatternsPath : path)) {
          return [];
        }
        const { label, named } = settingNames(path);
        return [{ label, key: path, value: named(value) }];
      });
    }
    return rows.length === 0 ? [] : [{ section, title, rows }];
  });
}

const nounList = new Intl.ListFormat('en');

/** What a new ruleset holds that leaves it without the effect its name promises. */
function newRulesetNotes(plan: Plan): LinkedReviewNote[] {
  return plan.changes.flatMap((change) => {
    if (change.section !== 'rulesets' || change.action !== 'create') {
      return [];
    }
    const { name } = change.entry;
    const valueOf = (key: string): unknown => change.fields.find(({ field }) => field === key)?.to;
    const enforcement = valueOf('enforcement');
    const actors = valueOf('bypass_actors');
    return [
      ...(enforcement === 'disabled' ? [`New ruleset "${name}" is disabled, so it blocks nothing`] : []),
      ...(enforcement === 'evaluate'
        ? [`New ruleset "${name}" only evaluates, so it reports what it would block and blocks nothing`]
        : []),
      ...(Array.isArray(actors) && actors.length > 0
        ? [`New ruleset "${name}" can be bypassed by ${nounList.format(actors.map(bypassActorInWords))}`]
        : []),
    ].map((text) => ({ text, about: { section: change.section, key: name } }));
  });
}

export function reviewOfPlan(
  plan: Plan,
  locks: ReadonlyMap<number, string>,
  exclusions: readonly RowExclusion[],
  own?: OwnSettingSources,
  overridden: readonly OverriddenSetting[] = [],
): PlanReview {
  const sections = compareSections(plan, locks, exclusions, own);
  const { skipped, notes } = reviewOfWarnings(plan, sections);
  return {
    sections,
    matching: matchSections(plan),
    desired: plan.desired,
    skippedDrafts: plan.skipped.map(draftNote),
    warnings: [...newRulesetNotes(plan), ...notes],
    skippedSettings: [
      ...skipped,
      ...overridden.map((setting) => overriddenRow(setting, own?.files.includes(setting.overridden_by) === true)),
    ],
  };
}

/**
 * Comparing only reads from GitHub. One comparison counts at a time, so a
 * slower one never replaces a later one's result.
 */
export class Comparison {
  readonly state = signal<ComparisonState>({ kind: 'idle' });
  readonly search = signal('');
  readonly showOnlyLockedDifferences = signal(false);
  readonly showOnlyDifferences = signal(true);
  readonly backLink = signal<ComparisonBackLink | undefined>(undefined);

  readonly #github: GitHub;
  readonly #onSignedOut: () => void;
  readonly #fillers: Pick<FillerRecords, 'holds'>;
  #latestComparisonTurn = 0;
  #lastCompared: { readonly repository: string; readonly profile: ComparedProfile } | undefined;

  constructor(github: GitHub, onSignedOut: () => void, fillers: Pick<FillerRecords, 'holds'> = noFillerRecords) {
    this.#github = github;
    this.#onSignedOut = onSignedOut;
    this.#fillers = fillers;
  }

  readonly counts = computed(() => {
    const state = this.state.value;
    const rows = state.kind === 'compared' ? state.sections.flatMap((section) => section.rows) : [];
    const matching = state.kind === 'compared' ? state.matching.flatMap((section) => section.rows) : [];
    return {
      differences: rows.length,
      locked: rows.filter((row) => row.lockReason !== undefined).length,
      matches: matching.filter((row) => !needsSecretValue(row)).length,
      missingSecrets: matching.filter((row) => row.secret === 'missing').length,
      fillerSecrets: matching.filter((row) => row.secret === 'filler').length,
    };
  });

  readonly shown = computed((): ShownSection[] => {
    const state = this.state.value;
    if (state.kind !== 'compared') {
      return [];
    }
    const words = searchWords(this.search.value);
    const locked = this.showOnlyLockedDifferences.value;
    const shows = (row: MatchRow): boolean => !locked && (needsSecretValue(row) || !this.showOnlyDifferences.value);
    const found = (title: string, row: { label: string; key: string; fields?: readonly NewEntryField[] }): boolean =>
      hasWords([title, row.label, row.key, ...(row.fields ?? []).map(({ key }) => key)], words);
    return sectionsInShownOrder
      .map((section): ShownSection => {
        const title = sectionTitles[section];
        return {
          section,
          title,
          rows: (state.sections.find((item) => item.section === section)?.rows ?? []).filter(
            (row) => (!locked || row.lockReason !== undefined) && found(title, row),
          ),
          matches: (state.matching.find((item) => item.section === section)?.rows ?? []).filter(
            (row) => shows(row) && found(title, row),
          ),
        };
      })
      .filter((section) => section.rows.length > 0 || section.matches.length > 0);
  });

  async compare(repository: string, profile: ComparedProfile): Promise<void> {
    const turn = (this.#latestComparisonTurn += 1);
    this.#lastCompared = { repository, profile };
    this.backLink.value = profile.backLink;
    this.search.value = '';
    this.showOnlyLockedDifferences.value = false;
    this.state.value = { kind: 'comparing', repository, file: profile.file, profileName: profile.name };
    try {
      const repo = parseRepo(repository);
      const resolved = await resolveProfile(profile.file);
      const [plan, access] = await Promise.all([
        createPlan(this.#github, repo, resolved.profile, skippedDrafts(resolved.drafts)),
        readAccess(this.#github, repo),
      ]);
      if (turn !== this.#latestComparisonTurn) {
        return;
      }
      const locks = new Map(lockChanges(access, plan.changes).map((lock) => [lock.change, lock.reason]));
      this.state.value = {
        kind: 'compared',
        repository,
        file: profile.file,
        profileName: profile.name,
        sections: compareSections(plan, locks),
        matching: matchSections(plan, (secret) => this.#fillers.holds(repository, secret)),
        appAccess:
          access.app.status === 'not_installed'
            ? 'install'
            : access.app.status === 'installed' && access.app.settings_url !== null
              ? { settings: access.app.settings_url }
              : undefined,
        skippedDrafts: plan.skipped.map(draftNote),
        warnings: plan.warnings.map(reviewNote),
      };
    } catch (error) {
      const message = failureMessage(error, this.#onSignedOut);
      if (turn === this.#latestComparisonTurn) {
        this.state.value = {
          kind: 'failed',
          repository,
          file: profile.file,
          profileName: profile.name,
          // The profile goes by its name, and a file it references by its path among the profiles, not by where the browser keeps them.
          message: message
            .replaceAll(profile.file, profile.name)
            .replaceAll(`${profile.folder ?? dirname(profile.file)}/`, ''),
        };
      }
    }
  }

  async again(): Promise<void> {
    if (this.#lastCompared !== undefined) {
      await this.compare(this.#lastCompared.repository, this.#lastCompared.profile);
    }
  }

  /** Leaves behind a comparison still being made. */
  close(): void {
    this.#latestComparisonTurn += 1;
    this.state.value = { kind: 'idle' };
    this.backLink.value = undefined;
  }
}
