import { computed, signal } from '@preact/signals';
import {
  entryValueProblems,
  environmentsAsWritten,
  isDeepEqual,
  oneTimeEdits,
  ProfileError,
  withRewrittenVariableReferences,
} from '@repotted/core';

import { basename } from '../../engine/path.js';
import { ordinal } from '../counted.js';
import { withMembers } from '../with-members.js';
import { bypassListProblem } from './bypass-actors.js';
import { entryOverNewer } from './change-over-newer.js';
import {
  branchPolicyProblem,
  type Entry,
  hexColor,
  isEntry,
  items,
  labelProblem,
  namedRefTargetsProblem,
  refPatternsProblem,
  type RefSide,
  statusChecksProblem,
} from './entry-forms.js';
import { ownUnsets, type ResolvedProfile } from './own-drafts.js';
import { isSameSecretName, placeOfSecretLikeValue } from './secret-names.js';
import { problemOfValueLikeSecret, type SecretCheck, variablesOf } from './variables.js';

export const entryLists = ['actions_policies', 'rulesets', 'environments', 'variables', 'secrets', 'labels'] as const;
export type EntryList = (typeof entryLists)[number];

/** One value for each list, made in the order the editor shows the lists. */
export function perEntryList<Value>(valueOf: (list: EntryList) => Value): Readonly<Record<EntryList, Value>> {
  return {
    actions_policies: valueOf('actions_policies'),
    rulesets: valueOf('rulesets'),
    environments: valueOf('environments'),
    variables: valueOf('variables'),
    secrets: valueOf('secrets'),
    labels: valueOf('labels'),
  };
}

/** How the editor names a list's entries: one in a sentence, with its article, several, and one where a heading starts. */
export const entryNouns: Readonly<
  Record<EntryList, { readonly article: string; readonly one: string; readonly many: string; readonly title: string }>
> = {
  actions_policies: { article: 'an', one: 'Actions policy', many: 'Actions policies', title: 'Actions policy' },
  rulesets: { article: 'a', one: 'ruleset', many: 'rulesets', title: 'Ruleset' },
  environments: { article: 'an', one: 'environment', many: 'environments', title: 'Environment' },
  variables: { article: 'a', one: 'variable', many: 'variables', title: 'Variable' },
  secrets: { article: 'a', one: 'secret name', many: 'secret names', title: 'Secret name' },
  labels: { article: 'a', one: 'label', many: 'labels', title: 'Label' },
};

/** Every kind of entry in a sentence, as `Actions policies, rulesets, environments, variables, secret names, and labels`. */
export function everyKindOfEntry(number: 'one' | 'many', type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  return new Intl.ListFormat('en', { type }).format(entryLists.map((list) => entryNouns[list][number]));
}

export type SaveMode = 'applies' | 'draft';

/**
 * The field of the entry's form a problem shows under. An actor's, or that of
 * an environment's variable, goes by its place in the list, and `entry` is the entry as a whole, shown above its fields.
 */
export type EntryField =
  | 'name'
  | 'workflow-paths'
  | `${RefSide}-workflow-paths`
  | 'policy-rules'
  | 'allowed-events'
  | `actor-${number}-${'id' | 'type'}`
  | 'include-targets'
  | 'exclude-targets'
  | 'include-patterns'
  | 'exclude-patterns'
  | 'bypass-list'
  | 'status-checks'
  | 'branch-patterns'
  | 'tag-patterns'
  | `variable-${number}-${'name' | 'value'}`
  | 'value'
  | 'color'
  | 'renamed-from'
  | 'secret-names'
  | 'entry';

interface EntryProblem {
  readonly message: string;
  readonly field: EntryField;
}

export interface EntryRow {
  readonly index?: number | undefined;
  readonly list: EntryList;
  /** Stable while the editor is open, whatever the entry's name becomes. */
  readonly key: string;
  /** With the unsaved changes, or undefined when this profile stops naming it. */
  readonly entry: Entry | undefined;
  /**
   * What the row starts from: this profile's draft of the entry when it has
   * one, and what applies otherwise. Undefined for one that is new, and for
   * one the draft takes out of the profile.
   */
  readonly saved: Entry | undefined;
  /** As it applies now, here or from a base profile. */
  readonly applied: Entry | undefined;
  readonly appliedIsFromHere: boolean;
  /** Undefined for one that is new. */
  readonly savedName: string | undefined;
  /** What to call it: one that is off the list goes by the name it had, also while a save is writing it as new. */
  readonly nameNowOrBefore: string;
  /** How to call a secret whose name looks like a value, which is never repeated. */
  readonly placeInsteadOfName: string | undefined;
  /** 'here', a base profile's file name, or undefined for one that is new. */
  readonly source: string | undefined;
  readonly unsaved: boolean;
  /**
   * What this profile's draft does with the entry, while no unsaved change
   * is over it: adds it, changes it, or takes it out of the profile.
   */
  readonly inDraft: 'new' | 'changed' | 'taken-out' | undefined;
  /**
   * Whether the saved entry changed, or went, since this change was made on
   * it, as a sync can do. The change would write the whole entry over that,
   * so it waits until the user keeps theirs or resets it.
   */
  readonly outOfDate: boolean;
  readonly applyProblem: string | undefined;
  /** Undefined while there is no `applyProblem`. */
  readonly applyProblemField: EntryField | undefined;
  /** A draft may be unfinished, so this is only what is wrong with its name, or a value that looks like a secret. */
  readonly draftProblem: string | undefined;
}

type Row = Omit<EntryRow, 'applyProblem' | 'applyProblemField' | 'draftProblem'>;
type UnnamedRow = Omit<Row, 'nameNowOrBefore' | 'placeInsteadOfName'>;

/** A base profile's entry can only be overridden here, so taking it out is for one this profile names, or a new one. */
export function canBeTakenOut(row: EntryRow): boolean {
  return row.entry !== undefined && (row.source === 'here' || row.source === undefined);
}

