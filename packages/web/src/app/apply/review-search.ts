import { getIn, isRecord, type SecretPlace, sectionsInShownOrder } from '@repotted/core';

import { counted } from '../counted.js';
import { entryNamesIn } from '../profile-editor/entry-names.js';
import { settingSections } from '../profile-editor/setting-fields.js';
import { hasWords, searchWords, settingSearchText } from '../profile-editor/setting-search.js';
import type { BatchSecret } from './batch-secrets.js';
import {
  addedPatternsPath,
  allowedPatternsPath,
  type CompareRow,
  entryNounByList,
  exclusionLabel,
  type LinkedReviewNote,
  type MatchRow,
  type PlanReview,
  type ReviewSection,
  reviewSections,
  sectionTitles,
  type SkippedSettingRow,
} from './comparison.js';
import { type ReviewedSecret, type SecretGroup, secretGroupTitle } from './secret-groups.js';

type Row = CompareRow | SkippedSettingRow | MatchRow;
type SearchedReview = PlanReview & {
  readonly leftOut: readonly string[];
  /** Only in a review that asks for the secrets' values. */
  readonly secretGroups?: readonly SecretGroup[];
};

const settingPaths = settingSections.flatMap((section) =>
  section.groups.flatMap((group) => group.fields.map((field) => field.path)),
);

/** What a row says in place of a value, for something that has none. */
const wordsForNoValue = new Set(['On GitHub', 'Not on GitHub', 'Not set']);

export interface FoundSection extends ReviewSection {
  /** What the profile sets that needs no change, which the review lists only for a search. */
  readonly unchanged: readonly MatchRow[];
}

export interface FoundAmounts {
  readonly differences: number;
  /** Of the differences, those GitHub would refuse for now. */
  readonly needAccess: number;
  readonly unchanged: number;
  readonly notApplied: number;
  readonly leftOut: number;
  readonly notes: number;
  readonly secrets: number;
}

export interface FoundInReview {
  readonly sections: readonly FoundSection[];
  /** By the keys that put each back. */
  readonly leftOut: readonly string[];
  readonly secretGroups: readonly SecretGroup[];
  readonly amounts: FoundAmounts;
  /** Whether the review removes or leaves out an entry or a site, of which it knows no more than that. */
  readonly holdsUnsearchedEntries: boolean;
}

function nameOfEntry(entry: unknown): string | undefined {
  const name = isRecord(entry) ? (entry['name'] ?? entry['key_prefix']) : undefined;
  return typeof name === 'string' ? name : undefined;
}

function entriesOf(
  review: SearchedReview,
  section: string,
): readonly { readonly name: string; readonly entry: unknown }[] {
  const entries = getIn(review.desired, [section]);
  return (Array.isArray(entries) ? entries : []).flatMap((entry: unknown) => {
    const name = nameOfEntry(entry);
    return name === undefined ? [] : [{ name, entry }];
  });
}

function textOfEntry(section: string, entry: unknown): string {
  // Escaped, a line break in a variable's value would start the next word with an n.
  const text = JSON.stringify(entry, (_key, value: unknown) =>
    typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ') : value,
  );
  return [text, entryNamesIn(section, text)].join(' ');
}

const environmentVariableKeys = new Set(['new variable', 'value', 'variable removed']);

function isEnvironmentVariable(section: string, { key }: Row): boolean {
  return section === 'environments' && environmentVariableKeys.has(key);
}

/** The fields a row changes that its key doesn't name. */
function fieldsBehindRow(section: string, row: Row): readonly string[] {
  if (isEnvironmentVariable(section, row)) {
    return ['variables'];
  }
  const { key } = row;
  if (section === 'environments' && /\bpolicy(?: removed)?$/u.test(key)) {
    return ['deployment_branch_policy', 'branch_policies'];
  }
  return section === 'labels' && key === 'name' ? ['renamed_from'] : [];
}

/** What the profiles set at a place in a settings section, by its value and every name of each setting there. */
function textOfSettingsAt(review: SearchedReview, at: readonly string[]): string {
  const settings = settingPaths.filter(
    (path) => at.every((key, index) => path[index] === key) && getIn(review.desired, path) !== undefined,
  );
  return [
    JSON.stringify(getIn(review.desired, at) ?? ''),
    ...settings.map((path) => settingSearchText(path.join('.'))),
  ].join(' ');
}

