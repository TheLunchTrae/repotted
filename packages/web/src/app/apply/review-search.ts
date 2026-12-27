import { getIn, isRecord, sectionsInShownOrder } from '@repotted/core';

import { pullRequestFlags, ruleKinds } from '../profile-editor/ruleset-rules.js';
import { settingSections } from '../profile-editor/setting-fields.js';
import { hasWords, searchWords, settingSearchText } from '../profile-editor/setting-search.js';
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

type Row = CompareRow | SkippedSettingRow | MatchRow;
type SearchedReview = PlanReview & { readonly leftOut: readonly string[] };

const settingPaths = settingSections.flatMap((section) =>
  section.groups.flatMap((group) => group.fields.map((field) => field.path)),
);

/** What a row says in place of a value, for something that has none. */
const wordsForNoValue = new Set(['On GitHub', 'Not on GitHub', 'Not set']);

const ruleNames = [...ruleKinds.map(([type, name]) => [type, name] as const), ...pullRequestFlags].map(
  ([key, name]) => ({ key: new RegExp(`\\b${key}\\b`, 'u'), name }),
);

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
}

export interface FoundInReview {
  readonly sections: readonly FoundSection[];
  /** By the keys that put each back. */
  readonly leftOut: readonly string[];
  readonly amounts: FoundAmounts;
  /** Whether the review removes or leaves out an entry, of which it knows only the name. */
  readonly holdsUnsearchedEntries: boolean;
}

/** GitHub's names of a ruleset's rules, with the names the editor gives them. */
function withRuleNames(text: string): string {
  return [text, ...ruleNames.filter(({ key }) => key.test(text)).map(({ name }) => name)].join(' ');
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
  const text = JSON.stringify(entry);
  return section === 'rulesets' ? withRuleNames(text) : text;
}

function textOfRow(review: SearchedReview, { section, title }: ReviewSection, row: Row): string {
  const values = 'now' in row ? [row.now, row.wanted] : [row.value ?? ''];
  const shown = [title, row.label, row.key, ...values.filter((value) => !wordsForNoValue.has(value))].join(' ');
  if (entryNounByList[section] !== undefined) {
    const isWhole = 'now' in row ? row.wanted === 'Created' : !('kind' in row);
    const whole = isWhole ? entriesOf(review, section).find(({ name }) => name === row.label) : undefined;
    return [
      section === 'rulesets' ? withRuleNames(shown) : shown,
      whole === undefined ? '' : textOfEntry(section, whole.entry),
    ].join(' ');
  }
  const addsPatterns =
    row.key === allowedPatternsPath && getIn(review.desired, addedPatternsPath.split('.')) !== undefined;
  return [shown, settingSearchText(row.key), addsPatterns ? settingSearchText(addedPatternsPath) : ''].join(' ');
}

/** Entries that no row stands for whole: what an update leaves as it is, and one that is to be gone and is. */
function entriesWithoutRows(
  review: SearchedReview,
  section: string,
  rows: readonly CompareRow[],
): readonly { readonly row: MatchRow; readonly text: string }[] {
  const noun = entryNounByList[section] ?? 'entry';
  if (review.warnings.some((note) => note.skippedSection === section)) {
    return [];
  }
  return entriesOf(review, section).flatMap(({ name, entry }) => {
    const changing = rows.filter((row) => row.label === name);
    const isAbsent = isRecord(entry) && entry['absent'] === true;
    const key =
      isAbsent && changing.length === 0
        ? `${noun} already removed`
        : !isAbsent && changing.length > 0 && !changing.some((row) => row.wanted === 'Created')
          ? `rest of this ${noun}`
          : undefined;
    return key === undefined
      ? []
      : [{ row: { label: name, key, value: undefined }, text: textOfEntry(section, entry) }];
  });
}

function textOfNote(review: SearchedReview, { text, about, skippedSection }: LinkedReviewNote): string {
  const settings =
    skippedSection === undefined
      ? []
      : settingPaths.filter((path) => path[0] === skippedSection && getIn(review.desired, path) !== undefined);
  return [
    text,
    ...(about === undefined ? [] : [about.section, about.key, settingSearchText(`${about.section}.${about.key}`)]),
    ...settings.map((path) => settingSearchText(path.join('.'))),
    ...(skippedSection === undefined
      ? []
      : entriesOf(review, skippedSection).map(({ entry }) => textOfEntry(skippedSection, entry))),
  ].join(' ');
}

function textOfLeftOut(key: string): string {
  const settings = settingPaths
    .map((path) => path.join('.'))
    .filter((path) => path === key || path.startsWith(`${key}.`));
  return [key, exclusionLabel(key), ...settings.map((path) => settingSearchText(path))].join(' ');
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
  const rows = sections.flatMap((section) => section.rows);
  const differences = rows.filter((row) => row.kind !== 'skipped');
  return {
    sections,
    leftOut,
    amounts: {
      differences: differences.length,
      needAccess: differences.filter((row) => row.lockReason !== undefined).length,
      unchanged: sections.reduce((sum, section) => sum + section.unchanged.length, 0),
      notApplied: rows.length - differences.length,
      leftOut: leftOut.length,
      notes: [...review.warnings.map((note) => textOfNote(review, note)), ...review.skippedDrafts].filter((text) =>
        hasWords([text], words),
      ).length,
    },
    holdsUnsearchedEntries:
      review.leftOut.some((key) => entryNounByList[key.split('/')[0] ?? ''] !== undefined) ||
      review.sections.some(({ rows: changes }) => changes.some((row) => row.wanted === 'Removed')),
  };
}

export function foundAnything(amounts: FoundAmounts): boolean {
  return Object.values(amounts).some((amount) => amount > 0);
}

export interface FoundInBatch {
  readonly byRepository: ReadonlyMap<string, FoundInReview>;
  readonly repositoriesWithDifferences: number;
  readonly amounts: FoundAmounts;
  /** Of the changes and of what is left out across the batch, by the keys that leave each out. */
  readonly leaveOutKeys: ReadonlySet<string>;
  readonly holdsUnsearchedEntries: boolean;
}

/** Undefined for a search without words, as in a single review, and when there is no review to search. */
export function searchBatch(
  members: readonly (SearchedReview & { readonly repository: string })[],
  search: string,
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
  const each = [...byRepository.values()];
  const sumOf = (name: keyof FoundAmounts): number => each.reduce((sum, { amounts }) => sum + amounts[name], 0);
  return {
    byRepository,
    repositoriesWithDifferences: each.filter(({ amounts }) => amounts.differences > 0).length,
    amounts: {
      differences: sumOf('differences'),
      needAccess: sumOf('needAccess'),
      unchanged: sumOf('unchanged'),
      notApplied: sumOf('notApplied'),
      leftOut: sumOf('leftOut'),
      notes: sumOf('notes'),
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
  const { differences, needAccess, unchanged, notApplied, leftOut, notes } = amounts;
  const others = [
    unchanged > 0 ? `${unchanged} with no change` : '',
    notApplied > 0 ? `${notApplied} not applied` : '',
    leftOut > 0 ? `${leftOut} left out` : '',
    notes > 0 ? `${notes} in the notes` : '',
  ].filter((text) => text !== '');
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