/** What Put it back can bring back: one taken out by an unsaved change, or by the draft while it still applies. */
export function canBePutBack(row: EntryRow): boolean {
  return row.entry === undefined && (row.unsaved || row.applied !== undefined);
}

/** What this profile gives in place of a linked definition of that name. Its draft doesn't, until it is finished. */
export function entryOverLinkedOne(row: EntryRow): Entry | undefined {
  if (row.inDraft !== undefined) {
    return row.appliedIsFromHere ? row.applied : undefined;
  }
  return row.source === 'here' || row.source === undefined ? row.entry : undefined;
}

export type EntryChanges = ReadonlyMap<string, EntryChange>;

export interface EntryWrite {
  readonly index?: number | undefined;
  readonly list: EntryList;
  readonly name: string;
  /** Whether the file's draft of that name is meant, and not its entry that applies. */
  readonly draft?: true;
  readonly entry: Entry | undefined;
}

interface EntryChange {
  readonly list: EntryList;
  /** Undefined for one that is new. */
  readonly name: string | undefined;
  readonly entry: Entry | undefined;
  readonly savedEntryChangeWasMadeOn: Entry | undefined;
  /** The entry as it was managed, while the change removes it from repositories, so managing it again brings it back. */
  readonly kept?: Entry | undefined;
}

/** The changes with each shared variable named where it is now, as the saved entries name it. */
export function entryChangesAfterMove(changes: EntryChanges, moved: (reference: string) => string): EntryChanges {
  const follow = (entry: Entry | undefined): Entry | undefined =>
    entry === undefined ? undefined : withRewrittenVariableReferences(entry, moved);
  return new Map(
    [...changes].map(([key, change]) => [
      key,
      {
        ...change,
        entry: follow(change.entry),
        savedEntryChangeWasMadeOn: follow(change.savedEntryChangeWasMadeOn),
        kept: follow(change.kept),
      },
    ]),
  );
}

interface Slot {
  readonly index?: number | undefined;
  readonly draftIndex?: number | undefined;
  readonly key: string;
  readonly applied: Entry | undefined;
  readonly openFileNamesAppliedEntry: boolean;
  readonly baseProfileNamingAppliedEntry: string | undefined;
  /** Without its `draft` key. */
  readonly openFileDraft: Entry | undefined;
  readonly openFileDraftTakesOut: boolean;
}

function nameOf(entry: Entry | undefined): string {
  return typeof entry?.['name'] === 'string' ? entry['name'].trim() : '';
}

function withTrimmedNameFirst(entry: Entry): Entry {
  const { name: _name, ...rest } = entry;
  return { name: nameOf(entry), ...rest };
}

/** What GitHub knows an entry by: a ruleset by its name as written, any other entry by its name in any case. */
function identity(list: EntryList, name: string): string {
  return list === 'rulesets' || list === 'actions_policies' ? name : name.toLowerCase();
}

/** With the place of the secret it is about when that is in an environment, since its name could be a value and isn't repeated. */
export function messageOfInvalidValue(path: readonly PropertyKey[], message: string): string {
  const [list, , part, index] = path;
  return list === 'environments' && part === 'secrets' && typeof index === 'number'
    ? `The ${ordinal(index + 1)} secret can't be used. ${message}`
    : message;
}

const colorProblem = 'The color is six hex digits, such as a2eeef, with or without #.';

type InvalidValue = ReturnType<typeof entryValueProblems>[number];

function invalidPolicyValue({ path, message }: InvalidValue): EntryProblem {
  const [key, , side, listed, index, part] = path;
  if (key === 'conditions') {
    return { field: side === 'include' || side === 'exclude' ? `${side}-workflow-paths` : 'workflow-paths', message };
  }
  if (key !== 'rules') {
    return { field: key === 'name' ? key : 'entry', message };
  }
  if (listed === 'allowed_events') {
    return { field: 'allowed-events', message };
  }
  if (listed === 'allowed_actors' && typeof index === 'number' && (part === 'id' || part === 'type')) {
    return {
      field: `actor-${index}-${part}`,
      message: part === 'id' ? "Enter the actor's numeric GitHub ID." : "Choose the actor's type.",
    };
  }
  return { field: 'policy-rules', message };
}

/** A value the engine refuses, by the names the form has where the engine's are the file's. */
function invalidValue(list: EntryList, entry: Entry, invalid: InvalidValue): EntryProblem {
  if (list === 'actions_policies') {
    return invalidPolicyValue(invalid);
  }
  const [key, index, part] = invalid.path;
  if (
    list === 'environments' &&
    key === 'variables' &&
    typeof index === 'number' &&
    (part === 'name' || part === 'value')
  ) {
    return { field: `variable-${index}-${part}`, message: invalid.message };
  }
  if (key === 'prevent_self_review' && entry[key] === true) {
    return {
      field: 'entry',
      message:
        'Prevent self-review needs at least one required reviewer. Turn it off, or leave Required reviewers to GitHub.',
    };
  }
  return {
    field: key === 'name' || key === 'color' || key === 'value' ? key : 'entry',
    message: messageOfInvalidValue([list, 0, ...invalid.path], invalid.message),
  };
}

const valueMissing = 'Give it a value.';

function hasNoValue(variable: Entry): boolean {
  return variable['absent'] !== true && variable['value'] === undefined;
}

function unfinishedVariableProblem(environment: Entry): EntryProblem | undefined {
  for (const [index, variable] of variablesOf(environment).entries()) {
    if (nameOf(variable) === '') {
      return { field: `variable-${index}-name`, message: 'Give it a name.' };
    }
    if (hasNoValue(variable)) {
      return { field: `variable-${index}-value`, message: valueMissing };
    }
  }
  return undefined;
}