function textOfRow(review: SearchedReview, { section, title }: ReviewSection, row: Row): string {
  const values = 'now' in row ? [row.now, row.wanted] : 'secret' in row ? [] : [row.value ?? ''];
  // A variable can be given any text as its value, these words too.
  const newValueOfVariable =
    'now' in row && (section === 'variables' || isEnvironmentVariable(section, row)) ? row.wanted : undefined;
  const shown = [
    title,
    row.label,
    row.key,
    ...('now' in row ? (row.fields ?? []) : []).flatMap(({ key, value }) => [key, value]),
    ...values.filter((value) => value === newValueOfVariable || !wordsForNoValue.has(value)),
  ].join(' ');
  if (entryNounByList[section] !== undefined) {
    const isWhole = 'now' in row ? row.wanted === 'Created' : !('kind' in row);
    const whole = isWhole ? entriesOf(review, section).find(({ name }) => name === row.label) : undefined;
    const fields = fieldsBehindRow(section, row);
    return [
      shown,
      ...fields,
      entryNamesIn(section, [row.key, ...fields, ...(isEnvironmentVariable(section, row) ? [] : values)].join('\n')),
      whole === undefined ? '' : textOfEntry(section, whole.entry),
    ].join(' ');
  }
  // A section made or deleted whole, as a Pages site is, takes every setting in it along.
  if (row.key === section) {
    const settings =
      'now' in row && row.wanted === 'Deleted' ? settingPaths.filter(([first]) => first === section) : [];
    return [
      shown,
      textOfSettingsAt(review, [section]),
      ...settings.map((path) => settingSearchText(path.join('.'))),
    ].join(' ');
  }
  const addsPatterns =
    row.key === allowedPatternsPath && getIn(review.desired, addedPatternsPath.split('.')) !== undefined;
  return [shown, settingSearchText(row.key), addsPatterns ? settingSearchText(addedPatternsPath) : ''].join(' ');
}

const listsWithRowsOfTheirOwn = new Set(['branch_policies', 'variables']);

/** The entry without the fields the plan changes or skipped, and without its branch policies and variables that have rows of their own. */
function restOfEntry(
  review: SearchedReview,
  section: string,
  { name, entry }: { readonly name: string; readonly entry: unknown },
  rows: readonly CompareRow[],
): Readonly<Record<string, unknown>> {
  const fieldsNotInRest = new Set([
    ...review.warnings.flatMap(({ skipped }) =>
      skipped?.section === section && skipped.key === name ? [skipped.field] : [],
    ),
    ...rows.filter((row) => row.label === name).flatMap((row) => [row.key, ...fieldsBehindRow(section, row)]),
  ]);
  return Object.fromEntries(
    Object.entries(isRecord(entry) ? entry : {}).flatMap(([field, value]) => {
      if (fieldsNotInRest.has(field)) {
        return [];
      }
      if (!listsWithRowsOfTheirOwn.has(field) || !Array.isArray(value)) {
        return [[field, value]];
      }
      const labelsOfChanged = rows
        .filter((row) => row.label.startsWith(`${name}: `) && fieldsBehindRow(section, row).includes(field))
        .map((row) => row.label);
      const unchanged = value.filter((item) => !labelsOfChanged.includes(`${name}: ${nameOfEntry(item) ?? ''}`));
      return unchanged.length === 0 && labelsOfChanged.length > 0 ? [] : [[field, unchanged]];
    }),
  );
}

/** Entries that no row stands for whole: what stays of one that changes in part, and one already removed. */
function entriesWithoutRows(
  review: SearchedReview,
  section: string,
  rows: readonly CompareRow[],
): readonly { readonly row: MatchRow; readonly text: string }[] {
  const noun = entryNounByList[section] ?? 'entry';
  const unchanged = review.matching.find((item) => item.section === section)?.rows ?? [];
  const skipsWhole = (name: string): boolean =>
    review.warnings.some(
      ({ skipped }) =>
        skipped?.section === section &&
        (skipped.key === undefined || (skipped.key === name && skipped.field === undefined)),
    );
  return entriesOf(review, section)
    .filter(({ name }) => !skipsWhole(name) && !unchanged.some((row) => row.label === name))
    .flatMap(({ name, entry }) => {
      const own = rows.filter((row) => row.label === name);
      if (own.some((row) => row.key === `new ${noun}` || row.key === `${noun} removed`)) {
        return [];
      }
      const isAbsent = isRecord(entry) && entry['absent'] === true;
      const rest = restOfEntry(review, section, { name, entry }, rows);
      if (Object.keys(rest).every((field) => field === 'name' || field === 'key_prefix')) {
        return [];
      }
      return [
        {
          row: { label: name, key: isAbsent ? `${noun} already removed` : `rest of this ${noun}`, value: undefined },
          text: textOfEntry(section, rest),
        },
      ];
    });
}

