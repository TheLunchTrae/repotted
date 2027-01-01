import { getIn, isRecord, listSectionEntries, type OneTimeEdits } from '@repotted/core';

import { narrowed } from '../apply/narrowed.js';
import type { EntryList } from './entry-edits.js';
import { type Entry, items } from './entry-forms.js';
import { settingSections } from './setting-fields.js';
import { entriesAt } from './variables.js';

const settingPaths = settingSections.flatMap((section) =>
  section.groups.flatMap((group) => group.fields.map((field) => field.path)),
);

type EditedList = Exclude<EntryList, 'secrets'>;

const editedLists: readonly EditedList[] = ['actions_policies', 'rulesets', 'environments', 'variables', 'labels'];

function named(list: EntryList, entries: readonly Entry[], name: unknown): Entry | undefined {
  const { key } = listSectionEntries[list];
  return entries.find((entry) => key(String(entry['name'])) === key(String(name)));
}

/** GitHub holds each pattern on its own, so each one added or deleted is a change. */
function countBranchPolicies(entry: Entry, existing: Entry | undefined): number {
  if (entry['branch_policies'] === undefined) {
    return 0;
  }
  const policiesOf = (holder: unknown): readonly string[] =>
    entriesAt(holder, 'branch_policies').map(
      ({ name, type }) => `${type === 'tag' ? 'tag' : 'branch'} ${String(name)}`,
    );
  const [wanted, there] = [policiesOf(entry), policiesOf(existing)];
  return [...wanted.filter((policy) => !there.includes(policy)), ...there.filter((policy) => !wanted.includes(policy))]
    .length;
}

function countEntry(
  list: EditedList,
  entry: Entry,
  existing: unknown,
  { renames = [] }: OneTimeEdits['oneTime'],
  environment?: string,
): number {
  if (entry['absent'] === true) {
    return 1;
  }
  const { key } = listSectionEntries[list];
  const name = String(entry['name']);
  const [labelRenamedFrom] = items(entry['renamed_from']);
  const before =
    labelRenamedFrom ??
    renames.find(
      (rename) => rename.section === list && rename.environment === environment && key(rename.to) === key(name),
    )?.from;
  const was = named(list, entriesAt(existing, list), before ?? name);
  const parts =
    list === 'environments'
      ? countBranchPolicies(entry, was) +
        entriesAt(entry, 'secrets').length +
        entriesAt(entry, 'variables').reduce(
          (sum, variable) =>
            sum + countEntry('variables', variable, was, { renames }, was === undefined ? name : String(was['name'])),
          0,
        )
      : 0;
  if (was === undefined) {
    return 1 + parts;
  }
  const { name: _name, renamed_from: _renamedFrom, variables: _variables, secrets: _secrets, ...fields } = entry;
  const { branch_policies: _policies, ...own } = fields;
  const isRenamed = list === 'labels' ? name !== was['name'] : before !== undefined;
  return (
    parts +
    (isRenamed ? 1 : 0) +
    Object.entries(own).reduce((sum, [field, value]) => sum + narrowed(field, was[field], value).length, 0)
  );
}

function countSettings(section: string, settings: unknown, existing: unknown): number {
  if (section === 'pages' && getIn(settings, ['pages', 'absent']) === true) {
    return 1;
  }
  if (section === 'pages' && getIn(existing, ['pages', 'absent']) === true) {
    // GitHub makes a site from how it is built alone, and takes the rest once it is there.
    return (
      1 + ['cname', 'https_enforced', 'public'].filter((key) => getIn(settings, ['pages', key]) !== undefined).length
    );
  }
  return settingPaths.filter((path) => path[0] === section && getIn(settings, path) !== undefined).length;
}

/**
 * How many changes one apply's edits come to, as its review counts them: each
 * setting, each field of an entry, each entry added or deleted, and each
 * secret that is deleted or gets a value.
 */
export function countOneTimeChanges(existing: unknown, { settings, oneTime }: OneTimeEdits): number {
  const ofEntries = editedLists
    .flatMap((list) => entriesAt(settings, list).map((entry) => countEntry(list, entry, existing, oneTime)))
    .reduce((sum, count) => sum + count, 0);
  const ofSettings = Object.keys(settings)
    .filter((section) => isRecord(settings[section]))
    .reduce((sum, section) => sum + countSettings(section, settings, existing), 0);
  return ofEntries + ofSettings + entriesAt(settings, 'secrets').length + (oneTime.deleted_secrets ?? []).length;
}