/** What GitHub would refuse in one of the entry's own fields, past its name. `otherNames` are the list's other names, as GitHub knows them. */
function fieldProblem(list: EntryList, entry: Entry, otherNames: readonly string[]): EntryProblem | undefined {
  const problemIn = (field: EntryField, message: string | undefined): EntryProblem | undefined =>
    message === undefined ? undefined : { field, message };
  if (list === 'actions_policies') {
    return undefined;
  }
  if (list === 'rulesets') {
    return (
      problemIn('include-targets', namedRefTargetsProblem(entry, 'include')) ??
      problemIn('include-patterns', refPatternsProblem(entry, 'include')) ??
      problemIn('exclude-targets', namedRefTargetsProblem(entry, 'exclude')) ??
      problemIn('exclude-patterns', refPatternsProblem(entry, 'exclude')) ??
      problemIn('status-checks', statusChecksProblem(entry)) ??
      problemIn('bypass-list', bypassListProblem(entry))
    );
  }
  if (list === 'environments') {
    return (
      problemIn('branch-patterns', branchPolicyProblem(entry, 'branch')) ??
      problemIn('tag-patterns', branchPolicyProblem(entry, 'tag')) ??
      unfinishedVariableProblem(entry)
    );
  }
  if (list === 'variables') {
    return problemIn('value', hasNoValue(entry) ? valueMissing : undefined);
  }
  return (
    problemIn('color', entry['color'] !== undefined && hexColor(entry) === undefined ? colorProblem : undefined) ??
    problemIn('renamed-from', labelProblem(entry, otherNames))
  );
}

function entryRowStartsFrom(slot: Slot): Entry | undefined {
  return slot.openFileDraftTakesOut ? undefined : (slot.openFileDraft ?? slot.applied);
}

function same(left: Entry | undefined, right: Entry | undefined): boolean {
  return isDeepEqual(
    left === undefined ? undefined : withTrimmedNameFirst(left),
    right === undefined ? undefined : withTrimmedNameFirst(right),
  );
}

/**
 * What a save writes for one entry that ends as `final`, and the key of
 * `drafts.unset` a draft lists for it. Saving so it applies takes the draft
 * out, since what it held applies or is reset. Saving as a draft leaves what
 * applies as it is.
 */
function writesFor(
  list: EntryList,
  slot: Slot | undefined,
  final: Entry | undefined,
  mode: SaveMode,
): { readonly writes: readonly EntryWrite[]; readonly unset: string | undefined } {
  const applied = slot?.applied;
  const own = slot?.openFileNamesAppliedEntry === true ? nameOf(applied) : undefined;
  const draft = slot?.openFileDraft === undefined ? undefined : nameOf(slot.openFileDraft);
  const dropDraft: EntryWrite[] = draft === undefined ? [] : [{ list, name: draft, draft: true, entry: undefined }];
  const applies = final !== undefined && applied !== undefined && same(final, applied);
  if (mode === 'applies') {
    if (final === undefined) {
      return {
        writes: [...(own === undefined ? [] : [{ list, name: own, entry: undefined }]), ...dropDraft],
        unset: undefined,
      };
    }
    const entry = withTrimmedNameFirst(final);
    if (applies) {
      return { writes: dropDraft, unset: undefined };
    }
    if (own !== undefined) {
      return { writes: [{ list, name: own, entry }, ...dropDraft], unset: undefined };
    }
    // A draft with no entry of this file under it is finished where it is.
    return {
      writes: [draft === undefined ? { list, name: nameOf(final), entry } : { list, name: draft, draft: true, entry }],
      unset: undefined,
    };
  }
  if (final === undefined || applies) {
    return { writes: dropDraft, unset: final === undefined && own !== undefined ? `${list}/${own}` : undefined };
  }
  const entry = { ...withTrimmedNameFirst(final), draft: true };
  const name = nameOf(final);
  return {
    writes: same(final, slot?.openFileDraft) ? [] : [{ list, name: draft ?? name, draft: true, entry }],
    // A draft under another name leaves the entry that applies behind, so finishing it takes that one out.
    unset: own !== undefined && identity(list, own) !== identity(list, name) ? `${list}/${own}` : undefined,
  };
}

interface ValueInRow {
  readonly value: unknown;
  readonly field: EntryField;
}

function variableValuesIn(list: EntryList, entry: Entry | undefined): readonly ValueInRow[] {
  if (list === 'variables') {
    return [{ value: entry?.['value'], field: 'value' }];
  }
  return list === 'environments'
    ? variablesOf(entry).map(({ value }, index) => ({ value, field: `variable-${index}-value` }))
    : [];
}

/**
 * The changes to a profile's Actions policies, rulesets, environments,
 * variables, secret names, and labels that aren't saved, over the profile as saved: what applies and this
 * profile's own draft, which each row starts from. A change holds its entry
 * whole, since the engine writes an entry whole, with the saved entry it was
 * made on, so a change is never written over an entry that has since changed
 * elsewhere.
 */
export class EntryEdits {
  readonly #saved = signal<ResolvedProfile | undefined>(undefined);
  readonly #changes = signal<ReadonlyMap<string, EntryChange>>(new Map());
  #changesSaveIsWriting: ReadonlyMap<string, EntryChange> = new Map();
  #lastNewEntryNumber = 0;
  /** The key each entry goes by since a save added or renamed it, by every key it had before. */
  readonly #keysSinceSaves = new Map<string, string>();
  /** By value, so it holds wherever the value is typed, for as long as the editor lasts. */
  readonly #valuesSaidNotToBeSecrets = signal<ReadonlySet<string>>(new Set());
  readonly #variablesCannotBeWrittenIn = signal({ variables: false, environments: false });
  readonly #fileIsBeingAdded: boolean;
  readonly #changesOneApply: boolean;
  readonly #startsFromGitHub: boolean;

  /** What a file that is being added has counts as new, though it is in the file already. */
  constructor({
    fileIsBeingAdded = false,
    changesOneApply = false,
    startsFromGitHub = false,
  }: {
    readonly fileIsBeingAdded?: boolean;
    readonly changesOneApply?: boolean;
    readonly startsFromGitHub?: boolean;
  } = {}) {
    this.#fileIsBeingAdded = fileIsBeingAdded;
    this.#changesOneApply = changesOneApply;
    this.#startsFromGitHub = startsFromGitHub;
  }