function textOfNote(review: SearchedReview, { text, about, skipped }: LinkedReviewNote): string {
  const aboutText = about === undefined ? '' : `${about.section} ${about.key}`;
  if (skipped === undefined) {
    return [text, aboutText].join(' ');
  }
  const { section, key, field } = skipped;
  if (entryNounByList[section] !== undefined) {
    const entries = entriesOf(review, section).filter(({ name }) => key === undefined || name === key);
    return [
      text,
      aboutText,
      ...entries.map(({ entry }) =>
        textOfEntry(section, field === undefined ? entry : { [field]: getIn(entry, field.split('.')) }),
      ),
    ].join(' ');
  }
  const at = [section, ...(key === undefined ? [] : key.split('.')), ...(field === undefined ? [] : field.split('.'))];
  return [text, aboutText, settingSearchText(at.join('.')), textOfSettingsAt(review, at)].join(' ');
}

function textOfLeftOut(key: string): string {
  const settings = settingPaths
    .map((path) => path.join('.'))
    .filter((path) => path === key || path.startsWith(`${key}.`));
  return [key, exclusionLabel(key), ...settings.map((path) => settingSearchText(path))].join(' ');
}

/** By what the review shows of it, and never by a value typed for it. */
function textOfSecret({ name, environment }: SecretPlace, found: readonly ReviewedSecret[]): string {
  const states = new Set(found.flatMap(({ state, holdsFiller }) => [state, ...(holdsFiller ? ['filler value'] : [])]));
  return [secretGroupTitle(environment), 'secret', name, ...states].join(' ');
}

/** Undefined for a search without words, which finds nothing and hides nothing. */
export function searchReview(review: SearchedReview, search: string): FoundInReview | undefined {
  const words = searchWords(search);
  if (words.length === 0) {
    return undefined;
  }
  const listed = reviewSections(review.sections, review.skippedSettings);
  const sections = [
    ...listed,
    ...sectionsInShownOrder
      .filter((section) => !listed.some((item) => item.section === section))
      .map((section): ReviewSection => ({ section, title: sectionTitles[section], rows: [] })),
  ]
    .map((section): FoundSection => {
      const rows = section.rows.filter((row) => hasWords([textOfRow(review, section, row)], words));
      const changes = review.sections.find((item) => item.section === section.section)?.rows ?? [];
      return {
        ...section,
        rows,
        unchanged: [
          ...(review.matching.find((item) => item.section === section.section)?.rows ?? []).filter((row) =>
            hasWords([textOfRow(review, section, row)], words),
          ),
          ...entriesWithoutRows(review, section.section, changes)
            .filter(({ row, text }) => !rows.some(({ label }) => label === row.label) && hasWords([text], words))
            .map(({ row }) => row),
        ],
      };
    })
    .filter(({ rows, unchanged }) => rows.length > 0 || unchanged.length > 0);
  const leftOut = review.leftOut.filter((key) => hasWords([textOfLeftOut(key)], words));
  const secretGroups = (review.secretGroups ?? [])
    .map((group) => ({
      ...group,
      secrets: group.secrets.filter((secret) => hasWords([textOfSecret(secret, [secret])], words)),
    }))
    .filter(({ secrets }) => secrets.length > 0);
  const rows = sections.flatMap((section) => section.rows);
  const differences = rows.filter((row) => row.kind !== 'skipped');
  return {
    sections,
    leftOut,
    secretGroups,
    amounts: {
      differences: differences.length,
      needAccess: differences.filter((row) => row.lockReason !== undefined).length,
      unchanged: sections.reduce((sum, section) => sum + section.unchanged.length, 0),
      notApplied: rows.length - differences.length,
      leftOut: leftOut.length,
      notes: [...review.warnings.map((note) => textOfNote(review, note)), ...review.skippedDrafts].filter((text) =>
        hasWords([text], words),
      ).length,
      secrets: secretGroups.reduce((sum, { secrets }) => sum + secrets.length, 0),
    },
    holdsUnsearchedEntries:
      review.leftOut.some((key) => entryNounByList[key.split('/')[0] ?? ''] !== undefined) ||
      review.sections.some(({ rows: changes }) =>
        changes.some((row) => row.wanted === 'Removed' || row.wanted === 'Deleted'),
      ),
  };
}