  readonly #slots = computed(() => perEntryList((list): readonly Slot[] => this.#slotsOf(list)));

  readonly rows = computed(() => perEntryList((list): readonly EntryRow[] => this.#rows(list)));

  readonly count = computed(() => this.#changes.value.size);

  readonly draftCount = computed(() =>
    entryLists.reduce(
      (count, list) =>
        count +
        this.#slots.value[list].filter((slot) => slot.openFileDraft !== undefined || slot.openFileDraftTakesOut).length,
      0,
    ),
  );

  readonly someEntryCannotBeSavedToApply = computed(() => this.#some((row) => row.applyProblem !== undefined));

  readonly someChangedEntryCannotBeDraft = computed(() => this.#some((row) => row.draftProblem !== undefined));

  readonly someValueMayBeSecret = computed(() =>
    this.#some((row) => this.#firstValueThatMayBeSecret(row) !== undefined),
  );

  variablesCannotBeWrittenIn(lists: { readonly variables: boolean; readonly environments: boolean }): void {
    this.#variablesCannotBeWrittenIn.value = lists;
  }

  /**
   * Undefined for a value that looks like no secret, or that is saved in the
   * entry already. So it is in a one-time apply from a file for one that the
   * installation can't write: its field is off and the apply skips it. Any
   * other one-off edits can also be saved to a profile, so theirs still count.
   */
  secretCheckOf(row: Pick<EntryRow, 'list' | 'saved' | 'applied' | 'source'>, value: unknown): SecretCheck | undefined {
    const problem = problemOfValueLikeSecret(value);
    if (typeof value !== 'string' || problem === undefined) {
      return undefined;
    }
    if (
      this.#fileIsBeingAdded &&
      (row.list === 'variables' || row.list === 'environments') &&
      this.#variablesCannotBeWrittenIn.value[row.list]
    ) {
      return undefined;
    }
    const savedValues =
      this.#fileIsBeingAdded && row.source === 'here'
        ? []
        : [row.saved, row.applied].flatMap((entry) => variableValuesIn(row.list, entry).map((item) => item.value));
    return savedValues.includes(value) ? undefined : { problem, saidNotToBeSecret: this.isSaidNotToBeSecret(value) };
  }

  isSaidNotToBeSecret(value: string): boolean {
    return this.#valuesSaidNotToBeSecrets.value.has(value);
  }

  sayWhetherSecret(value: string, isSecret: boolean): void {
    this.#valuesSaidNotToBeSecrets.value = withMembers(this.#valuesSaidNotToBeSecrets.value, [value], !isSecret);
  }

  #firstValueThatMayBeSecret(row: Row): EntryProblem | undefined {
    for (const { value, field } of variableValuesIn(row.list, row.entry)) {
      const check = this.secretCheckOf(row, value);
      if (check?.saidNotToBeSecret === false) {
        return { field, message: check.problem };
      }
    }
    return undefined;
  }

  setSaved(saved: ResolvedProfile | undefined): void {
    this.#saved.value = saved;
    if (saved === undefined) {
      return;
    }
    // An entry that has a key now is the one it stands for, whichever had it before.
    for (const { key } of Object.values(this.#slots.value).flat()) {
      this.#keysSinceSaves.delete(key);
    }
    const changes = new Map(this.#changes.value);
    for (const [key, change] of changes) {
      const takesOutWhatIsGone =
        change.entry === undefined &&
        change.name !== undefined &&
        this.#slot(change.list, key) === undefined &&
        !(this.#startsFromGitHub && this.#slotNamed(change.list, change.name) !== undefined);
      // A secret is a name and nothing else, so one that is listed by now is the one that was added.
      const addsSecretNameThatIsListed =
        change.list === 'secrets' &&
        change.name === undefined &&
        this.#slotNamed('secrets', nameOf(change.entry))?.applied !== undefined;
      if (takesOutWhatIsGone || addsSecretNameThatIsListed) {
        changes.delete(key);
      }
    }
    if (this.#startsFromGitHub) {
      this.#makeChangesOnWhatGitHubHasNow(changes);
    }
    if (!isDeepEqual([...changes], [...this.#changes.value])) {
      this.#changes.value = changes;
    }
  }

  /**
   * Each change to an entry that GitHub has otherwise by now, made on that one
   * instead, and none where GitHub has all of it, as after an apply that
   * stopped later. One that changed the same part stays as it is, for
   * `keepMine` or a reset.
   */
  #makeChangesOnWhatGitHubHasNow(changes: Map<string, EntryChange>): void {
    for (const [key, change] of changes) {
      const { list, name, entry, savedEntryChangeWasMadeOn } = change;
      const slot =
        this.#slot(list, key) ??
        // GitHub may have it in another case by now, or under its new name.
        (name === undefined ? undefined : this.#slotNamed(list, name)) ??
        (entry === undefined ? undefined : this.#slotNamed(list, nameOf(entry)));
      if (slot?.applied === undefined || (slot.key !== key && changes.has(slot.key))) {
        continue;
      }
      if (slot.key !== key) {
        changes.delete(key);
        changes.set(slot.key, { ...change, name: nameOf(slot.applied) });
        this.#followTo(key, slot.key);
      }
      if (entry === undefined) {
        continue;
      }
      const overNewer = entryOverNewer(savedEntryChangeWasMadeOn, entry, slot.applied);
      if (overNewer.conflicts) {
        continue;
      }
      if (same(overNewer.entry, slot.applied)) {
        changes.delete(slot.key);
      } else {
        changes.set(slot.key, {
          ...change,
          name: nameOf(slot.applied),
          entry: overNewer.entry,
          savedEntryChangeWasMadeOn: slot.applied,
        });
      }
    }
  }

  /** For a preview: only the entries with no problem, each one's draft finished with it. */
  writes(): EntryWrite[] {
    const fine = new Set(
      entryLists.flatMap((list) =>
        this.rows.value[list].filter((row) => row.applyProblem === undefined).map((row) => row.key),
      ),
    );
    return this.#plan(this.#changes.value, 'applies', (key) => fine.has(key)).writes;
  }

  add(list: EntryList, entry: Entry): string {
    this.#lastNewEntryNumber += 1;
    const key = `${list}:new:${this.#lastNewEntryNumber}`;
    this.#set(key, { list, name: undefined, entry, savedEntryChangeWasMadeOn: undefined });
    return key;
  }

  /** A name that was taken off the list comes back as it was, also one that is new and that a save is writing. */
  addSecretNames(names: readonly string[]): void {
    for (const name of names) {
      const takenOut = this.rows.value.secrets.find(
        (row) => canBePutBack(row) && isSameSecretName(row.nameNowOrBefore, name),
      );
      if (takenOut === undefined) {
        this.add('secrets', { name });
      } else {
        this.putBack(takenOut);
      }
    }
  }

  /** An entry changed back to what is saved is no change, and neither is a color that is written another way. */
  change(row: EntryRow, entry: Entry): void {
    const isSameColor =
      this.#startsFromGitHub &&
      row.list === 'labels' &&
      row.saved !== undefined &&
      hexColor(entry) !== undefined &&
      hexColor(entry) === hexColor(row.saved);
    this.#put(row, { entry: isSameColor ? { ...entry, color: row.saved['color'] } : entry });
  }

  /** Removing keeps only the entry's name, and managing it again brings back what it had. */
  setAbsent(row: EntryRow, absent: boolean): void {
    const entry = row.entry;
    if (entry === undefined || (entry['absent'] === true) === absent) {
      return;
    }
    const name = entry['name'];
    if (absent) {
      this.#put(row, { entry: { name, absent: true }, kept: entry });
      return;
    }
    // An entry saved as removing has nothing to bring back but what applies, when its draft is what removes it.
    const managed = [row.saved, row.applied].find((found) => found !== undefined && found['absent'] !== true);
    const kept = this.#changes.value.get(row.key)?.kept ?? managed;
    this.#put(row, { entry: kept === undefined ? { name } : { ...kept, name } });
  }

  takeOut(row: EntryRow): void {
    const newOrGoneElsewhere = row.savedName === undefined || this.#slot(row.list, row.key) === undefined;
    if (newOrGoneElsewhere && !this.#changesSaveIsWriting.has(row.key)) {
      this.#set(row.key, undefined);
    } else {
      this.#put(row, { entry: undefined });
    }
  }

  /**
   * Puts back an entry that is out of the profile: one an unsaved change
   * took out goes back as it is saved, and one the draft takes out goes back
   * as it applies, which is a change to the draft. A new one that a save is
   * writing goes back as the save writes it.
   */
  putBack(row: EntryRow): void {
    const writing = this.#changesSaveIsWriting.get(row.key);
    if (row.savedName === undefined && writing !== undefined) {
      this.#set(row.key, writing);
    } else if (row.unsaved) {
      this.reset(row);
    } else if (row.applied !== undefined) {
      this.#put(row, { entry: row.applied });
    }
  }

  /**
   * While a save is writing a change to the entry, putting it back is itself
   * a change, to what it was: the entry as it was saved, or for one that was
   * new, none.
   */
  reset(row: EntryRow): void {
    if (this.#changesSaveIsWriting.has(row.key)) {
      this.#set(row.key, {
        list: row.list,
        name: row.savedName,
        entry: row.saved,
        savedEntryChangeWasMadeOn: row.saved,
      });
    } else {
      this.#set(row.key, undefined);
    }
  }

  /**
   * Keeps a change whose entry changed elsewhere: it is written over what
   * the entry is now, or for an entry that is gone, written as a new one. Over
   * what GitHub has, only what the change is about is.
   */
  keepMine(row: EntryRow): void {
    const change = this.#changes.value.get(row.key);
    if (change === undefined) {
      return;
    }
    if (this.#slot(row.list, row.key) === undefined) {
      this.#set(row.key, undefined);
      this.#lastNewEntryNumber += 1;
      this.#set(`${row.list}:new:${this.#lastNewEntryNumber}`, {
        ...change,
        name: undefined,
        savedEntryChangeWasMadeOn: undefined,
      });
    } else {
      const entry =
        this.#startsFromGitHub && change.entry !== undefined && row.saved !== undefined
          ? entryOverNewer(change.savedEntryChangeWasMadeOn, change.entry, row.saved).entry
          : change.entry;
      this.#set(row.key, { ...change, entry, savedEntryChangeWasMadeOn: row.saved });
    }
  }

  /** Answers whether an unsaved change named a file that moved. */
  followMovedFiles(moved: (reference: string) => string): boolean {
    this.#changesSaveIsWriting = entryChangesAfterMove(this.#changesSaveIsWriting, moved);
    const before = this.#changes.value;
    this.#changes.value = entryChangesAfterMove(before, moved);
    return [...this.#changes.value].some(([key, { entry }]) => !isDeepEqual(entry, before.get(key)?.entry));
  }

  resetAll(): void {
    const rowsSaveIsWriting = entryLists
      .flatMap((list) => this.rows.value[list])
      .filter((row) => this.#changesSaveIsWriting.has(row.key));
    this.#changes.value = new Map();
    for (const row of rowsSaveIsWriting) {
      this.reset(row);
    }
  }

  /** Each entry the list can take out of the profile, as Take out of profile does: one this profile names, or one that is new. */
  takeOutAllIn(list: EntryList): void {
    for (const row of this.rows.value[list].filter(canBeTakenOut)) {
      this.takeOut(row);
    }
  }

  /** What `restore` puts back exactly, for an undo of a change to many entries at once. */
  snapshot(): EntryChanges {
    return this.#changes.value;
  }

  restore(changes: EntryChanges): void {
    this.#changes.value = changes;
  }

  /** Marks the changes a save writes, which stay as they are until `saved` says how it went. */
  begin(): void {
    this.#changesSaveIsWriting = this.#changes.value;
  }

  saving(mode: SaveMode): { readonly writes: EntryWrite[]; readonly unsets: string[] } {
    return this.#plan(this.#changesSaveIsWriting, mode, () => true);
  }

  discards(): EntryWrite[] {
    return entryLists.flatMap((list) =>
      this.#slots.value[list].flatMap((slot): EntryWrite[] =>
        slot.openFileDraft === undefined
          ? []
          : [{ list, name: nameOf(slot.openFileDraft), draft: true, entry: undefined }],
      ),
    );
  }

  /**
   * Whether a change the save is about to write was made on an entry that
   * has since changed or gone. The save checks this once it has read the
   * file in its turn, whatever became of the change while it waited.
   */
  writesOverChange(): boolean {
    return [...this.#changesSaveIsWriting].some(([key, change]) => {
      if (change.name === undefined) {
        // A new entry whose name the file has by now would be written over that entry.
        return this.#slotNamed(change.list, nameOf(change.entry)) !== undefined;
      }
      const slot = this.#slot(change.list, key);
      if (slot === undefined) {
        // Taking out an entry that is already gone writes over nothing.
        return change.entry !== undefined;
      }
      return !isDeepEqual(change.savedEntryChangeWasMadeOn, entryRowStartsFrom(slot));
    });
  }

  /**
   * Ends a save. One that wrote leaves only what changed again while it ran,
   * based on what it wrote and under the name it gave. One that failed
   * leaves every change as it is.
   */
  saved(wrote: boolean): void {
    const writing = this.#changesSaveIsWriting;
    this.#changesSaveIsWriting = new Map();
    if (!wrote) {
      this.#changes.value = new Map(
        [...this.#changes.value].filter(
          ([key, change]) => !writing.has(key) || !isDeepEqual(change.entry, change.savedEntryChangeWasMadeOn),
        ),
      );
      return;
    }
    for (const [key, { list, entry }] of writing) {
      const slot = entry === undefined ? undefined : this.#slotNamed(list, nameOf(entry));
      if (slot !== undefined && slot.key !== key) {
        this.#followTo(key, slot.key);
      }
    }
    const left = new Map<string, EntryChange>();
    for (const [key, change] of this.#changes.value) {
      const was = writing.get(key);
      if (was === undefined) {
        left.set(key, change);
      } else if (change !== was && !isDeepEqual(change.entry, was.entry)) {
        // The row the save left the entry in, which the change is now made on.
        const slot =
          was.entry === undefined ? this.#slot(change.list, key) : this.#slotNamed(change.list, nameOf(was.entry));
        if (slot !== undefined) {
          left.set(slot.key, {
            ...change,
            name: nameOf(entryRowStartsFrom(slot) ?? slot.applied),
            savedEntryChangeWasMadeOn: entryRowStartsFrom(slot),
          });
        } else if (change.entry !== undefined) {
          // An entry the save took out and that has one again is a new one.
          this.#lastNewEntryNumber += 1;
          left.set(`${change.list}:new:${this.#lastNewEntryNumber}`, {
            ...change,
            name: undefined,
            savedEntryChangeWasMadeOn: undefined,
          });
        }
      }
    }
    this.#changes.value = left;
  }

  /** The row of the entry that had `key` when it was opened, whatever a save named it since. */
  rowOpenedAs(list: EntryList, key: string): EntryRow | undefined {
    const rows = this.rows.value[list];
    const since = this.#keysSinceSaves.get(key);
    return rows.find((row) => row.key === key) ?? rows.find((row) => row.key === since);
  }

  #followTo(key: string, next: string): void {
    for (const [earlier, current] of this.#keysSinceSaves) {
      if (current === key) {
        this.#keysSinceSaves.set(earlier, next);
      }
    }
    this.#keysSinceSaves.set(key, next);
  }

  #some(test: (row: EntryRow) => boolean): boolean {
    return entryLists.some((list) => this.rows.value[list].some(test));
  }

  #put(row: EntryRow, next: { readonly entry: Entry | undefined; readonly kept?: Entry }): void {
    const current = this.#changes.value.get(row.key);
    const saved = row.saved;
    // While a save writes this entry, every change to it is kept, since what is saved is about to be what the save wrote.
    // An entry the draft takes out is saved as out, so taking it out is no change either.
    const unchanged =
      !this.#changesSaveIsWriting.has(row.key) &&
      row.savedName !== undefined &&
      (next.entry === undefined
        ? saved === undefined && !row.outOfDate
        : saved !== undefined && same(next.entry, saved));
    this.#set(
      row.key,
      unchanged
        ? undefined
        : {
            list: row.list,
            name: row.savedName,
            entry: next.entry,
            savedEntryChangeWasMadeOn: current === undefined ? saved : current.savedEntryChangeWasMadeOn,
            kept: next.kept ?? current?.kept,
          },
    );
  }

  #set(key: string, change: EntryChange | undefined): void {
    const changes = new Map(this.#changes.value);
    if (change === undefined) {
      changes.delete(key);
    } else {
      changes.set(key, change);
    }
    this.#changes.value = changes;
  }

  #slot(list: EntryList, key: string): Slot | undefined {
    return this.#slots.value[list].find((slot) => slot.key === key);
  }

  #slotNamed(list: EntryList, name: string): Slot | undefined {
    const id = identity(list, name);
    return this.#slots.value[list].find((slot) =>
      [slot.applied, slot.openFileDraft].some((entry) => entry !== undefined && identity(list, nameOf(entry)) === id),
    );
  }

  #slotsOf(list: EntryList): Slot[] {
    const saved = this.#saved.value;
    if (saved === undefined) {
      return [];
    }
    const own = saved.chain[0];
    const fileOf = (sources: Readonly<Record<string, string>>, name: string): string | undefined =>
      Object.entries(sources).find(([known]) => identity(list, known) === identity(list, name))?.[1];
    const entries = (found: unknown): Entry[] => (Array.isArray(found) ? found.filter(isEntry) : []);
    // Only this profile's own draft shows: a base profile's draft is that profile's to finish.
    const draftsWithPositions = entries(saved.drafts[list])
      .map(({ draft: _draft, ...entry }, at) => ({ entry, index: saved.draftEntryPositions?.[list]?.[at] }))
      .filter(({ entry }) => fileOf(saved.sources.drafts[list], nameOf(entry)) === own);
    const drafts = draftsWithPositions.map(({ entry }) => entry);
    const draftPositions = new Map(draftsWithPositions.map(({ entry, index }) => [entry, index]));
    const ambiguous = (entry: Entry, all: readonly Entry[]): boolean =>
      nameOf(entry) === '' ||
      all.filter((other) => identity(list, nameOf(other)) === identity(list, nameOf(entry))).length > 1;
    const unsets = new Set(
      ownUnsets(saved)
        .filter((key) => key.startsWith(`${list}/`))
        .map((key) => identity(list, key.slice(list.length + 1))),
    );
    const paired = new Set<Entry>();
    // A save writes an environment whole, so its links to shared variables have to be in it.
    const appliedEntries = entries(list === 'environments' ? environmentsAsWritten(saved) : saved.profile[list]);
    const applying = appliedEntries.map((applied, at): Slot => {
      const name = nameOf(applied);
      const file = fileOf(saved.sources[list], name);
      const draft = drafts.find((entry) => identity(list, nameOf(entry)) === identity(list, name));
      if (draft !== undefined) {
        paired.add(draft);
      }
      const here = file === undefined || file === own;
      return {
        key: `${list}/${name}${ambiguous(applied, appliedEntries) ? `:${saved.entryPositions?.[list]?.[at] ?? at}` : ''}`,
        index: saved.entryPositions?.[list]?.[at],
        draftIndex: draft === undefined ? undefined : draftPositions.get(draft),
        applied,
        openFileNamesAppliedEntry: here,
        baseProfileNamingAppliedEntry: here ? undefined : basename(file),
        openFileDraft: draft,
        // Only an entry this file names can be taken out of it.
        openFileDraftTakesOut: here && draft === undefined && unsets.has(identity(list, name)),
      };
    });
    // A draft of an entry that doesn't apply yet follows what applies.
    const alone = drafts
      .filter((draft) => !paired.has(draft))
      .map((draft): Slot => ({
        key: `${list}/${nameOf(draft)}${ambiguous(draft, drafts) ? `:${draftPositions.get(draft) ?? drafts.indexOf(draft)}` : ''}`,
        draftIndex: draftPositions.get(draft),
        applied: undefined,
        openFileNamesAppliedEntry: false,
        baseProfileNamingAppliedEntry: undefined,
        openFileDraft: draft,
        openFileDraftTakesOut: false,
      }));
    return [...applying, ...alone];
  }

  /** What a save writes for `changes` over the saved profile, leaving out the rows `takes` refuses. */
  #plan(
    changes: ReadonlyMap<string, EntryChange>,
    mode: SaveMode,
    takes: (key: string) => boolean,
  ): { writes: EntryWrite[]; unsets: string[] } {
    const writes: EntryWrite[] = [];
    const unsets: string[] = [];
    const add = (list: EntryList, slot: Slot | undefined, final: Entry | undefined): void => {
      const planned = writesFor(list, slot, final, mode);
      writes.push(
        ...planned.writes.map((write) => ({ ...write, index: write.draft === true ? slot?.draftIndex : slot?.index })),
      );
      if (planned.unset !== undefined) {
        unsets.push(planned.unset);
      }
    };
    for (const list of entryLists) {
      for (const slot of this.#slots.value[list]) {
        if (takes(slot.key)) {
          const change = changes.get(slot.key);
          add(list, slot, change === undefined ? entryRowStartsFrom(slot) : change.entry);
        }
      }
      for (const [key, change] of changes) {
        // A change to an entry that is gone waits for its row's choice, and one that takes nothing out writes nothing.
        if (change.list === list && change.name === undefined && change.entry !== undefined && takes(key)) {
          add(list, undefined, change.entry);
        }
      }
    }
    return { writes, unsets };
  }

  #rows(list: EntryList): EntryRow[] {
    const changes = this.#changes.value;
    const slots = this.#slots.value[list];
    if (this.#saved.value === undefined) {
      return [];
    }
    const listed = slots.map((slot) => {
      const change = changes.get(slot.key);
      const start = entryRowStartsFrom(slot);
      return {
        list,
        key: slot.key,
        index: slot.openFileDraft === undefined ? slot.index : slot.draftIndex,
        entry: change === undefined ? start : change.entry,
        saved: start,
        applied: slot.applied,
        appliedIsFromHere: slot.openFileNamesAppliedEntry,
        savedName: nameOf(start ?? slot.applied),
        // A draft of a base profile's entry overrides it here once it is finished.
        source:
          slot.openFileNamesAppliedEntry || slot.openFileDraft !== undefined
            ? 'here'
            : slot.baseProfileNamingAppliedEntry,
        unsaved: change !== undefined,
        inDraft:
          change !== undefined
            ? undefined
            : slot.openFileDraftTakesOut
              ? ('taken-out' as const)
              : slot.openFileDraft === undefined
                ? undefined
                : slot.applied === undefined
                  ? ('new' as const)
                  : ('changed' as const),
        outOfDate: change !== undefined && !isDeepEqual(change.savedEntryChangeWasMadeOn, start),
      };
    });
    const known = new Set(listed.map((row) => row.key));
    const others = [...changes]
      .filter(([key, change]) => change.list === list && !known.has(key))
      .map(([key, change]) => ({
        list,
        key,
        entry: change.entry,
        saved: undefined,
        applied: undefined,
        appliedIsFromHere: false,
        savedName: change.name,
        source: change.name === undefined ? undefined : 'here',
        unsaved: true,
        inDraft: undefined,
        // A change to an entry the file had, which is gone from it now.
        outOfDate: change.name !== undefined,
      }));
    const all = [...listed, ...others].map((row, at) => this.#named(row, at));
    return all.map((row) => {
      // A draft is checked as its change is, since a save that applies finishes it.
      const applyProblem = this.#problem(row, all, true);
      return {
        ...row,
        applyProblem: applyProblem?.message,
        applyProblemField: applyProblem?.field,
        draftProblem: (row.unsaved ? this.#problem(row, all, false) : this.#firstValueThatMayBeSecret(row))?.message,
      };
    });
  }

  #named(row: UnnamedRow, at: number): Row {
    const name =
      row.entry === undefined
        ? (row.savedName ?? nameOf(this.#changesSaveIsWriting.get(row.key)?.entry))
        : nameOf(row.entry);
    return {
      ...row,
      nameNowOrBefore: name,
      placeInsteadOfName: row.list === 'secrets' ? placeOfSecretLikeValue(name, row.index ?? at) : undefined,
    };
  }

  /** What one apply can't make of the entry GitHub has, as when one of its variables takes the name another gives up. */
  #conflictWithGitHub({ list, savedName, entry }: Row): string | undefined {
    const existing = this.#saved.value?.profile;
    if (!this.#startsFromGitHub || existing === undefined) {
      return undefined;
    }
    try {
      oneTimeEdits(existing, [{ list, name: savedName ?? nameOf(entry), entry }]);
      return undefined;
    } catch (error) {
      if (error instanceof ProfileError) {
        return error.message;
      }
      throw error;
    }
  }

  #howItIsOutOfDate(row: Row): string {
    const known = row.placeInsteadOfName ?? row.savedName ?? nameOf(row.entry);
    const elsewhere = this.#startsFromGitHub ? 'on GitHub' : 'elsewhere';
    if (row.saved === undefined && row.applied === undefined) {
      return `${known} was removed ${elsewhere} since you changed it. Keep yours to add it again, or reset it.`;
    }
    if (!this.#startsFromGitHub) {
      return `${known} changed elsewhere since you changed it. Keep yours over that change, or reset it to see it.`;
    }
    return row.entry === undefined
      ? `${known} changed on GitHub since you deleted it. Keep yours to delete it all the same, or reset it to see it.`
      : `${known} changed on GitHub since you changed it, and some of it in the same place. Keep yours there, or reset it to see what GitHub has.`;
  }

  /** Why a row can't be saved: for one that applies, anything; for a draft, which may be unfinished, only its name or a secret. */
  #problem(row: Row, all: readonly Row[], applies: boolean): EntryProblem | undefined {
    const { list, entry } = row;
    const name = nameOf(entry);
    if (row.outOfDate) {
      return { field: 'entry', message: this.#howItIsOutOfDate(row) };
    }
    if (entry === undefined) {
      return undefined;
    }
    if (name === '') {
      return { field: 'name', message: 'Give it a name.' };
    }
    const [invalid] = entryValueProblems(list, entry);
    if (invalid !== undefined && row.placeInsteadOfName !== undefined) {
      return invalidValue(list, entry, invalid);
    }
    const id = identity(list, name);
    const others = all.filter((other) => other !== row);
    if (others.some((other) => other.entry !== undefined && identity(list, nameOf(other.entry)) === id)) {
      const { article, one } = entryNouns[list];
      return { field: 'name', message: `There is already ${article} ${one} named ${name} here.` };
    }
    // An entry the draft takes out keeps its name in the file, and the draft can't both take it out and change it.
    if (others.some((other) => other.inDraft === 'taken-out' && identity(list, other.savedName ?? '') === id)) {
      return {
        field: 'name',
        message: `The draft takes ${name} out of the profile. Put that one back to change it, or choose another name.`,
      };
    }
    // The file still has that name for an entry whose change renames it or takes it out, until a save.
    if (
      others.some(
        (other) =>
          other.unsaved &&
          other.savedName !== undefined &&
          identity(list, other.savedName) !== identity(list, row.savedName ?? '') &&
          identity(list, other.savedName) === id,
      )
    ) {
      return {
        field: 'name',
        message: this.#startsFromGitHub
          ? `${name} is the name on GitHub of one you renamed or deleted. Apply that first, or choose another name.`
          : this.#changesOneApply
            ? `${name} is the name of one you renamed or took out. Choose another name.`
            : `${name} is the saved name of one you renamed or took out. Save that first, or choose another name.`,
      };
    }
    const secret = this.#firstValueThatMayBeSecret(row);
    if (secret !== undefined || !applies) {
      return secret;
    }
    const problem =
      row.unsaved || row.inDraft !== undefined
        ? fieldProblem(
            list,
            entry,
            others.map((other) => identity(list, nameOf(other.entry))).filter((other) => other !== ''),
          )
        : undefined;
    if (problem !== undefined) {
      return problem;
    }
    if (this.#startsFromGitHub && list === 'labels' && row.applied !== undefined && entry['color'] === undefined) {
      return { field: 'color', message: `A label always has a color. ${colorProblem}` };
    }
    if (
      this.#startsFromGitHub &&
      row.unsaved &&
      list === 'environments' &&
      entry['prevent_self_review'] === true &&
      items(entry['reviewers']).length === 0
    ) {
      return {
        field: 'entry',
        message: "Prevent self-review needs a required reviewer, and reviewers can't be added here. Turn it off.",
      };
    }
    const conflict = row.unsaved && invalid === undefined ? this.#conflictWithGitHub(row) : undefined;
    if (conflict !== undefined) {
      return { field: 'entry', message: conflict };
    }
    return invalid === undefined ? undefined : invalidValue(list, entry, invalid);
  }
}