export function foundAnything(amounts: FoundAmounts): boolean {
  return Object.values(amounts).some((amount) => amount > 0);
}

export interface FoundInBatch {
  readonly byRepository: ReadonlyMap<string, FoundInReview>;
  readonly repositoriesWithDifferences: number;
  readonly secrets: readonly BatchSecret[];
  readonly amounts: FoundAmounts;
  /** Of the changes and of what is left out across the batch, by the keys that leave each out. */
  readonly leaveOutKeys: ReadonlySet<string>;
  readonly holdsUnsearchedEntries: boolean;
}

/** Undefined for a search without words, as in a single review, and when there is no review to search. */
export function searchBatch(
  members: readonly (SearchedReview & { readonly repository: string })[],
  search: string,
  batchSecrets: readonly BatchSecret[] = [],
): FoundInBatch | undefined {
  const byRepository = new Map(
    members.flatMap((member) => {
      const found = searchReview(member, search);
      return found === undefined ? [] : [[member.repository, found] as const];
    }),
  );
  if (byRepository.size === 0) {
    return undefined;
  }
  const words = searchWords(search);
  const secrets = batchSecrets.filter((secret) =>
    hasWords(
      [
        textOfSecret(
          secret,
          secret.repositories.map((item) => item.secret),
        ),
      ],
      words,
    ),
  );
  const each = [...byRepository.values()];
  const sumOf = (name: keyof FoundAmounts): number => each.reduce((sum, { amounts }) => sum + amounts[name], 0);
  return {
    byRepository,
    secrets,
    repositoriesWithDifferences: each.filter(({ amounts }) => amounts.differences > 0).length,
    amounts: {
      differences: sumOf('differences'),
      needAccess: sumOf('needAccess'),
      unchanged: sumOf('unchanged'),
      notApplied: sumOf('notApplied'),
      leftOut: sumOf('leftOut'),
      notes: sumOf('notes'),
      secrets: secrets.length,
    },
    holdsUnsearchedEntries: each.some((found) => found.holdsUnsearchedEntries),
    leaveOutKeys: new Set(
      each.flatMap(({ sections, leftOut }) => [
        ...leftOut,
        ...sections.flatMap(({ rows }) => rows.flatMap((row) => (row.kind === 'skipped' ? [] : (row.leaveOut ?? [])))),
      ]),
    ),
  };
}

/** Whether anything the search names is being changed, and what else the review says of it. */
export function searchAnswer(search: string, amounts: FoundAmounts, where = ''): string {
  const { differences, needAccess, unchanged, notApplied, leftOut, notes, secrets } = amounts;
  const others = [
    unchanged > 0 ? `${unchanged} with no change` : '',
    notApplied > 0 ? `${notApplied} not applied` : '',
    leftOut > 0 ? `${leftOut} left out` : '',
    notes > 0 ? `${notes} in the notes` : '',
    secrets > 0 ? counted(secrets, 'secret') : '',
  ].filter((text) => text !== '');
  if (!foundAnything(amounts)) {
    return `Nothing in this review matches “${search.trim()}”.`;
  }
  const answer =
    differences === 0
      ? `Nothing matching “${search.trim()}” is being changed.`
      : `${differences} ${differences === 1 ? 'difference matches' : 'differences match'} “${search.trim()}”${where}${
          needAccess === 0 ? '' : `, ${needAccess} of them waiting for access`
        }.`;
  return others.length === 0
    ? answer
    : `${answer} ${differences === 0 ? 'What matches' : 'Also matching'}: ${others.join(', ')}.`;
}
