import { computed, signal } from '@preact/signals';
import {
  type AppAccess,
  type ConfigurationProblem,
  type ExistingSecret,
  type ExistingSettings,
  definitionSectionOf,
  changeOwnerType,
  editProfile,
  getIn,
  isDeepEqual,
  listSections,
  type OwnerNeed,
  ownerHas,
  type OwnerType,
  parseYaml,
  permissionsMissingForProfilePart,
  type ProfileEdit,
  type ProfileReferences,
  namesReferencedFile,
  oneTimeEdits,
  profileReferences,
  previewProfileChanges,
  ProfileError,
  readProfileForEditing,
  resolveProfile,
  type SecretPlace,
  rulesetsWithBypassActorIdsSettledBySave,
  settingPath,
  settingRules,
  settingsSections as draftSections,
  settingValueProblems,
  type Variable,
  variableReferencesOf,
  type Warning,
} from '@repotted/core';
import { stringify } from 'yaml';

import { readFile } from '../../engine/files.js';
import { basename, dirname, relative, resolve } from '../../engine/path.js';
import { sectionTitles } from '../apply/comparison.js';
import { counted } from '../counted.js';
import { succeeds } from '../failure.js';
import { profileNameProblem } from '../profiles/profile-name.js';
import type { ReusableDefinition, ReusableSection } from '../profiles/save-reusable-definitions.js';
import { withMembers } from '../with-members.js';
import type { ActionPatternChecks } from './action-pattern-checks.js';
import type { ActionSearch } from './action-search.js';
import type { GitHubAppLookup } from './bypass-actors.js';
import { listedSettingOverNewer } from './change-over-newer.js';
import {
  canBePutBack,
  canBeTakenOut,
  type EntryChanges,
  entryChangesAfterMove,
  EntryEdits,
  type EntryField,
  type EntryList,
  entryLists,
  entryNouns,
  type EntryRow,
  everyKindOfEntry,
  messageOfInvalidValue,
  perEntryList,
  type SaveMode,
} from './entry-edits.js';
import { type Entry, trimmedNonBlank } from './entry-forms.js';
import { type DiffFold, type DiffLine, diffLines, foldUnchanged } from './line-diff.js';
import { countOneTimeChanges } from './one-time-change-count.js';
import { comparableOwnDraft, ownUnsets, type ResolvedProfile } from './own-drafts.js';
import { ProfileRepair, reasonOf } from './profile-repair.js';
import {
  isSameEnvironment,
  isSameSecret,
  isSameSecretName,
  problemOfTypedSecretNames,
  readAsRefusedValue,
  readTypedSecretNames,
  secretNamesIn,
  type TypedSecretNames,
  withSecretNames,
} from './secret-names.js';
import {
  type SettingField,
  type SettingGroup,
  type SettingOption,
  type SettingSection,
  settingSections,
} from './setting-fields.js';
import { hasWords, matchesSearch, parentOf, searchWords } from './setting-search.js';
import {
  isSameVariable,
  type SecretCheck,
  variablesLikeSecretsAmong,
  withoutVariableReferenceAt,
} from './variables.js';

/**
 * How an editor reads, previews, and writes its file. A profile's editor
 * uses the engine's profile functions; an apply's uses those of its staged
 * apply, whose one-off edits can't be drafts.
 */
export interface EditorStore {
  readonly canHoldDrafts: boolean;
  /** The repository whose own settings the file holds, which can add to its profiles' allowed patterns. */
  readonly ownSettingsOf?: string;
  /**
   * What owns the repositories the file applies to, where the file is for
   * known ones. Undefined while that isn't known, or when they have different ones.
   */
  readonly ownerTypeOfRepositories?: () => OwnerType | undefined;
  /** Undefined for a file that doesn't exist yet. */
  readonly readText?: (file: string) => Promise<string | undefined>;
  /** `text` is what `readText` read, when it did. */
  readonly resolve: (file: string, text?: string) => Promise<ResolvedProfile>;
  /** Throws when the file's own text has to be corrected before its settings can be shown. */
  readonly checkText?: (file: string, text: string) => Promise<unknown>;
  readonly preview: (
    file: string,
    edits: readonly ProfileEdit[],
  ) => Promise<{ readonly before: ResolvedProfile; readonly after: ResolvedProfile }>;
  readonly edit: (file: string, edits: readonly ProfileEdit[]) => Promise<ResolvedProfile>;
  readonly saveReusable?: (
    file: string,
    edits: readonly ProfileEdit[],
    definitions: readonly ReusableDefinition[],
  ) => Promise<ResolvedProfile>;
  /** Which of its lists can take shared definitions; none when left out. One apply copies a variable's value instead of linking it. */
  readonly sharedDefinitions?: 'link every kind' | 'link variables' | 'copy variables';
  /**
   * The file holds what one repository has on GitHub, for one apply that
   * changes part of it. It is never written: the changes are the apply's.
   */
  readonly startsFromGitHub?: true;
  /** Set for a file Repotted is adding, whose values nobody has been asked about, with the variables it brings that have no row. */
  readonly fileBeingAdded?: { readonly variablesBeside: readonly Variable[] };
}

export const profileStore: EditorStore = {
  canHoldDrafts: true,
  readText: (file) => readFile(file, 'utf8'),
  resolve: readProfileForEditing,
  preview: async (file, edits) => ({
    before: await readProfileForEditing(file),
    after: await previewProfileChanges(file, edits),
  }),
  edit: editProfile,
};

function canonicalReferences(file: string, references: ProfileReferences): ProfileReferences {
  const canonical = (named: string): string => relative(dirname(file), resolve(dirname(file), named));
  return Object.fromEntries(Object.entries(references).map(([section, paths]) => [section, paths?.map(canonical)]));
}

/** An undefined value stops naming the setting in the open profile's file. */
interface SettingEdit {
  readonly path: readonly string[];
  readonly value: unknown;
  readonly originalText?: string | undefined;
}

export interface SettingWithValue {
  readonly field: SettingField;
  readonly value: unknown;
}

interface TurnedOffOnGitHub extends SettingWithValue {
  readonly hidden: boolean;
}

/** A value picked for a setting that waits for a yes, since it turns off settings that would then be dropped. */
export interface ChoiceToConfirm extends SettingWithValue {
  readonly turnsOff: readonly SettingField[];
}

interface PendingChoice extends SettingWithValue {
  /** The edits it was picked over; any change to them withdraws it. */
  readonly over: ReadonlyMap<string, SettingEdit>;
}

export interface SettingRow {
  readonly field: SettingField;
  readonly optionsOffered: readonly SettingOption[];
  /** Who alone has the setting, where the type of the profile or its repositories doesn't already say: organizations, or those on GitHub Enterprise Cloud. */
  readonly ownerTag: 'Organizations' | 'Enterprise Cloud' | undefined;
  /** With the unsaved changes: this profile's value, a base profile's, or undefined when none sets it. */
  readonly value: unknown;
  /** 'here' for the open profile, a base profile's file name, or undefined. */
  readonly source: string | undefined;
  readonly unsaved: boolean;
  readonly savedDraftHasSetting: boolean;
  readonly valueShownIsFromDraft: boolean;
  /** What applies now, from this profile or a base profile, whatever the draft and the unsaved changes say. */
  readonly applied: unknown;
  /** The highest setting whose value greys this one out on GitHub, and that value. */
  readonly greyedOutOnGitHubWhile: SettingWithValue | undefined;
  readonly textBeingTyped: string | undefined;
  readonly typedTextProblem: string | undefined;
  /**
   * The settings with a value that its value turns off on GitHub, which a
   * save removes from the profile, or which an apply skips.
   */
  readonly turnsOff: readonly SettingField[];
  /** A value picked for it that waits for a yes, with the settings that value would turn off. */
  readonly choiceToConfirm: ChoiceToConfirm | undefined;
  /** Whether a value waiting for a yes on another setting would turn this one off. */
  readonly turnedOffByChoiceToConfirm: boolean;
  /** The settings its value hides whose typed text can't be a value, which holds the save back. */
  readonly hiddenWithTextThatCannotBeSaved: readonly SettingField[];
  /** What the repository's installation of the Repotted App lacks to change the setting, which turns it off. */
  readonly missingPermissions: readonly string[];
  readonly missingPermissionsItsGroupAndSectionDoNotName: readonly string[];
  /** Why there is nothing to show or change, where the file holds what GitHub has and it didn't give this. */
  readonly reasonNotRead: string | undefined;
}

export interface GroupRows {
  readonly group: SettingGroup;
  readonly rows: readonly SettingRow[];
  /** What every setting in the group lacks, less what its section names. */
  readonly missingPermissions: readonly string[];
}

/** What a group's Stop managing all and Reset all would change, counting the settings GitHub hides, which have no row. */
export interface GroupBatch {
  readonly namedHere: number;
  readonly namedHereThatGitHubHides: number;
  readonly unsaved: number;
}

/** While any of a list's entries are selected, the counts cover only those, as its batch actions do. */
export interface EntryListBatch {
  readonly selected: number;
  readonly unsaved: number;
  readonly canBeTakenOut: number;
  readonly canBePutBack: number;
}

/**
 * Where a batch action was pressed: a group, a list, the settings found, the
 * save bar's Reset for the whole profile, or the allowed actions' patterns.
 */
export type BatchScope = SettingGroup | EntryList | 'found' | 'profile' | 'patterns';

/** What the last batch action did, which Undo takes back. */
export interface BatchDone {
  readonly scope: BatchScope;
  readonly action: 'removed' | 'reset' | 'taken-out' | 'put-back';
  readonly count: number;
  readonly hiddenByGitHub: number;
}

type ReusableChoice = Omit<ReusableDefinition, 'targetName'> & { readonly key: string };

interface BatchUndo {
  readonly done: BatchDone;
  readonly edits: ReadonlyMap<string, SettingEdit>;
  readonly typed: ReadonlyMap<string, TypedText>;
  readonly entries: EntryChanges;
  readonly secretsToReplace: readonly SecretPlace[];
  readonly reusable: readonly ReusableChoice[];
}

interface TypedText {
  readonly text: string;
  readonly problem: string | undefined;
}

export interface SectionRows {
  readonly section: SettingSection;
  readonly groups: readonly (GroupRows & { readonly batch: GroupBatch })[];
  readonly missingPermissionsEverySettingShares: readonly string[];
}

function permissionsEveryRowLacks(rows: readonly SettingRow[]): readonly string[] {
  return (rows[0]?.missingPermissions ?? []).filter((permission) =>
    rows.every((row) => row.missingPermissions.includes(permission)),
  );
}

function without(permissions: readonly string[], named: readonly string[]): readonly string[] {
  return permissions.filter((permission) => !named.includes(permission));
}

/** Where a problem that holds the save back is, and so what can take the editor to it or reset it. */
export type SaveProblemPlace =
  | {
      readonly kind: 'setting';
      readonly field: SettingField;
      /** The setting whose value hides this one, while it does, and that value: then the problem can be reset, but not gone to. */
      readonly hiddenWhile: SettingWithValue | undefined;
    }
  | { readonly kind: 'entry'; readonly row: EntryRow; readonly field: EntryField }
  | { readonly kind: 'configuration'; readonly problem: ConfigurationProblem }
  /** The field for the names of the profile's secrets, or of an environment's. */
  | { readonly kind: 'secret-names'; readonly environment: EntryRow | undefined }
  /** The engine refused the changes together, so no one setting or entry can be reset for it. */
  | { readonly kind: 'profile' };

/** A place in the editor that something can link to: a tab, a setting on it, or a field of an entry on it. */
export type EditorPlace =
  | { readonly kind: 'tab'; readonly tab: string }
  /** Configuration no setting or entry holds, which shows above the tabs with a way to remove it. */
  | { readonly kind: 'configuration'; readonly problem: ConfigurationProblem }
  | { readonly kind: 'setting'; readonly tab: string; readonly field: SettingField }
  | { readonly kind: 'entry'; readonly tab: EntryList; readonly row: EntryRow; readonly field: EntryField };

/** Where the editor goes for a problem, or undefined for one it can't show: the profile as a whole, or a hidden setting. */
export function placeOfProblem(problem: SaveProblem): EditorPlace | undefined {
  const { place } = problem;
  switch (place.kind) {
    case 'setting':
      return place.hiddenWhile === undefined ? { kind: 'setting', tab: problem.tab, field: place.field } : undefined;
    case 'entry':
      return { kind: 'entry', tab: place.row.list, row: place.row, field: place.field };
    case 'configuration':
      return { kind: 'configuration', problem: place.problem };
    case 'secret-names':
      return place.environment === undefined
        ? { kind: 'tab', tab: problem.tab }
        : { kind: 'entry', tab: place.environment.list, row: place.environment, field: 'secret-names' };
    case 'profile':
      return undefined;
  }
}

/** Secret names that are typed and not on their list yet: the profile's, or an environment's. */
interface SecretNamesNotAdded {
  readonly field: string;
  readonly environment: EntryRow | undefined;
  readonly read: TypedSecretNames;
  /** Why they can't be added, which holds a save back. */
  readonly problem: string | undefined;
}

const profileSecretNamesField = 'secrets';
const emptySecretNamesField: TypedSecretNames = { names: [], problem: undefined, leftInField: '' };

export interface SaveProblem {
  /** Stable while the problem lasts. */
  readonly key: string;
  /** What has the problem: a setting's label, an entry's name, or the profile. */
  readonly name: string;
  /** Where it is in the editor, as `Repository › About`. */
  readonly where: string;
  /** The tab it is on: a section, such as `repository`, or a list, such as `rulesets`. */
  readonly tab: string;
  readonly message: string;
  readonly canReset: boolean;
  readonly place: SaveProblemPlace;
}

/** What a save that applies would change: the profile that applies now against the one that would, as a diff of YAML. */
export interface SavePreview {
  readonly reusableDefinitions?: readonly ReusableDefinition[];
  readonly removedUnknownFields?: readonly string[];
  readonly rulesetsWithSettledBypassActorIds?: readonly string[];
  readonly lines: readonly (DiffLine | DiffFold)[];
  readonly changedLineCount: number;
  readonly draftChangeCount: number;
  readonly unsavedChangeCount: number;
}

export type SettingFilter = 'managed' | 'unsaved' | 'drafts' | 'changed';

export interface FoundGroup extends GroupRows {
  readonly tab: string;
}

interface Finding {
  readonly query: string;
  /** Undefined shows every setting. */
  readonly filter: SettingFilter | undefined;
  /** The paths of the settings that fit, and with them those they sit under. */
  readonly fits: ReadonlySet<string>;
  readonly shown: ReadonlySet<string>;
}

const nothingFound: Finding = { query: '', filter: undefined, fits: new Set(), shown: new Set() };

function yamlLines(resolved: ResolvedProfile): string[] {
  const text = stringify(resolved.profile, { lineWidth: 0 }).trimEnd();
  return text === '' || text === '{}' ? [] : text.split('\n');
}

/** This profile's own draft of a setting: a value, or that finishing the draft stops setting it here. */
type SettingDraft = { readonly value: unknown } | 'unset';

const allowedPatternsPath = 'actions.selected_actions.patterns_allowed';
const addedPatternsPath = 'actions.selected_actions.additional_patterns_allowed';

/** The editor has no rows for autolinks. */
function isKeyOfShownEntry(key: string): boolean {
  return entryLists.some((list) => key.startsWith(`${list}/`));
}

/** The place of the reference among those of its environment, when the problem is in one. */
export function brokenVariableLinkIn({ path }: ConfigurationProblem): number | undefined {
  const [list, , references, section, index] = path;
  return list === 'environments' && references === 'references' && section === 'variables' && typeof index === 'number'
    ? index
    : undefined;
}

function keyOf(path: readonly string[]): string {
  return path.join('.');
}

type SourceSection = keyof ResolvedProfile['sources'];

/** Which of a section's references is meant is for the message to say, by the file it names. */
function nameOfPathInFile(path: readonly PropertyKey[], whole = 'The profile'): string {
  const named = path[0] === 'references' && typeof path.at(-1) === 'number' ? path.slice(0, -1) : path;
  return named.length === 0 ? whole : named.map(String).join('.');
}

/** A place as a link to it reads: `Wiki in Repository`, `Label "bug"`, `Label 1`, a tab's name, or a path in the file. */
export function nameOfPlace(place: EditorPlace): string {
  switch (place.kind) {
    case 'setting':
      return `${place.field.label} in ${settingSections.find((section) => section.section === place.tab)?.name ?? place.tab}`;
    case 'entry': {
      if (place.row.placeInsteadOfName !== undefined) {
        return place.row.placeInsteadOfName;
      }
      const { title } = entryNouns[place.tab];
      const named = place.row.entry?.['name'] ?? place.row.savedName;
      return typeof named === 'string' && named.trim() !== ''
        ? `${title} "${named.trim()}"`
        : `${title} ${String((place.row.index ?? 0) + 1)}`;
    }
    case 'configuration':
      return nameOfPathInFile(place.problem.path);
    case 'tab': {
      const list = entryLists.find((known) => known === place.tab);
      return list === undefined
        ? (settingSections.find((section) => section.section === place.tab)?.name ?? place.tab)
        : sectionTitles[list];
    }
  }
}

function sectionOf(field: SettingField): Exclude<SourceSection, 'drafts'> {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- setting-fields.ts names only sections the engine has, which its test holds to the schema
  return field.section as Exclude<SourceSection, 'drafts'>;
}

type Parsed = { readonly value: unknown } | { readonly problem: string };

function parseKind(field: SettingField, text: string): Parsed {
  const trimmed = text.trim();
  if (field.kind === 'list') {
    return { value: trimmedNonBlank(text.split('\n')) };
  }
  if (field.kind === 'number') {
    return /^[1-9]\d*$/u.test(trimmed) ? { value: Number(trimmed) } : { problem: 'Type a whole number, 1 or more.' };
  }
  if (trimmed === '') {
    if (field.emptyIsNull) {
      return { value: null };
    }
    return field.allowsEmpty ? { value: '' } : { problem: `${field.label} can't be empty. Type a value, or reset it.` };
  }
  return { value: trimmed };
}

function parse(field: SettingField, text: string): Parsed {
  const parsed = parseKind(field, text);
  if ('problem' in parsed) {
    return parsed;
  }
  // The engine's own rule for the value, so the editor refuses what a profile file would, in the same words.
  const [problem] = settingValueProblems(field.section, field.key.split('.'), parsed.value);
  return problem === undefined ? parsed : { problem: problem.message };
}

const allFields: readonly SettingField[] = settingSections.flatMap((section) =>
  section.groups.flatMap((group) => group.fields),
);

function fieldsOf(section: string): readonly SettingField[] {
  return allFields.filter((item) => item.section === section);
}

/** Who alone has a setting, or one value of it; undefined when every owner does. A rule's path stands for all under it. */
function needOf(path: readonly string[], value?: unknown): OwnerNeed | undefined {
  return settingRules.find(
    (rule) =>
      rule.path.every((part, index) => path[index] === part) &&
      (value === undefined ? rule.value === undefined : rule.value === value),
  )?.needs;
}

function fits(type: OwnerType | undefined, need: OwnerNeed | undefined): boolean {
  return need === undefined || ownerHas(type, need);
}

export type OwnerChoice = OwnerType | 'any';

/** `path` is as `owner_changes` names it; the answer is as the editor names it. */
function describeOwnerChange(path: string): string {
  const draft = path.startsWith('drafts.');
  const target = draft ? path.slice('drafts.'.length) : path;
  const drafted = (name: string): string => (draft ? `${name} (draft)` : name);
  if (target.startsWith('rulesets/')) {
    return drafted(`Ruleset ${target.slice('rulesets/'.length)}`);
  }
  if (target.startsWith('environments/')) {
    return drafted(`Environment ${target.slice('environments/'.length)}`);
  }
  const field = allFields.find((item) => keyOf(item.path) === target || keyOf(item.path).startsWith(`${target}.`));
  if (field !== undefined) {
    return drafted(field.label);
  }
  return drafted(
    target.startsWith('custom_properties.') ? `Custom property ${target.slice('custom_properties.'.length)}` : target,
  );
}

/**
 * Every change is previewed through the engine as it is made, so the editor
 * shows what a save would give, base profiles included, and a change the
 * engine refuses says why before anything is written.
 */
export class ProfileEditor {
  readonly file: string;
  readonly loadError = signal<string | undefined>(undefined);
  readonly unsavedChangesProblem = signal<string | undefined>(undefined);
  readonly saveError = signal<string | undefined>(undefined);
  readonly saving = signal(false);
  readonly repair = signal<ProfileRepair | undefined>(undefined);

  readonly #saved = signal<ResolvedProfile | undefined>(undefined);
  readonly configurationProblems = signal<readonly ConfigurationProblem[]>([]);
  /** By the environment they are typed in, by its row's key then, or by the profile's own list. Never what looks like a value. */
  readonly #secretNamesFields = signal<ReadonlyMap<string, TypedSecretNames>>(new Map());
  /** Undefined unless there are unsaved changes the engine accepts. */
  readonly #profileAsSaveWouldLeaveIt = signal<ResolvedProfile | undefined>(undefined);
  readonly #edits = signal<ReadonlyMap<string, SettingEdit>>(new Map());
  readonly #pendingChoice = signal<PendingChoice | undefined>(undefined);
  readonly #typed = signal<ReadonlyMap<string, TypedText>>(new Map());
  readonly #batchUndo = signal<BatchUndo | undefined>(undefined);
  readonly #entryEdits: EntryEdits;
  readonly #reusable = signal<readonly ReusableChoice[]>([]);
  /**
   * Which entries are selected is only how the lists show, so selecting one
   * is no change and keeps the undo. A save or a fresh read clears it, since
   * either can give an entry's key to another.
   */
  readonly #selectedEntryKeys = signal<ReadonlySet<string>>(new Set());
  #settingEditsSaveIsWriting: ReadonlyMap<string, SettingEdit> = new Map();
  #latestPreviewNumber = 0;
  /** Counts what a preview of a save can go out of date by, so one made before then is never shown. */
  #opens = 0;

  readonly patterns: ActionPatternChecks | undefined;
  readonly actionSearch: ActionSearch | undefined;

  readonly appLookup: GitHubAppLookup | undefined;

  readonly canHoldDrafts: boolean;
  readonly ownSettingsOf: string | undefined;
  /** Its edits are one apply's changes, which go with it, and not settings that are kept. */
  readonly changesOneApply: boolean;
  /** Those changes are made over what the repository has, so what isn't changed shows what GitHub has. */
  readonly startsFromGitHub: boolean;
  readonly notRead = signal<readonly Warning[]>([]);
  readonly #existingSecrets = signal<readonly ExistingSecret[]>([]);
  readonly #secretsToReplace = signal<readonly SecretPlace[]>([]);
  #secretsSetSinceLoad: readonly SecretPlace[] = [];
  /** What it saves into, in a sentence: a profile, a repository's own settings, or one apply. */
  readonly placeInProse: string;
  /** The list of allowed action patterns that is checked against GitHub and that a found action goes into. */
  readonly patternsPath: string;
  readonly sharedDefinitions: EditorStore['sharedDefinitions'];
  readonly #store: EditorStore;

  constructor(
    file: string,
    github?: {
      readonly patterns: ActionPatternChecks;
      readonly search: ActionSearch;
      readonly appLookup: GitHubAppLookup;
    },
    store: EditorStore = profileStore,
  ) {
    this.file = file;
    this.#store = store;
    this.startsFromGitHub = store.startsFromGitHub === true;
    this.sharedDefinitions = store.sharedDefinitions;
    this.canHoldDrafts = store.canHoldDrafts;
    this.ownSettingsOf = store.ownSettingsOf;
    this.changesOneApply = !store.canHoldDrafts && store.ownSettingsOf === undefined;
    this.#entryEdits = new EntryEdits({
      fileIsBeingAdded: store.fileBeingAdded !== undefined,
      changesOneApply: this.changesOneApply,
      startsFromGitHub: this.startsFromGitHub,
    });
    this.placeInProse =
      store.ownSettingsOf !== undefined ? 'its own settings' : store.canHoldDrafts ? 'this profile' : 'this apply';
    this.patternsPath = store.ownSettingsOf === undefined ? allowedPatternsPath : addedPatternsPath;
    this.patterns = github?.patterns;
    this.actionSearch = github?.search;
    this.appLookup = github?.appLookup;
  }

  readonly loaded = computed(() => this.#saved.value !== undefined);

  readonly canReuse = computed(
    () => this.#store.saveReusable !== undefined && this.definitionSection.value === undefined,
  );

  readonly reusableDefinitions = computed(() =>
    this.#reusable.value.flatMap((definition) => {
      const row = this.#entryEdits.rows.value[definition.section].find((entry) => entry.key === definition.key);
      return row !== undefined && row.source === undefined && row.entry !== undefined && row.entry['absent'] !== true
        ? [{ ...definition, targetName: typeof row.entry['name'] === 'string' ? row.entry['name'].trim() : '' }]
        : [];
    }),
  );

  reusableName(key: string): string | undefined {
    return this.reusableDefinitions.value.find((definition) => definition.key === key)?.name;
  }

  setReusable(section: ReusableSection, key: string, name: string | undefined): void {
    if (!this.canReuse.value || this.saving.value) {
      return;
    }
    this.#batchUndo.value = undefined;
    this.closePreview();
    this.saveError.value = undefined;
    this.#reusable.value = [
      ...this.#reusable.value.filter((definition) => definition.key !== key),
      ...(name === undefined ? [] : [{ section, key, name }]),
    ];
  }

  readonly reusableProblem = computed(() => {
    const names = new Set<string>();
    for (const definition of this.reusableDefinitions.value) {
      const problem = profileNameProblem(definition.name, 'reusable definition');
      if (problem !== undefined) {
        return { ...definition, message: problem };
      }
      const path = `${definition.section}/${definition.name.trim().toLowerCase()}`;
      if (names.has(path)) {
        return { ...definition, message: 'Give each reusable definition a different name.' };
      }
      names.add(path);
    }
    return undefined;
  });

  readonly references = computed(() => {
    const edit = this.#edits.value.get('references');
    return canonicalReferences(
      this.file,
      profileReferences.parse(edit === undefined ? (this.#saved.value?.references ?? {}) : (edit.value ?? {})),
    );
  });

  /** Every file its own references name, those of its environments and the unsaved ones included, as the references write them. */
  readonly ownReferencePaths = computed(() => [
    ...Object.values(this.references.value).flatMap((paths) => paths ?? []),
    ...this.#entryEdits.rows.value.environments
      .filter((row) => row.source === 'here' || row.source === undefined || row.unsaved)
      .flatMap((row) => variableReferencesOf(row.entry)),
  ]);

  /** Which a change to a file it couldn't read may have solved. */
  readonly hasProblem = computed(
    () =>
      this.loadError.value !== undefined ||
      this.unsavedChangesProblem.value !== undefined ||
      this.configurationProblems.value.length > 0,
  );

  readonly sourceFiles = computed(() => {
    const shown = this.#profileAsSaveWouldLeaveIt.value ?? this.#saved.value;
    return shown === undefined
      ? []
      : [
          ...new Set([
            ...shown.chain,
            ...Object.values(shown.sources.actions),
            ...Object.values(shown.sources.actions_policies),
            ...Object.values(shown.sources.rulesets),
            ...Object.values(shown.sources.environments),
            ...Object.values(shown.sources.variables),
          ]),
        ];
  });

  async setReferences(references: ProfileReferences): Promise<void> {
    // The lists only show while a change to the references is previewed.
    this.#putTypedSecretNamesOnLists();
    this.#batchUndo.value = undefined;
    const edits = new Map(this.#edits.value);
    const original = edits.get('references')?.originalText ?? this.#saved.value?.rawText;
    if (
      isDeepEqual(
        canonicalReferences(this.file, references),
        canonicalReferences(this.file, this.#saved.value?.references ?? {}),
      )
    ) {
      edits.delete('references');
    } else {
      edits.set('references', {
        path: ['references'],
        value: Object.keys(references).length === 0 ? undefined : references,
        originalText: original,
      });
    }
    this.#edits.value = edits;
    await this.#previewChanges();
  }

  /**
   * Keeps unsaved changes, those a save waits to write included, fit to save
   * after files moved: references chosen here go to the new places, as
   * `rewritten` says those in the file did.
   */
  async followMovedFiles(
    moves: ReadonlyMap<string, string>,
    rewritten: { readonly before: string; readonly text: string } | undefined,
  ): Promise<void> {
    const folder = dirname(this.file);
    const moved = (named: string): string => {
      const to = moves.get(resolve(folder, named));
      return to === undefined ? named : relative(folder, to);
    };
    const followed = new Map<SettingEdit, SettingEdit>();
    const follow = (edit: SettingEdit, key: string): SettingEdit => {
      const known = followed.get(edit);
      if (known !== undefined) {
        return known;
      }
      const isOutdated = rewritten !== undefined && edit.originalText === rewritten.before;
      const references = key === 'references' && edit.value !== undefined ? profileReferences.parse(edit.value) : {};
      const namesMoved = Object.values(references).some((names) => (names ?? []).some((name) => moved(name) !== name));
      const next: SettingEdit = {
        ...edit,
        ...(isOutdated ? { originalText: rewritten.text } : {}),
        ...(namesMoved
          ? { value: Object.fromEntries(Object.entries(references).map(([kind, names]) => [kind, names?.map(moved)])) }
          : {}),
      };
      followed.set(edit, isOutdated || namesMoved ? next : edit);
      return followed.get(edit) ?? edit;
    };
    const followAll = (edits: ReadonlyMap<string, SettingEdit>): ReadonlyMap<string, SettingEdit> =>
      new Map([...edits].map(([key, edit]) => [key, follow(edit, key)]));
    const undo = this.#batchUndo.value;
    this.#batchUndo.value =
      undo === undefined
        ? undefined
        : { ...undo, edits: followAll(undo.edits), entries: entryChangesAfterMove(undo.entries, moved) };
    const someEntryNamedMovedFile = this.#entryEdits.followMovedFiles(moved);
    const edits = followAll(this.#edits.value);
    this.#settingEditsSaveIsWriting = followAll(this.#settingEditsSaveIsWriting);
    if (someEntryNamedMovedFile || [...edits].some(([key, edit]) => this.#edits.value.get(key) !== edit)) {
      this.#edits.value = edits;
      await this.#previewEdits();
    }
  }

  readonly dirty = computed(
    () =>
      this.#edits.value.size > 0 ||
      this.#entryEdits.count.value > 0 ||
      this.reusableDefinitions.value.length > 0 ||
      this.#secretNamesNotAdded.value.length > 0 ||
      this.#someTypedTextCannotBeAValue.value ||
      this.secretsToReplace.value.length > 0 ||
      this.repair.value?.dirty.value === true,
  );

  /**
   * How many changes this profile's own draft holds, of those the editor
   * saves and discards: settings and every kind of entry it lists. A save
   * that applies finishes them all.
   */
  readonly draftCount = computed(() => {
    const saved = this.#saved.value;
    if (saved === undefined) {
      return 0;
    }
    const settings = allFields.filter((field) => this.#draft(field) !== undefined).map((field) => keyOf(field.path));
    const others = this.#ownUnsets.value.filter((key) => !key.includes('/') && !settings.includes(key));
    return settings.length + this.#otherDrafts().length + others.length + this.#entryEdits.draftCount.value;
  });

  /** From the profile's own file or a base profile's; undefined for any owner. */
  readonly ownerType = computed(() => this.#saved.value?.profile.owner_type);

  readonly #ownerTypeOfRepositories = computed(() => this.#store.ownerTypeOfRepositories?.());

  readonly offersWhatOnlyOrganizationsHave = computed(() => this.#offers('organization'));

  /**
   * The base profile that gives the profile its owner type, when its own
   * file doesn't. A chain has one type, so only that profile can change it.
   */
  readonly ownerTypeFrom = computed(() => {
    const saved = this.#saved.value;
    // A base's type holds whether or not the open file repeats it, so the file's own line changes nothing.
    const source = this.#baseProfileSettingOwnerType.value ?? saved?.owner_source ?? undefined;
    return source === undefined || source === saved?.chain[0] ? undefined : basename(source);
  });

  /** None where the repositories' owner is known, since nobody looks there for what it doesn't have. */
  readonly settingsHiddenForOwnerTypeCount = computed(() => {
    const type = this.ownerType.value;
    return this.#ownerTypeOfRepositories.value === undefined
      ? allFields.filter((field) => !fits(type, needOf(field.path))).length
      : 0;
  });

  /** The change writes at once, so it waits until nothing is unsaved. */
  readonly canChangeOwnerType = computed(() => this.loaded.value && !this.dirty.value && !this.saving.value);

  readonly preview = signal<SavePreview | undefined>(undefined);
  readonly unknownFields = computed(() => this.#saved.value?.unknownFields ?? []);

  readonly savedWarnings = computed(() => (this.startsFromGitHub ? [] : (this.#saved.value?.warnings ?? [])));

  /**
   * Save would go through, even with nothing to save: what a file Repotted
   * is adding, such as an import, needs, since adding it is the save.
   */
  readonly canSaveNewFile = computed(
    () =>
      this.repair.value === undefined &&
      this.loaded.value &&
      !this.#someTypedTextCannotBeAValue.value &&
      !this.#someTypedSecretNameHasProblem.value &&
      !this.#entryEdits.someEntryCannotBeSavedToApply.value &&
      this.configurationProblems.value.length === 0 &&
      this.unsavedChangesProblem.value === undefined &&
      this.reusableProblem.value === undefined &&
      !this.#someVariableBesideMayBeSecret.value &&
      !this.saving.value,
  );

  /** Save applies the unsaved changes and the draft together, so it needs one of them. */
  readonly canSave = computed(
    () =>
      this.repair.value?.canSave.value ??
      (this.canSaveNewFile.value &&
        (this.#changed.value || this.draftCount.value > 0 || this.unknownFields.value.length > 0)),
  );

  /**
   * Each thing that holds Save back, in the order the tabs show them: text
   * typed in a setting that can't be a value, hidden settings' included; an
   * entry that can't be saved to apply; and the engine's refusal of the
   * changes together.
   */
  readonly problemsBlockingSave = computed((): SaveProblem[] => {
    if (!this.loaded.value) {
      return [];
    }
    const typed = this.#typed.value;
    const edits = this.#edits.value;
    const settings = settingSections.flatMap((section) =>
      section.groups.flatMap((group) =>
        group.fields.flatMap((field): SaveProblem[] => {
          const problem = typed.get(keyOf(field.path))?.problem ?? this.#configurationProblemFor(field);
          if (problem === undefined) {
            return [];
          }
          const turnedOff = this.#turnedOffOnGitHub(field, edits);
          return [
            {
              key: `setting ${keyOf(field.path)}`,
              name: field.label,
              where: `${section.name} › ${group.title}`,
              tab: section.section,
              message: problem,
              canReset: edits.has(keyOf(field.path)) || typed.has(keyOf(field.path)),
              place: {
                kind: 'setting',
                field,
                // A value the file has wrong shows its row all the same.
                hiddenWhile:
                  turnedOff?.hidden === true && this.#configurationProblemFor(field) === undefined
                    ? { field: turnedOff.field, value: turnedOff.value }
                    : undefined,
              },
            },
          ];
        }),
      ),
    );
    const rows = this.entries.value;
    const entries = entryLists.flatMap((list) =>
      rows[list].flatMap((row): SaveProblem[] => {
        if (row.applyProblem === undefined) {
          return [];
        }
        const name =
          typeof row.entry?.['name'] === 'string' && row.entry['name'].trim() !== ''
            ? row.entry['name'].trim()
            : undefined;
        return [
          {
            key: `entry ${row.key}`,
            name: row.placeInsteadOfName ?? name ?? row.savedName ?? `A new ${entryNouns[list].one}`,
            where: sectionTitles[list],
            tab: list,
            message: row.applyProblem,
            canReset: row.unsaved,
            place: { kind: 'entry', row, field: row.applyProblemField ?? 'entry' },
          },
        ];
      }),
    );
    const refused = this.unsavedChangesProblem.value;
    const wholeFile = this.changesOneApply ? 'This apply' : 'The profile';
    const profile: SaveProblem[] =
      refused === undefined || this.configurationProblems.value.length > 0
        ? []
        : [
            {
              key: 'profile',
              name: wholeFile,
              where: basename(this.file),
              tab: '',
              message: refused,
              canReset: false,
              place: { kind: 'profile' },
            },
          ];
    const configuration = this.configurationProblems.value.flatMap((problem, index): SaveProblem[] => {
      if (allFields.some((field) => this.#problemMatchesField(problem, field))) {
        return [];
      }
      const tab = String(problem.path[0] ?? '');
      return [
        {
          key: `configuration ${index}`,
          name: nameOfPathInFile(problem.path, wholeFile),
          where: basename(problem.file),
          tab,
          message: messageOfInvalidValue(problem.path, problem.message),
          canReset: false,
          place: { kind: 'configuration', problem },
        },
      ];
    });
    const reusable = this.reusableProblem.value;
    const variablesBeside = this.variablesBesideLikeSecrets.value
      .filter(({ saidNotToBeSecret }) => !saidNotToBeSecret)
      .map(({ name, problem }, index): SaveProblem => ({
        key: `variable beside ${index}`,
        name,
        where: sectionTitles.variables,
        tab: '',
        message: problem,
        canReset: false,
        place: { kind: 'profile' },
      }));
    const typedSecretNames = this.#secretNamesNotAdded.value.flatMap(
      ({ field, environment, problem }): SaveProblem[] => {
        const tab = environment === undefined ? 'secrets' : 'environments';
        const environmentName = environment?.nameNowOrBefore ?? '';
        return problem === undefined
          ? []
          : [
              {
                key: `typed secret names ${field}`,
                name: 'A secret name not added yet',
                where: environmentName === '' ? sectionTitles[tab] : `${sectionTitles[tab]} › ${environmentName}`,
                tab,
                message: problem,
                canReset: false,
                place: { kind: 'secret-names', environment },
              },
            ];
      },
    );
    return [
      ...settings,
      ...entries,
      ...typedSecretNames,
      ...variablesBeside,
      ...configuration,
      ...profile,
      ...(reusable === undefined
        ? []
        : [
            {
              key: `reusable ${reusable.key}`,
              name: 'Reusable definition',
              where: sectionTitles[reusable.section],
              tab: reusable.section,
              message: reusable.message,
              canReset: false,
              place: { kind: 'profile' as const },
            },
          ]),
    ];
  });

  /** How many problems hold Save back on each tab. */
  readonly problemCountByTab = computed((): ReadonlyMap<string, number> => {
    const counts = new Map<string, number>();
    for (const problem of this.problemsBlockingSave.value) {
      counts.set(problem.tab, (counts.get(problem.tab) ?? 0) + 1);
    }
    return counts;
  });

  /**
   * Why the unsaved changes can't be kept as a draft, when nothing typed is
   * in the way: a draft may be unfinished, so only an entry's name and a
   * value a draft can't hold stop it.
   */
  readonly draftProblem = computed(() => {
    if (!this.canHoldDrafts) {
      return undefined;
    }
    if (this.reusableDefinitions.value.length > 0) {
      return 'Reusable definitions cannot be kept as drafts. Save the profile or clear the reusable choices.';
    }
    if (this.#edits.value.has('references')) {
      return 'Shared definition references cannot be kept as drafts. Save the profile or reset the references.';
    }
    if (this.#entryEdits.someValueMayBeSecret.value || this.#someVariableBesideMayBeSecret.value) {
      return "A variable looks like a secret. Say it isn't one, or keep it as a secret on GitHub instead.";
    }
    if (this.#entryEdits.someChangedEntryCannotBeDraft.value) {
      return `Give each new or renamed ${everyKindOfEntry('one')} a name no other has, to keep them as a draft.`;
    }
    const empty = allFields.find((field) => {
      const edit = this.#edits.value.get(keyOf(field.path));
      return edit?.value === null && this.#applied(field) !== null;
    });
    return empty === undefined
      ? undefined
      : `${empty.label}: an empty value can't be kept in a draft. Save it, or reset it.`;
  });

  /** As `canSaveNewFile`, for saving as a draft. */
  readonly canSaveNewFileAsDraft = computed(
    () =>
      this.canHoldDrafts &&
      this.loaded.value &&
      (this.#saved.value?.problems?.length ?? 0) === 0 &&
      !this.#someTypedTextCannotBeAValue.value &&
      !this.#someTypedSecretNameHasProblem.value &&
      this.draftProblem.value === undefined &&
      !this.saving.value,
  );

  readonly canSaveAsDraft = computed(
    () => this.canSaveNewFileAsDraft.value && (this.#changed.value || this.unknownFields.value.length > 0),
  );

  /** Discarding writes at once, so it waits until nothing unsaved would go with it. */
  readonly canDiscardDraft = computed(() => this.draftCount.value > 0 && !this.dirty.value && !this.saving.value);

  /**
   * Set for an apply's editor from the repository's installation, so what it
   * lacks is turned off. A profile's editor is for any repository, so it has none.
   */
  readonly #installation = signal<AppAccess | undefined>(undefined);

  readonly installationSettingsUrl = computed(() => {
    const installation = this.#installation.value;
    return installation?.status === 'installed' ? installation.settings_url : null;
  });

  readonly definitionSection = computed<string | undefined>(() => definitionSectionOf(this.#saved.value?.kind));

  readonly sections = computed((): SectionRows[] =>
    settingSections
      .filter(
        (section) => this.definitionSection.value === undefined || section.section === this.definitionSection.value,
      )
      .map((section) => {
        const groups = section.groups
          .map((group) => ({ group, rows: this.#rows(group) }))
          .filter(({ rows }) => rows.length > 0);
        const sectionLacks = permissionsEveryRowLacks(groups.flatMap(({ rows }) => rows));
        return {
          section,
          missingPermissionsEverySettingShares: sectionLacks,
          groups: groups.map(({ group, rows }) => {
            const groupLacks = without(permissionsEveryRowLacks(rows), sectionLacks);
            return {
              group,
              batch: this.#batchOfFields(this.#fieldsOffered(group)),
              missingPermissions: groupLacks,
              rows: rows.map((row) => ({
                ...row,
                missingPermissionsItsGroupAndSectionDoNotName: without(row.missingPermissions, [
                  ...sectionLacks,
                  ...groupLacks,
                ]),
              })),
            };
          }),
        };
      }),
  );

  /** Keys of entries that went, as a reset of a new one does, drop out, so a selection never counts what isn't listed. */
  readonly selectedEntryKeys = computed(() => {
    const listed = new Set(
      Object.values(this.#entryEdits.rows.value)
        .flat()
        .map((row) => row.key),
    );
    return new Set([...this.#selectedEntryKeys.value].filter((key) => listed.has(key)));
  });

  isEntrySelected(row: EntryRow): boolean {
    return this.selectedEntryKeys.value.has(row.key);
  }

  selectEntry(row: EntryRow, selected: boolean): void {
    this.#selectedEntryKeys.value = withMembers(this.selectedEntryKeys.value, [row.key], selected);
  }

  selectAllEntriesIn(list: EntryList): void {
    this.#selectedEntryKeys.value = withMembers(this.selectedEntryKeys.value, this.#keysOf(list), true);
  }

  deselectAllEntriesIn(list: EntryList): void {
    this.#selectedEntryKeys.value = withMembers(this.selectedEntryKeys.value, this.#keysOf(list), false);
  }

  #keysOf(list: EntryList): readonly string[] {
    return this.#entryEdits.rows.value[list].map((row) => row.key);
  }

  /** The entries a list's batch actions change: those selected, or while none are, every one. */
  #entriesBatchActionsChange(list: EntryList): readonly EntryRow[] {
    const rows = this.#entryEdits.rows.value[list];
    const selected = rows.filter((row) => this.selectedEntryKeys.value.has(row.key));
    return selected.length > 0 ? selected : rows;
  }

  readonly entryListBatches = computed(() =>
    perEntryList((list): EntryListBatch => {
      const rows = this.#entriesBatchActionsChange(list);
      return {
        selected: this.#entryEdits.rows.value[list].filter((row) => this.selectedEntryKeys.value.has(row.key)).length,
        unsaved: rows.filter((row) => this.#canBeReset(row)).length,
        canBeTakenOut: rows.filter(canBeTakenOut).length,
        canBePutBack: rows.filter(canBePutBack).length,
      };
    }),
  );

  #canBeReset(row: EntryRow): boolean {
    return row.unsaved || (this.startsFromGitHub && this.isEntryChanged(row));
  }

  readonly batchDone = computed(() => this.#batchUndo.value?.done);

  /** What the installation lacks to change a list's entries, which turns the list off. */
  readonly entryListMissingPermissions = computed(() => {
    const installation = this.#installation.value;
    return perEntryList((list): readonly string[] =>
      installation === undefined ? [] : permissionsMissingForProfilePart(installation, list),
    );
  });

  /** What it lacks to change the variables or secrets of an environment, beyond what turns the environments off. */
  readonly environmentPartMissingPermissions = computed(() => {
    const installation = this.#installation.value;
    const lacks = (part: 'variables' | 'secrets'): readonly string[] =>
      installation === undefined
        ? []
        : without(
            permissionsMissingForProfilePart(installation, 'environments', part),
            this.entryListMissingPermissions.value.environments,
          );
    return { variables: lacks('variables'), secrets: lacks('secrets') };
  });

  secretCheckOf(row: EntryRow, value: unknown): SecretCheck | undefined {
    return this.#entryEdits.secretCheckOf(row, value);
  }

  readonly variablesBesideLikeSecrets = computed(() =>
    variablesLikeSecretsAmong(this.#store.fileBeingAdded?.variablesBeside ?? [], (value) =>
      this.#entryEdits.isSaidNotToBeSecret(value),
    ),
  );

  readonly #someVariableBesideMayBeSecret = computed(() =>
    this.variablesBesideLikeSecrets.value.some(({ saidNotToBeSecret }) => !saidNotToBeSecret),
  );

  /** Lasts for that value as long as the editor is open, and is never stored. */
  async sayWhetherSecret(value: string, isSecret: boolean): Promise<void> {
    this.#entryEdits.sayWhetherSecret(value, isSecret);
    await this.#entriesChanged();
  }

  /** What an apply of the edits as they stand has to wait for, a secret in a file they came from included. */
  readonly cannotGoOnToReview = computed(
    () =>
      (this.dirty.value && !this.canSave.value) ||
      this.#entryEdits.someValueMayBeSecret.value ||
      this.#someVariableBesideMayBeSecret.value,
  );

  useInstallation(installation: AppAccess): void {
    this.#installation.value = installation;
    this.#entryEdits.variablesCannotBeWrittenIn({
      variables: this.entryListMissingPermissions.value.variables.length > 0,
      environments:
        this.entryListMissingPermissions.value.environments.length > 0 ||
        this.environmentPartMissingPermissions.value.variables.length > 0,
    });
  }

  /**
   * One apply's edits are saved to it on the way to its review, and are still
   * its changes after that. One that is taken back is none, saved or not.
   */
  isSettingChanged({ field, unsaved, source }: Pick<SettingRow, 'field' | 'unsaved' | 'source'>): boolean {
    if (!this.changesOneApply) {
      return unsaved;
    }
    const edit = this.#edits.value.get(keyOf(field.path));
    if (this.startsFromGitHub) {
      // GitHub ignores it while the one above it turns it off, so the change waits until that one is turned on again.
      return edit?.value !== undefined && this.#turnedOffOnGitHub(field) === undefined;
    }
    return edit === undefined ? source === 'here' : edit.value !== undefined;
  }

  /** As `isSettingChanged`. */
  isEntryChanged({ list, entry, savedName, unsaved, source }: EntryRow): boolean {
    if (this.startsFromGitHub) {
      return (
        unsaved ||
        this.secretsToReplace.value.some((secret) =>
          secret.environment === undefined
            ? list === 'secrets' && isSameSecretName(secret.name, savedName ?? '')
            : list === 'environments' && isSameEnvironment(secret.environment, savedName ?? ''),
        )
      );
    }
    return this.changesOneApply ? entry !== undefined && (unsaved || source === 'here') : unsaved;
  }

  readonly holdsChanges = computed(
    () =>
      this.#secretNamesNotAdded.value.length > 0 ||
      this.#someTypedTextCannotBeAValue.value ||
      this.sections.value.some(({ groups }) =>
        groups.some(({ rows }) => rows.some((row) => this.isSettingChanged(row))),
      ) ||
      Object.values(this.entries.value)
        .flat()
        .some((row) => this.isEntryChanged(row)),
  );

  /** Those that are still there: one that is deleted, or whose environment is, gets no new value. */
  readonly secretsToReplace = computed((): readonly SecretPlace[] => {
    const rows = this.#entryEdits.rows.value;
    return this.#secretsToReplace.value.filter(({ name, environment }) => {
      const holder =
        environment === undefined
          ? { secrets: rows.secrets.map((row) => row.entry) }
          : rows.environments.find((row) => isSameEnvironment(row.savedName ?? '', environment))?.entry;
      return holder !== undefined && secretNamesIn(holder).some((listed) => isSameSecretName(listed, name));
    });
  });

  isSecretToReplace(place: SecretPlace): boolean {
    return this.secretsToReplace.value.some((other) => isSameSecret(other, place));
  }

  /** Its new value is asked for on the review, and never kept here. */
  setSecretToReplace(place: SecretPlace, replaces: boolean): void {
    this.#batchUndo.value = undefined;
    this.#secretsToReplace.value = [
      ...this.#secretsToReplace.value.filter((other) => !isSameSecret(other, place)),
      ...(replaces ? [place] : []),
    ];
  }

  /** Of those that the repository or its environment doesn't have yet. */
  async takeOutNewSecret({ name, environment }: SecretPlace): Promise<void> {
    const rows = this.#entryEdits.rows.value;
    if (environment === undefined) {
      const row = rows.secrets.find(
        (item) => item.savedName === undefined && isSameSecretName(item.nameNowOrBefore, name),
      );
      if (row !== undefined) {
        await this.takeOut(row);
      }
      return;
    }
    const holder = rows.environments.find((row) => isSameEnvironment(row.nameNowOrBefore, environment));
    if (holder?.entry !== undefined && !secretNamesIn(holder.saved).some((listed) => isSameSecretName(listed, name))) {
      await this.changeEntry(
        holder,
        withSecretNames(
          holder.entry,
          secretNamesIn(holder.entry).filter((listed) => !isSameSecretName(listed, name)),
        ),
      );
    }
  }

  secretSetAt(place: SecretPlace): string | undefined {
    return this.#existingSecrets.value.find((secret) => isSameSecret(secret, place))?.updated_at;
  }

  /**
   * Told before a `load` of the file that holds the settings themselves.
   * `secretsSet` have got their new values since the last one.
   */
  tellWhatWasRead(
    { warnings, secrets }: Pick<ExistingSettings, 'warnings' | 'secrets'>,
    secretsSet: readonly SecretPlace[] = [],
  ): void {
    this.notRead.value = warnings;
    this.#existingSecrets.value = secrets;
    this.#secretsSetSinceLoad = secretsSet;
    for (const place of secretsSet) {
      this.setSecretToReplace(place, false);
    }
  }

  /** The names that the edits add, each to get a value on the review. */
  #newSecrets(): readonly SecretPlace[] {
    const { secrets, environments } = this.#entryEdits.rows.value;
    return [
      ...secrets
        .filter((row) => row.entry !== undefined && row.savedName === undefined)
        .map((row) => ({ name: row.nameNowOrBefore })),
      ...environments.flatMap((row) =>
        secretNamesIn(row.entry)
          .filter((name) => !secretNamesIn(row.saved).some((listed) => isSameSecretName(listed, name)))
          .map((name) => ({ name, environment: row.savedName ?? row.nameNowOrBefore })),
      ),
    ];
  }

  /**
   * What a change is about that could be read before and can't be now, which
   * would look as if the repository no longer had it. An entry that couldn't be
   * loaded says nothing about the rest of its list.
   */
  changeThatCanNoLongerBeRead(now: readonly Warning[]): Warning | undefined {
    const placeOf = ({ section, key, field, cause }: Warning): string =>
      JSON.stringify([section, key, field, cause === 'unloadable']);
    const known = new Set(this.notRead.value.map(placeOf));
    const changed = Object.values(this.entries.value)
      .flat()
      .filter((row) => this.isEntryChanged(row));
    return now.find((warning) => {
      const { section, key, field, cause } = warning;
      if (
        cause === undefined ||
        known.has(placeOf(warning)) ||
        (cause === 'unloadable' && (key ?? field) === undefined)
      ) {
        return false;
      }
      return changed.some(
        (row) =>
          row.list === section &&
          (key === undefined ||
            ((row.savedName ?? row.nameNowOrBefore) === key && (field === undefined || cause !== 'unloadable'))),
      );
    });
  }

  /** What the changes make of the settings GitHub has, as edits over them. */
  changesOverGitHub(): readonly ProfileEdit[] {
    return [
      ...this.#settingWrites(this.#edits.value, 'applies', []).filter(({ path }) => {
        const field = allFields.find((item) => keyOf(item.path) === keyOf(path));
        return field === undefined || this.#turnedOffOnGitHub(field) === undefined;
      }),
      ...this.#entryEdits.writes(),
    ];
  }

  readonly #changedEntries = computed((): readonly EntryRow[] =>
    Object.values(this.entries.value)
      .flat()
      .filter((row) => this.isEntryChanged(row)),
  );

  /** As the review of them counts them, where the editor starts from what GitHub has. An entry that isn't finished counts as one. */
  readonly changeCount = computed((): number => {
    const existing = this.#saved.value?.profile;
    if (!this.startsFromGitHub || existing === undefined) {
      return 0;
    }
    const edits = this.changesOverGitHub();
    const changed = this.#changedEntries.value;
    try {
      return (
        changed.filter((row) => row.applyProblem !== undefined).length +
        countOneTimeChanges(existing, oneTimeEdits(existing, edits, this.secretsToReplace.value))
      );
    } catch (error) {
      if (error instanceof ProfileError) {
        return changed.length + edits.filter((edit) => 'path' in edit).length;
      }
      throw error;
    }
  });

  /** What one apply changes of its lists, where only what is changed shows: those whose name the search fits. */
  readonly changedEntriesFound = computed((): readonly EntryRow[] => {
    const { query, filter } = this.#finding.value;
    return filter === 'changed'
      ? this.#changedEntries.value.filter((row) => hasWords([row.nameNowOrBefore], searchWords(query)))
      : [];
  });

  readonly query = computed(() => this.#finding.value.query);

  readonly filter = computed(() => this.#finding.value.filter);

  readonly filtering = computed(
    () => searchWords(this.#finding.value.query).length > 0 || this.#finding.value.filter !== undefined,
  );

  /** The settings found themselves, and not those shown only for what sits under them. */
  readonly #foundFields = computed(() => {
    const { fits } = this.#finding.value;
    return this.found.value.flatMap((group) =>
      group.rows.filter((row) => fits.has(keyOf(row.field.path))).map((row) => row.field),
    );
  });

  readonly foundCount = computed(() => this.#foundFields.value.length);

  /** What Find a setting's Stop managing all and Reset all would change, counting only the settings found. */
  readonly foundBatch = computed(() => this.#batchOfFields(this.#foundFields.value));

  readonly foundSummary = computed(() => {
    const count = this.foundCount.value;
    const { query, filter } = this.#finding.value;
    if (filter === 'changed') {
      const entries = this.changedEntriesFound.value.length;
      const found = [
        ...(count > 0 ? [counted(count, 'setting')] : []),
        ...(entries > 0 ? [counted(entries, 'entry', 'entries')] : []),
      ];
      return found.length > 0
        ? `${found.join(' and ')} changed.`
        : searchWords(query).length > 0
          ? `Nothing that is changed matches “${query.trim()}”.`
          : 'Nothing is changed.';
    }
    if (count > 0) {
      return count === 1 ? '1 setting found.' : `${count} settings found.`;
    }
    if (searchWords(query).length > 0) {
      return `No settings match “${query.trim()}”.`;
    }
    const entries = Object.values(this.entries.value).flat();
    if (filter === 'unsaved' && entries.some((row) => row.unsaved)) {
      return `No settings match this filter. Unsaved changes to ${everyKindOfEntry('many')} are on their own tabs.`;
    }
    if (filter === 'drafts' && entries.some((row) => row.inDraft !== undefined)) {
      return `No settings match this filter. Drafts of ${everyKindOfEntry('many')} are on their own tabs.`;
    }
    return 'No settings match this filter.';
  });

  /**
   * What is found changes when the search or a filter does, or the profile
   * is read again, and not as a row is edited, so a row doesn't vanish under
   * the hand. A found setting that an edit hides, as GitHub does for the
   * value of the one above it, leaves that one in place to change back.
   */
  readonly found = computed((): FoundGroup[] => {
    const { shown } = this.#finding.value;
    // Found settings are shown without their section's heading, so a group says what the section lacks.
    return this.sections.value.flatMap(({ section, groups, missingPermissionsEverySettingShares }) =>
      groups
        .map(({ group, rows, missingPermissions: groupLacks }) => ({
          group,
          rows: rows.filter((row) => shown.has(keyOf(row.field.path))),
          missingPermissions: [...missingPermissionsEverySettingShares, ...groupLacks],
        }))
        .filter(({ rows }) => rows.length > 0)
        .map((found) => ({ tab: section.name, ...found })),
    );
  });

  readonly referencesChanged = computed(() => this.#edits.value.has('references'));

  readonly previewingReferences = computed(
    () =>
      this.referencesChanged.value &&
      this.#profileAsSaveWouldLeaveIt.value !== undefined &&
      !this.#entryEdits.someEntryCannotBeSavedToApply.value,
  );

  readonly entries = computed(() => {
    if (!this.previewingReferences.value) {
      return this.#entryEdits.rows.value;
    }
    // Resolved preview rows have a different baseline; they must not be passed to the editable entry state.
    const preview = new EntryEdits();
    preview.setSaved(this.#profileAsSaveWouldLeaveIt.value);
    return preview.rows.value;
  });

  /** Whether this file, rather than a base profile, sets anything, as an apply's one-off edits do. */
  readonly setsAnything = computed(() => {
    const saved = this.#saved.value;
    if (saved === undefined) {
      return false;
    }
    const { drafts: _drafts, ...applied } = saved.sources;
    return Object.values(applied).some((sources) => Object.values(sources).some((source) => source === saved.chain[0]));
  });

  readonly #changed = computed(
    () =>
      this.#edits.value.size > 0 ||
      this.#entryEdits.count.value > 0 ||
      this.reusableDefinitions.value.length > 0 ||
      this.secretsToReplace.value.length > 0 ||
      this.#secretNamesNotAdded.value.length > 0,
  );

  /** Less those whose field can't be typed in now. Their text is there again once it can. */
  readonly #secretNamesNotAdded = computed((): readonly SecretNamesNotAdded[] => {
    if (this.previewingReferences.value) {
      return [];
    }
    return [...this.#secretNamesFields.value].flatMap(([field, { leftInField: typed }]) => {
      const environment = field === profileSecretNamesField ? undefined : this.entryOpenedAs('environments', field);
      const listed =
        field === profileSecretNamesField
          ? { secrets: this.#entryEdits.rows.value.secrets.map((row) => row.entry) }
          : environment?.entry;
      const missingPermissions =
        field === profileSecretNamesField
          ? this.entryListMissingPermissions.value.secrets
          : [
              ...this.entryListMissingPermissions.value.environments,
              ...this.environmentPartMissingPermissions.value.secrets,
            ];
      if (listed === undefined || environment?.entry?.['absent'] === true || missingPermissions.length > 0) {
        return [];
      }
      const read = readTypedSecretNames(typed, secretNamesIn(listed));
      const problem = problemOfTypedSecretNames(typed);
      return read.names.length === 0 && problem === undefined ? [] : [{ field, environment, read, problem }];
    });
  });

  readonly #someTypedSecretNameHasProblem = computed(() =>
    this.#secretNamesNotAdded.value.some(({ problem }) => problem !== undefined),
  );

  readonly #ownUnsets = computed(() => (this.#saved.value === undefined ? [] : ownUnsets(this.#saved.value)));

  readonly #finding = signal<Finding>(nothingFound);

  readonly #baseProfileSettingOwnerType = signal<string | undefined>(undefined);

  readonly #someTypedTextCannotBeAValue = computed(() =>
    [...this.#typed.value.values()].some((typed) => typed.problem !== undefined),
  );

  async #checkText(text: string): Promise<void> {
    await (this.#store.checkText ?? readProfileForEditing)(this.file, text);
  }

  /** Lays the unsaved changes over the profile as it is saved now. */
  async load(): Promise<void> {
    this.#batchUndo.value = undefined;
    const repair = this.repair.value;
    if (repair !== undefined && (repair.dirty.value || repair.saving.value)) {
      await repair.check();
      return;
    }
    let text: string | undefined;
    let result: { readonly saved: ResolvedProfile } | { readonly problem: string; readonly textToRepair?: string };
    try {
      text = await this.#store.readText?.(this.file);
      result = {
        saved: await this.#store.resolve(this.file, text),
      };
    } catch (error) {
      const problem = reasonOf(error, this.file);
      // A file that reads by itself has nothing to repair: the problem is in one that it applies over.
      const reads = text !== undefined && (await succeeds(this.#checkText(text)));
      result = text === undefined || reads ? { problem } : { problem, textToRepair: text };
    }
    // Typing can start while a clean repair's file is being read.
    const currentRepair = this.repair.value;
    if (currentRepair !== undefined && (currentRepair.dirty.value || currentRepair.saving.value)) {
      await currentRepair.check();
      return;
    }
    this.#batchUndo.value = undefined;
    this.#selectedEntryKeys.value = new Set();
    if ('problem' in result) {
      this.#saved.value = undefined;
      this.#entryEdits.setSaved(undefined);
      this.#profileAsSaveWouldLeaveIt.value = undefined;
      this.closePreview();
      this.patterns?.follow(undefined);
      this.loadError.value = result.problem;
      this.repair.value =
        result.textToRepair === undefined
          ? undefined
          : new ProfileRepair(this.file, result.textToRepair, result.problem, (corrected) =>
              this.#checkText(corrected),
            );
      return;
    }
    this.#carryReferencesChangeOver(result.saved);
    const before = this.#saved.value?.profile;
    const secretsToReplace = this.secretsToReplace.value;
    const newSecrets = this.startsFromGitHub ? this.#newSecrets() : [];
    this.#saved.value = result.saved;
    if (this.startsFromGitHub) {
      this.#makeSettingChangesOnWhatGitHubHasNow(before);
    }
    this.configurationProblems.value = result.saved.problems ?? [];
    this.#entryEdits.setSaved(result.saved);
    this.#addSecretsToReplaceThatAreGone(secretsToReplace);
    this.#replaceNewSecretsThatAreThere(newSecrets);
    this.repair.value = undefined;
    this.loadError.value = undefined;
    await this.#readBaseOwner();
    await this.#previewEdits();
    this.#findAgain();
  }

  /** A secret that someone else added first gets the value that was to be given here, as one to replace. */
  #replaceNewSecretsThatAreThere(before: readonly SecretPlace[]): void {
    for (const place of before) {
      const isThere = this.#existingSecrets.value.some((secret) => isSameSecret(secret, place));
      if (isThere && !this.#secretsSetSinceLoad.some((secret) => isSameSecret(secret, place))) {
        this.setSecretToReplace(place, true);
      }
    }
  }

  /** A secret that someone deleted is set all the same, as a new one. */
  #addSecretsToReplaceThatAreGone(before: readonly SecretPlace[]): void {
    const gone = before.filter((place) => !this.isSecretToReplace(place));
    for (const place of gone) {
      this.setSecretToReplace(place, false);
    }
    for (const { name, environment } of gone) {
      const holder = this.#entryEdits.rows.value.environments.find(
        (row) => environment !== undefined && isSameEnvironment(row.savedName ?? '', environment),
      );
      if (environment === undefined) {
        this.#entryEdits.add('secrets', { name });
      } else if (holder?.entry !== undefined) {
        this.#entryEdits.change(holder, withSecretNames(holder.entry, [...secretNamesIn(holder.entry), name]));
      }
    }
  }

  /** A list keeps what was added to it on GitHub since, and a setting that GitHub has as it was changed is no change. */
  #makeSettingChangesOnWhatGitHubHasNow(before: unknown): void {
    this.#edits.value = new Map(
      [...this.#edits.value].flatMap(([key, edit]) => {
        const earlier = getIn(before, edit.path);
        const now = getIn(this.#saved.value?.profile, edit.path);
        const value =
          Array.isArray(edit.value) && Array.isArray(now)
            ? listedSettingOverNewer(Array.isArray(earlier) ? earlier : [], edit.value, now)
            : edit.value;
        return value !== undefined && isDeepEqual(value, now) ? [] : [[key, { ...edit, value }]];
      }),
    );
  }

  /** An undefined value stops setting it here, so a base profile's value applies. */
  async set(field: SettingField, value: unknown): Promise<void> {
    this.#batchUndo.value = undefined;
    this.#forget(field);
    await this.#change(field, value);
  }

  /**
   * A value picked in the editor. One that would turn off settings with a
   * value, which a save then drops, waits for `confirmChoice` instead.
   */
  async choose(field: SettingField, value: unknown): Promise<void> {
    const edits = this.#edits.value;
    // What GitHub has for a setting that is turned off stays there, so there is nothing to confirm.
    if (!this.startsFromGitHub && this.#settingsNewlyTurnedOffBy(field, value, edits).length > 0) {
      this.#pendingChoice.value = { field, value, over: edits };
      return;
    }
    this.#pendingChoice.value = undefined;
    await this.set(field, value);
  }

  readonly choiceToConfirm = computed((): ChoiceToConfirm | undefined => {
    const pending = this.#pendingChoice.value;
    // A change since it was picked withdraws it, since it may no longer turn off what it named.
    if (pending === undefined || pending.over !== this.#edits.value) {
      return undefined;
    }
    const turnsOff = this.#settingsNewlyTurnedOffBy(pending.field, pending.value, pending.over);
    return turnsOff.length === 0 ? undefined : { field: pending.field, value: pending.value, turnsOff };
  });

  async confirmChoice(): Promise<void> {
    const choice = this.choiceToConfirm.value;
    this.#pendingChoice.value = undefined;
    if (choice !== undefined) {
      await this.set(choice.field, choice.value);
    }
  }

  cancelChoice(): void {
    this.#pendingChoice.value = undefined;
  }

  /**
   * The box keeps the text as typed until `settle`. Text that can't be a
   * value says why and holds the save back.
   */
  async type(field: SettingField, text: string): Promise<void> {
    this.closePreview();
    this.#batchUndo.value = undefined;
    const parsed = this.#needsRunnerLabel(field, text)
      ? { problem: 'Labeled runners need a runner label. Type one, or choose standard runners.' }
      : parse(field, text);
    const typed = new Map(this.#typed.value);
    typed.set(keyOf(field.path), { text, problem: 'problem' in parsed ? parsed.problem : undefined });
    this.#typed.value = typed;
    if ('value' in parsed) {
      await this.#change(field, parsed.value);
    }
  }

  /** GitHub refuses to take the label from a setup that runs on labeled runners. */
  #needsRunnerLabel({ section, key }: SettingField, text: string): boolean {
    const runnerType = key.endsWith('.runner_label')
      ? fieldsOf(section).find((other) => other.key === key.replace(/label$/u, 'type'))
      : undefined;
    return (
      this.startsFromGitHub &&
      runnerType !== undefined &&
      text.trim() === '' &&
      this.#valueOf(runnerType, this.#edits.value) === 'labeled'
    );
  }

  /** Undefined while the list doesn't show. */
  readonly #patternLines = computed(() => {
    const row = this.sections.value
      .flatMap((section) => section.groups.flatMap((group) => group.rows))
      .find((item) => keyOf(item.field.path) === this.patternsPath);
    return row === undefined
      ? undefined
      : (row.textBeingTyped?.split('\n') ?? (Array.isArray(row.value) ? row.value.map(String) : []));
  });

  /** As `owner/name@*` on a line, in any case. */
  allowsRepository(repository: string): boolean {
    const pattern = `${repository}@*`.toLowerCase();
    return (this.#patternLines.value ?? []).some((line) => line.trim().toLowerCase() === pattern);
  }

  async allowRepository(repository: string): Promise<void> {
    const field = allFields.find((item) => keyOf(item.path) === this.patternsPath);
    // A list that doesn't show, as with every action allowed, is not added to: its lines aren't the box's to read.
    if (field === undefined || this.#patternLines.value === undefined || this.allowsRepository(repository)) {
      return;
    }
    await this.set(field, [...trimmedNonBlank(this.#patternLines.value), `${repository}@*`]);
  }

  /** The box was left: what was typed shows as its value from now on, unless it can't be one. */
  settle(field: SettingField): void {
    if (this.#typed.value.get(keyOf(field.path))?.problem === undefined) {
      this.#forget(field);
    }
  }

  /** Offered when Save is, since it shows what Save would do: the draft and the unsaved changes together. */
  async openPreview(): Promise<void> {
    if (!this.canSave.value) {
      return;
    }
    if (this.#putTypedSecretNamesOnLists()) {
      await this.#entriesChanged();
    }
    const definitions = this.reusableDefinitions.value;
    const unsaved = this.#edits.value.size + this.#entryEdits.count.value + definitions.length;
    const drafted = this.draftCount.value;
    const turn = (this.#opens += 1);
    try {
      const { before, after } = await this.#store.preview(this.file, [
        ...this.#settingWrites(this.#edits.value, 'applies', []),
        ...this.#entryEdits.writes(),
      ]);
      // A change, a save, or a fresh read since Preview was pressed leaves this one behind.
      if (turn !== this.#opens) {
        return;
      }
      const lines = diffLines(yamlLines(before), yamlLines(after));
      const rulesetsWithSettledBypassActorIds = rulesetsWithBypassActorIdsSettledBySave(before.profile, after.profile);
      this.preview.value = {
        reusableDefinitions: definitions,
        lines: foldUnchanged(lines),
        changedLineCount: lines.filter((line) => line.kind !== 'same').length,
        draftChangeCount: drafted,
        unsavedChangeCount: unsaved,
        ...((before.unknownFields?.length ?? 0) === 0 ? {} : { removedUnknownFields: before.unknownFields }),
        ...(rulesetsWithSettledBypassActorIds.length === 0 ? {} : { rulesetsWithSettledBypassActorIds }),
      };
    } catch (error) {
      if (turn === this.#opens) {
        this.saveError.value = reasonOf(error, this.file);
      }
    }
  }

  /** Leaves behind a preview that is still being made. */
  closePreview(): void {
    this.#opens += 1;
    this.preview.value = undefined;
  }

  search(query: string): void {
    this.#find(query, this.#finding.value.filter);
  }

  showOnly(filter: SettingFilter | undefined): void {
    this.#find(this.#finding.value.query, filter);
  }

  /**
   * Where a setting or entry that the engine names by its section and
   * profile key shows. A setting that another one's value hides shows as
   * that one, since changing it is what brings the hidden one back.
   */
  placeOf(section: string, key: string | undefined): EditorPlace | undefined {
    const definitionSection = this.definitionSection.value;
    if (definitionSection !== undefined && section !== definitionSection) {
      return undefined;
    }
    const list = entryLists.find((known) => known === section);
    if (list !== undefined) {
      const rows = this.entries.value[list];
      const nameOf = (row: EntryRow): unknown => row.entry?.['name'] ?? row.savedName;
      // GitHub knows an environment by its name in any case.
      const row =
        key === undefined
          ? undefined
          : (rows.find((item) => nameOf(item) === key) ??
            rows.find((item) => String(nameOf(item)).toLowerCase() === key.toLowerCase()));
      return row === undefined ? { kind: 'tab', tab: list } : { kind: 'entry', tab: list, row, field: 'entry' };
    }
    const fields = fieldsOf(section);
    if (fields.length === 0) {
      return undefined;
    }
    const field =
      key === undefined
        ? undefined
        : (fields.find((item) => item.key === key) ??
          fields.find((item) => item.key.startsWith(`${key}.`)) ??
          fields.findLast((item) => key.startsWith(`${item.key}.`)));
    if (field === undefined) {
      return { kind: 'tab', tab: section };
    }
    const turnedOff = this.#turnedOffOnGitHub(field);
    return { kind: 'setting', tab: section, field: turnedOff?.hidden === true ? turnedOff.field : field };
  }

  /**
   * Where a problem in the profile file shows: the setting it is in, which
   * shows while it has the problem, hidden or not; the entry it is in; or,
   * for neither, the configuration's own notice.
   */
  placeOfConfigurationProblem(problem: ConfigurationProblem): EditorPlace {
    const field = allFields.find((item) => this.#problemMatchesField(problem, item));
    if (field !== undefined) {
      return { kind: 'setting', tab: field.section, field };
    }
    const [section, at] = problem.path;
    const list = entryLists.find((known) => known === section);
    // Only this file's entries have positions, so a base profile's problem stays on its own notice.
    const row =
      list === undefined || typeof at !== 'number' || problem.file !== this.file
        ? undefined
        : this.entries.value[list].find((item) => item.index === at);
    return list === undefined || row === undefined
      ? { kind: 'configuration', problem }
      : { kind: 'entry', tab: list, row, field: 'entry' };
  }

  clearFilters(): void {
    this.#finding.value = nothingFound;
  }

  /** Finds again over the profile as it was just read or written, so what a save or a discard settled leaves the filters. */
  #findAgain(): void {
    if (!this.filtering.value) {
      return;
    }
    // A setting with a change that isn't saved stays where it shows, whatever the fresh read finds.
    const kept = [...this.#finding.value.shown].filter((key) => this.#edits.value.has(key));
    this.#find(this.#finding.value.query, this.#finding.value.filter);
    this.#finding.value = { ...this.#finding.value, shown: new Set([...this.#finding.value.shown, ...kept]) };
  }

  #find(query: string, filter: SettingFilter | undefined): void {
    const words = searchWords(query);
    const rows = this.sections.value.flatMap((section) => section.groups.flatMap((group) => group.rows));
    const fits = rows.filter(
      (row) =>
        matchesSearch(row.field, words) &&
        (filter !== 'managed' || row.value !== undefined) &&
        (filter !== 'unsaved' || row.unsaved || row.typedTextProblem !== undefined) &&
        (filter !== 'changed' || row.typedTextProblem !== undefined || this.isSettingChanged(row)) &&
        (filter !== 'drafts' || row.savedDraftHasSetting),
    );
    // A setting shows under the one it belongs to, and the one whose value decides whether it shows.
    const above = fits.flatMap(({ field }) => [
      parentOf(field),
      fieldsOf(field.section).find((other) => other.key === field.dependsOn?.otherSettingKeyInSameSection),
    ]);
    const paths = (fields: readonly (SettingField | undefined)[]): Set<string> =>
      new Set(fields.flatMap((field) => (field === undefined ? [] : [keyOf(field.path)])));
    const found = paths(fits.map((row) => row.field));
    this.#finding.value = { query, filter, fits: found, shown: new Set([...found, ...paths(above)]) };
  }

  async addEntry(list: EntryList, entry: Entry): Promise<string> {
    const key = this.#entryEdits.add(list, entry);
    await this.#entriesChanged();
    return key;
  }

  /** The text in the field of the environment, or of the profile without one, with what came of adding it last. */
  secretNamesTypedIn(environment: EntryRow | undefined): TypedSecretNames {
    return this.#secretNamesFields.value.get(this.#secretNamesFieldOf(environment)) ?? emptySecretNamesField;
  }

  /** Kept until it is added, so it is there when its field shows again. Answers false for a value, which is never kept. */
  typeSecretNames(environment: EntryRow | undefined, typed: string): boolean {
    const refused = readAsRefusedValue(typed);
    this.#setSecretNamesField(environment, refused ?? { ...emptySecretNamesField, leftInField: typed });
    return refused === undefined;
  }

  async takeSecretNames(environment: EntryRow | undefined, read: TypedSecretNames): Promise<void> {
    this.#putSecretNamesOnList(environment, read);
    if (read.names.length > 0) {
      await this.#entriesChanged();
    }
  }

  /** For whatever takes a field for them off the screen. Those that can't be added stay in theirs, and hold a save back. */
  async addTypedSecretNames(): Promise<void> {
    if (this.#putTypedSecretNamesOnLists()) {
      await this.#entriesChanged();
    }
  }

  #putTypedSecretNamesOnLists(): boolean {
    const ready = this.#secretNamesNotAdded.value.filter(({ problem }) => problem === undefined);
    for (const { environment, read } of ready) {
      this.#putSecretNamesOnList(environment, read);
    }
    return ready.length > 0;
  }

  #putSecretNamesOnList(environment: EntryRow | undefined, read: TypedSecretNames): void {
    this.#setSecretNamesField(environment, read);
    if (read.names.length === 0) {
      return;
    }
    if (environment === undefined) {
      this.#entryEdits.addSecretNames(read.names);
    } else {
      const entry = environment.entry ?? {};
      this.#entryEdits.change(environment, withSecretNames(entry, [...secretNamesIn(entry), ...read.names]));
    }
  }

  #setSecretNamesField(environment: EntryRow | undefined, typed: TypedSecretNames): void {
    this.#secretNamesFields.value = new Map([
      ...this.#secretNamesFields.value,
      [this.#secretNamesFieldOf(environment), typed],
    ]);
  }

  /** The key it was typed under, which a save can have changed for the environment since. */
  #secretNamesFieldOf(environment: EntryRow | undefined): string {
    if (environment === undefined) {
      return profileSecretNamesField;
    }
    const known = [...this.#secretNamesFields.value.keys()].find(
      (key) => this.entryOpenedAs('environments', key)?.key === environment.key,
    );
    return known ?? environment.key;
  }

  /** For an apply's edits, which hold a value for one apply rather than a link that follows later changes. */
  async copySharedVariable({ name, value }: Variable): Promise<void> {
    const sameName = this.#entryEdits.rows.value.variables.find((row) =>
      isSameVariable(row.entry?.['name'] ?? row.savedName, name),
    );
    // It is saved in the library as it is, so nobody is asked about it again here.
    this.#entryEdits.sayWhetherSecret(value, false);
    if (sameName === undefined) {
      this.#entryEdits.add('variables', { name, value });
    } else {
      this.#entryEdits.change(sameName, { name: sameName.entry?.['name'] ?? name, value });
    }
    await this.#entriesChanged();
  }

  /** The row of the entry that had `key` when its form opened, whatever a save named it since. */
  entryOpenedAs(list: EntryList, key: string): EntryRow | undefined {
    return this.#entryEdits.rowOpenedAs(list, key);
  }

  async changeEntry(row: EntryRow, entry: Entry): Promise<void> {
    this.#entryEdits.change(row, entry);
    await this.#entriesChanged();
  }

  async setAbsent(row: EntryRow, absent: boolean): Promise<void> {
    this.#entryEdits.setAbsent(row, absent);
    await this.#entriesChanged();
  }

  async takeOut(row: EntryRow): Promise<void> {
    this.#entryEdits.takeOut(row);
    await this.#entriesChanged();
  }

  async putBack(row: EntryRow): Promise<void> {
    this.#entryEdits.putBack(row);
    await this.#entriesChanged();
  }

  async resetEntry(row: EntryRow): Promise<void> {
    this.#resetRow(row);
    await this.#entriesChanged();
  }

  #resetRow(row: EntryRow): void {
    this.#entryEdits.reset(row);
    const savedName = row.savedName;
    if (savedName !== undefined) {
      this.#secretsToReplace.value = this.#secretsToReplace.value.filter(({ name, environment }) =>
        row.list === 'secrets'
          ? environment !== undefined || !isSameSecretName(name, savedName)
          : row.list !== 'environments' || environment === undefined || !isSameEnvironment(environment, savedName),
      );
    }
  }

  async keepEntry(row: EntryRow): Promise<void> {
    this.#entryEdits.keepMine(row);
    await this.#entriesChanged();
  }

  async reset(field: SettingField): Promise<void> {
    this.#batchUndo.value = undefined;
    const edits = new Map(this.#edits.value);
    this.#resetIn(edits, field);
    this.#forget(field);
    this.#edits.value = edits;
    this.saveError.value = undefined;
    await this.#previewEdits();
  }

  /** Resets each setting and entry the problems are in, so a refusal of the changes together is left as it is. */
  async resetEverythingBlockingSave(): Promise<void> {
    const problems = this.problemsBlockingSave.value.filter((problem) => problem.canReset);
    const fields = problems.flatMap((problem) => (problem.place.kind === 'setting' ? [problem.place.field] : []));
    const rows = problems.flatMap((problem) => (problem.place.kind === 'entry' ? [problem.place.row] : []));
    if (fields.length === 0 && rows.length === 0) {
      return;
    }
    this.#batchUndo.value = undefined;
    const edits = new Map(this.#edits.value);
    const typed = new Map(this.#typed.value);
    for (const field of fields) {
      this.#resetIn(edits, field);
      typed.delete(keyOf(field.path));
    }
    this.#edits.value = edits;
    this.#typed.value = typed;
    for (const row of rows) {
      this.#entryEdits.reset(row);
    }
    this.saveError.value = undefined;
    await this.#previewEdits();
  }

  /**
   * Puts the whole profile back as saved. Offered with Undo, as the save
   * bar's Reset is, it holds what it took away; a profile being repaired is
   * read again instead, which nothing can undo.
   */
  async resetAll({ offerUndo = false }: { readonly offerUndo?: boolean } = {}): Promise<void> {
    const canUndo = offerUndo && this.repair.value === undefined && !this.saving.value;
    if (canUndo) {
      // Undo brings back what is on the lists, and never a text that can't be added.
      this.#putTypedSecretNamesOnLists();
    }
    const count =
      new Set([...this.#edits.value.keys(), ...this.#typed.value.keys()]).size +
      this.#entryEdits.count.value +
      this.secretsToReplace.value.length +
      this.reusableDefinitions.value.length;
    if (canUndo && count > 0) {
      this.#holdUndo({ scope: 'profile', action: 'reset', count, hiddenByGitHub: 0 });
    } else {
      this.#batchUndo.value = undefined;
    }
    const edits = new Map<string, SettingEdit>();
    for (const field of allFields) {
      this.#resetIn(edits, field);
    }
    this.#edits.value = edits;
    this.#entryEdits.resetAll();
    this.#reusable.value = [];
    this.#secretNamesFields.value = new Map();
    this.#secretsToReplace.value = [];
    this.#typed.value = new Map();
    this.saveError.value = undefined;
    if (this.repair.value !== undefined) {
      this.repair.value = undefined;
      await this.load();
      return;
    }
    await this.#previewEdits();
  }

  async removeInvalidConfiguration(problem: ConfigurationProblem): Promise<void> {
    if (problem.file !== this.file || this.saving.value) {
      return;
    }
    this.#batchUndo.value = undefined;
    const path = problem.path.filter((part): part is string => typeof part === 'string');
    const edits = new Map(this.#edits.value);
    const section = path[0];
    const list = entryLists.find((known) => known === section);
    if (problem.path.length === 1 && list !== undefined) {
      this.#entryEdits.takeOutAllIn(list);
    }
    const at = typeof problem.path[1] === 'number' ? problem.path[1] : undefined;
    const place = this.placeOfConfigurationProblem(problem);
    if (place.kind === 'entry') {
      const link = brokenVariableLinkIn(problem);
      if (link !== undefined && place.row.entry !== undefined) {
        this.#entryEdits.change(place.row, withoutVariableReferenceAt(place.row.entry, link));
      } else {
        this.#entryEdits.takeOut(place.row);
      }
      await this.#previewChanges();
      return;
    }
    const usableReferences = section === 'references' ? this.#usableReferences(problem) : undefined;
    const target =
      at !== undefined && listSections.some((list) => list === section)
        ? [section ?? '', String(at)]
        : settingPath(path) !== undefined
          ? path
          : path[0] === 'drafts' && (path[1] === 'unset' || draftSections.some((section) => section === path[1]))
            ? path.slice(0, path[1] === 'unset' ? 2 : 3)
            : [path[0] ?? 'repository'];
    edits.set(keyOf(target), {
      path: target,
      value: usableReferences,
      originalText: this.#saved.value?.rawText,
    });
    this.#edits.value = edits;
    await this.#previewChanges();
  }

  /**
   * Every reference that names a file, less the one at fault, or undefined
   * when none is left. The problem's index counts the references as the file
   * writes them, with those that name no file.
   */
  #usableReferences({ path: [, faultySection, faultyIndex] }: ConfigurationProblem): ProfileReferences | undefined {
    const text = this.#edits.value.has('references') ? undefined : this.#saved.value?.rawText;
    const references = this.references.value;
    const declared: unknown = text === undefined ? references : getIn(parseYaml(text), ['references']);
    const usable = Object.keys(references).flatMap((section) => {
      const names: unknown = getIn(declared, [section]);
      const left = (Array.isArray(names) ? names : []).filter(
        (name, index) => namesReferencedFile(name) && !(section === faultySection && index === faultyIndex),
      );
      return left.length === 0 ? [] : [[section, left]];
    });
    return usable.length === 0 ? undefined : profileReferences.parse(Object.fromEntries(usable));
  }

  /**
   * Stops this profile naming each setting in the group that it names, those
   * GitHub hides included, as Remove does on each. Like every change, it is
   * unsaved until a save, and Undo takes it back.
   */
  async removeAllIn(group: SettingGroup): Promise<void> {
    await this.#removeAllAmong(this.#fieldsOffered(group), group);
  }

  /** Puts each setting in the group back as saved, as Reset does on each, those GitHub hides included. */
  async resetAllIn(group: SettingGroup): Promise<void> {
    await this.#resetAllAmong(this.#fieldsOffered(group), group);
  }

  /** As a group's Stop managing all, for the settings Find a setting found. */
  async removeAllFound(): Promise<void> {
    await this.#removeAllAmong(this.#foundFields.value, 'found');
  }

  async resetAllFound(): Promise<void> {
    await this.#resetAllAmong(this.#foundFields.value, 'found');
  }

  async #removeAllAmong(fields: readonly SettingField[], scope: BatchScope): Promise<void> {
    const named = this.#namedHereAmong(fields);
    if (named.length === 0 || this.saving.value) {
      return;
    }
    const hiddenByGitHub = named.filter((field) => this.#turnedOffOnGitHub(field)?.hidden === true).length;
    this.#holdUndo({ scope, action: 'removed', count: named.length, hiddenByGitHub });
    const edits = new Map(this.#edits.value);
    const typed = new Map(this.#typed.value);
    for (const field of named) {
      typed.delete(keyOf(field.path));
      this.#changeIn(edits, field, undefined);
    }
    await this.#replaceChanges(edits, typed);
  }

  async #resetAllAmong(fields: readonly SettingField[], scope: BatchScope): Promise<void> {
    const keys = new Set(fields.map((field) => keyOf(field.path)));
    const count = [...keys].filter((key) => this.#edits.value.has(key) || this.#typed.value.has(key)).length;
    if (count === 0 || this.saving.value) {
      return;
    }
    this.#holdUndo({ scope, action: 'reset', count, hiddenByGitHub: 0 });
    await this.#replaceChanges(
      new Map([...this.#edits.value].filter(([key]) => !keys.has(key))),
      new Map([...this.#typed.value].filter(([key]) => !keys.has(key))),
    );
  }

  /** Resets the list's selected entries, or while none are selected, every one. */
  async resetAllEntriesIn(list: EntryList): Promise<void> {
    await this.#changeEntriesIn(
      list,
      'reset',
      (row) => this.#canBeReset(row),
      (row) => {
        this.#resetRow(row);
      },
    );
  }

  /** Takes the list's selected entries out of the profile, or while none are selected, every one that can be. */
  async takeOutAllIn(list: EntryList): Promise<void> {
    await this.#changeEntriesIn(list, 'taken-out', canBeTakenOut, (row) => {
      this.#entryEdits.takeOut(row);
    });
  }

  /** Puts back the list's selected entries that are out of the profile, or while none are selected, every one. */
  async putAllBackIn(list: EntryList): Promise<void> {
    await this.#changeEntriesIn(list, 'put-back', canBePutBack, (row) => {
      this.#entryEdits.putBack(row);
    });
  }

  async #changeEntriesIn(
    list: EntryList,
    action: BatchDone['action'],
    changes: (row: EntryRow) => boolean,
    change: (row: EntryRow) => void,
  ): Promise<void> {
    const rows = this.#entriesBatchActionsChange(list).filter(changes);
    if (rows.length === 0 || this.saving.value) {
      return;
    }
    this.#holdUndo({ scope: list, action, count: rows.length, hiddenByGitHub: 0 });
    for (const row of rows) {
      change(row);
    }
    await this.#previewChanges();
  }

  /** How many lines of the allowed actions' list GitHub says match nothing, as their checks come back. */
  readonly patternsMatchingNothing = computed(() => {
    const lines = this.#patternLines.value;
    const matchingNothing = this.patterns?.patternsMatchingNothing.value;
    if (lines === undefined || matchingNothing === undefined) {
      return 0;
    }
    return lines.filter((line) => matchingNothing.has(line.trim())).length;
  });

  /** Takes each pattern that GitHub says matches nothing, or refuses, off the allowed actions' list, with Undo. */
  async removePatternsMatchingNothing(): Promise<void> {
    const field = allFields.find((item) => keyOf(item.path) === this.patternsPath);
    const lines = this.#patternLines.value;
    const matchingNothing = this.patterns?.patternsMatchingNothing.value;
    const count = this.patternsMatchingNothing.value;
    if (
      field === undefined ||
      lines === undefined ||
      matchingNothing === undefined ||
      count === 0 ||
      this.saving.value
    ) {
      return;
    }
    this.#holdUndo({ scope: 'patterns', action: 'removed', count, hiddenByGitHub: 0 });
    const edits = new Map(this.#edits.value);
    const typed = new Map(this.#typed.value);
    typed.delete(this.patternsPath);
    this.#changeIn(
      edits,
      field,
      trimmedNonBlank(lines).filter((line) => !matchingNothing.has(line)),
    );
    await this.#replaceChanges(edits, typed);
  }

  /** Brings back every unsaved change, text typed in a setting included, exactly as it was before the last batch action. */
  async undoBatch(): Promise<void> {
    const undo = this.#batchUndo.value;
    if (undo === undefined || this.saving.value) {
      return;
    }
    this.#batchUndo.value = undefined;
    this.#entryEdits.restore(undo.entries);
    this.#secretsToReplace.value = undo.secretsToReplace;
    this.#reusable.value = undo.reusable;
    await this.#replaceChanges(undo.edits, undo.typed);
  }

  forgetBatchUndo(): void {
    this.#batchUndo.value = undefined;
  }

  /** Set before the change, so a change made while its preview runs clears it, as any other change does. */
  #holdUndo(done: BatchDone): void {
    this.#batchUndo.value = {
      done,
      edits: this.#edits.value,
      typed: this.#typed.value,
      entries: this.#entryEdits.snapshot(),
      secretsToReplace: this.#secretsToReplace.value,
      reusable: this.#reusable.value,
    };
  }

  async #replaceChanges(edits: ReadonlyMap<string, SettingEdit>, typed: ReadonlyMap<string, TypedText>): Promise<void> {
    this.#edits.value = edits;
    this.#typed.value = typed;
    await this.#previewChanges();
  }

  async #previewChanges(): Promise<void> {
    this.saveError.value = undefined;
    await this.#previewEdits();
  }

  /**
   * Writes the unsaved changes to the file through `write`, which gives the
   * save its turn among syncs. Saving so they apply finishes the profile's
   * draft with them; saving as a draft keeps them in it and leaves what
   * applies as it is. Only what differs is written, so what the file gained
   * meanwhile stays. A save that fails keeps the changes, with why, and can
   * be tried again.
   */
  async save(write: (work: () => Promise<void>) => Promise<void>, mode: SaveMode = 'applies'): Promise<void> {
    const repair = this.repair.value;
    if (repair !== undefined) {
      if (mode === 'applies' && repair.canSave.value) {
        this.saving.value = true;
        try {
          await repair.save(write);
        } finally {
          this.saving.value = false;
        }
        await this.load();
      }
      return;
    }
    const canSave = mode === 'applies' ? this.canSave : this.canSaveAsDraft;
    if (canSave.value && this.#putTypedSecretNamesOnLists()) {
      await this.#entriesChanged();
    }
    if (!canSave.value) {
      return;
    }
    const definitions = this.reusableDefinitions.value;
    await this.#write(write, this.#edits.value, async (writing) => {
      if (this.#entryEdits.writesOverChange()) {
        throw new Error(
          `An ${everyKindOfEntry('one', 'disjunction')} changed elsewhere since you changed it. Open it to keep yours or reset it.`,
        );
      }
      if (
        mode === 'applies'
          ? this.#entryEdits.someEntryCannotBeSavedToApply.value
          : this.#entryEdits.someChangedEntryCannotBeDraft.value
      ) {
        throw new Error(
          `An ${everyKindOfEntry('one', 'disjunction')} can't be saved as it stands. Open it to see why.`,
        );
      }
      const entries = this.#entryEdits.saving(mode);
      const edits = [...this.#settingWrites(writing, mode, entries.unsets), ...entries.writes];
      const saved =
        definitions.length > 0 && this.#store.saveReusable !== undefined
          ? await this.#store.saveReusable(this.file, edits, definitions)
          : await this.#store.edit(this.file, edits);
      this.#reusable.value = this.#reusable.value.filter(
        (definition) => !definitions.some((saved) => saved.key === definition.key),
      );
      return saved;
    });
  }

  /** What the profile's file would stop managing as a profile for `type`, as the editor names each. */
  ownerLeaving(type: OwnerChoice): string[] {
    return type === 'any' ? [] : (this.#saved.value?.owner_changes?.[type] ?? []).map(describeOwnerChange);
  }

  /**
   * What the new type doesn't have is left not managed, as `ownerLeaving`
   * lists, so the change stops when the file would now leave something else.
   */
  async changeOwnerType(write: (work: () => Promise<void>) => Promise<void>, type: OwnerChoice): Promise<void> {
    if (
      !this.canChangeOwnerType.value ||
      this.ownerTypeFrom.value !== undefined ||
      type === (this.ownerType.value ?? 'any')
    ) {
      return;
    }
    const shown = this.ownerLeaving(type);
    await this.#write(write, new Map(), async () => {
      if (!isDeepEqual(shown, this.ownerLeaving(type))) {
        throw new Error(
          `${basename(this.file)} changed since it was shown. Check what the change leaves not managed, then change the type.`,
        );
      }
      return changeOwnerType(this.file, type === 'any' ? undefined : type);
    });
    // A change made while this one waited, to a setting the new type doesn't have, has no row to show or reset it.
    const owner = this.ownerType.value;
    const kept = new Map([...this.#edits.value].filter(([, edit]) => fits(owner, needOf(edit.path))));
    if (kept.size !== this.#edits.value.size) {
      this.#edits.value = kept;
      await this.#previewEdits();
    }
  }

  /** A change to the references holds over a new text of the file while the text's own references are the same. */
  #carryReferencesChangeOver(current: ResolvedProfile): void {
    const change = this.#edits.value.get('references');
    const saved = this.#saved.value;
    if (
      change !== undefined &&
      change.originalText === saved?.rawText &&
      change.originalText !== current.rawText &&
      isDeepEqual(saved?.references, current.references)
    ) {
      this.#edits.value = new Map([...this.#edits.value, ['references', { ...change, originalText: current.rawText }]]);
    }
  }

  async #readBaseOwner(): Promise<void> {
    const [, ...bases] = this.#saved.value?.chain ?? [];
    // A base that can't be read fails the open profile's own read, so these only ever follow a read that worked.
    const resolved = await Promise.all(bases.map((base) => resolveProfile(base).catch(() => undefined)));
    this.#baseProfileSettingOwnerType.value =
      resolved.find((base) => typeof base?.owner_source === 'string')?.owner_source ?? undefined;
  }

  /** Keeps what the editor doesn't show, such as a draft autolink. */
  async discardDraft(write: (work: () => Promise<void>) => Promise<void>): Promise<void> {
    if (!this.canDiscardDraft.value) {
      return;
    }
    await this.#write(write, new Map(), async () => {
      const edits: ProfileEdit[] = [
        ...allFields.flatMap((field) => {
          const draft = this.#draft(field);
          return draft === undefined || draft === 'unset'
            ? []
            : [{ path: ['drafts', ...field.path], value: undefined }];
        }),
        ...this.#otherDrafts().map(({ path }) => ({ path: ['drafts', ...path], value: undefined })),
        ...this.#unsetWrite(this.#ownUnsets.value.filter((key) => key.includes('/') && !isKeyOfShownEntry(key))),
        ...this.#entryEdits.discards(),
      ];
      return this.#store.edit(this.file, edits);
    });
  }

  /** Writes with `act`, once the file is read again in the write's turn, and settles the changes it wrote. */
  async #write(
    write: (work: () => Promise<void>) => Promise<void>,
    writing: ReadonlyMap<string, SettingEdit>,
    act: (writing: ReadonlyMap<string, SettingEdit>) => Promise<ResolvedProfile>,
  ): Promise<void> {
    this.saving.value = true;
    this.saveError.value = undefined;
    this.#batchUndo.value = undefined;
    this.closePreview();
    this.#settingEditsSaveIsWriting = writing;
    this.#entryEdits.begin();
    let wrote = false;
    let written = writing;
    let textSaveWritesOver: string | undefined;
    const shown = this.#saved.value === undefined ? undefined : comparableOwnDraft(this.#saved.value);
    try {
      await write(async () => {
        // Files that moved while this waited for its turn changed what it writes.
        written = this.#settingEditsSaveIsWriting;
        // The file may have changed since it was read, as by the sync before this turn. An entry is
        // written whole, so one that changed under its change is not written over.
        const current = await this.#store.resolve(this.file);
        const madeOverOtherText = (edit: SettingEdit): boolean =>
          edit.originalText !== undefined && edit.originalText !== current.rawText;
        const outOfDate = [...written].filter(([, edit]) => madeOverOtherText(edit)).map(([key]) => key);
        if (outOfDate.some((key) => key !== 'references')) {
          throw new Error(
            'The profile changed elsewhere. Reset the invalid configuration removals and refresh before trying again.',
          );
        }
        this.#carryReferencesChangeOver(current);
        this.#saved.value = current;
        textSaveWritesOver = current.rawText;
        this.#entryEdits.setSaved(current);
        this.#selectedEntryKeys.value = new Set();
        if (outOfDate.length > 0) {
          const references = this.#edits.value.get('references');
          throw new Error(
            references !== undefined && madeOverOtherText(references)
              ? "The profile's reusable definitions changed elsewhere since you changed them. Reset your changes to see them, then choose again."
              : 'The profile changed elsewhere. Look at it as it is now, then try again.',
          );
        }
        // Every save finishes, adds to, or discards the whole draft, so it acts only on the draft that was shown.
        if (!isDeepEqual(shown, comparableOwnDraft(current))) {
          throw new Error("The profile's draft changed elsewhere. Look at it as it is now, then try again.");
        }
        this.#saved.value = await act(written);
        this.#entryEdits.setSaved(this.#saved.value);
        await this.#readBaseOwner();
        wrote = true;
      });
      // Changes made while the save ran stay unsaved.
      const left = new Map(this.#edits.value);
      for (const [key, edit] of written) {
        if (left.get(key) === edit) {
          left.delete(key);
        }
      }
      const references = left.get('references');
      if (references !== undefined && references.originalText === textSaveWritesOver) {
        // Chosen while the save ran, so over the references it wrote.
        left.set('references', { ...references, originalText: this.#saved.value?.rawText });
      }
      this.#edits.value = left;
    } catch (error) {
      // A setting changed back, while the save ran, to what the save was writing lost its
      // edit as no change. The save wrote nothing, so that edit stands again.
      const kept = new Map(written);
      for (const [key, edit] of this.#edits.value) {
        const field = written.has(key) ? allFields.find((item) => keyOf(item.path) === key) : undefined;
        // One put back, while the save ran, to what the file still has is no change either.
        if (field !== undefined && isDeepEqual(edit.value, this.#valueRowStartsFrom(field))) {
          kept.delete(key);
        } else {
          kept.set(key, edit);
        }
      }
      this.#edits.value = kept;
      this.saveError.value = reasonOf(error, this.file);
    } finally {
      this.#entryEdits.saved(wrote);
      this.#settingEditsSaveIsWriting = new Map();
      this.saving.value = false;
    }
    await this.#previewEdits();
    this.#findAgain();
  }

  #draft(field: SettingField): SettingDraft | undefined {
    const saved = this.#saved.value;
    if (saved === undefined) {
      return undefined;
    }
    if (saved.sources.drafts[sectionOf(field)][field.key] === saved.chain[0]) {
      const value = getIn(saved.drafts, field.path);
      return value === undefined ? undefined : { value };
    }
    // Only a setting this file sets can stop being set in it.
    return this.#applied(field) !== undefined && this.#ownUnsets.value.includes(keyOf(field.path))
      ? 'unset'
      : undefined;
  }

  #valueRowStartsFrom(field: SettingField): unknown {
    const draft = this.#draft(field);
    return draft === undefined ? this.#applied(field) : draft === 'unset' ? undefined : draft.value;
  }

  /**
   * This profile's own draft settings the editor has no row for and still
   * finishes and discards: a custom property, and any setting the tabs
   * leave to the profile's file. A draft of a key no section has is not one.
   */
  #otherDrafts(): SettingEdit[] {
    const saved = this.#saved.value;
    if (saved === undefined) {
      return [];
    }
    const rows = new Set(allFields.map((field) => keyOf(field.path)));
    return draftSections.flatMap((section) =>
      Object.entries(saved.sources.drafts[section])
        .filter(([, file]) => file === saved.chain[0])
        .map(([key]) => [section, ...(section === 'custom_properties' ? [key] : key.split('.'))])
        .filter((path) => !rows.has(keyOf(path)) && settingPath(path) === 'setting')
        .map((path) => ({ path, value: getIn(saved.drafts, path) })),
    );
  }

  /** The edit that makes the file's `drafts.unset` hold `keys`, or none when it already does. */
  #unsetWrite(keys: readonly string[]): SettingEdit[] {
    return isDeepEqual(keys, this.#ownUnsets.value)
      ? []
      : [{ path: ['drafts', 'unset'], value: keys.length === 0 ? undefined : keys }];
  }

  /**
   * What a save writes for the settings: each one that has a change or a
   * draft as it ends. Saving so they apply writes what differs from what
   * applies and takes the draft out. Saving as a draft writes what differs
   * under `drafts`, lists what stops being set in `drafts.unset` with
   * `entryUnsets`, and leaves what applies as it is.
   */
  #settingWrites(
    edits: ReadonlyMap<string, SettingEdit>,
    mode: SaveMode,
    entryUnsets: readonly string[],
  ): SettingEdit[] {
    const writes: SettingEdit[] = [];
    const unsets: string[] = [];
    const rows = new Set(allFields.map((field) => keyOf(field.path)));
    writes.push(...[...edits].filter(([key]) => !rows.has(key)).map(([, edit]) => edit));
    for (const field of allFields) {
      const key = keyOf(field.path);
      const edit = edits.get(key);
      const draft = this.#draft(field);
      if (edit === undefined && draft === undefined) {
        continue;
      }
      const applied = this.#applied(field);
      const final = edit === undefined ? this.#valueRowStartsFrom(field) : edit.value;
      const differs = !isDeepEqual(final, applied);
      const drafted = draft !== undefined && draft !== 'unset';
      if (mode === 'applies') {
        if (differs) {
          writes.push({ path: field.path, value: final });
        }
        if (drafted) {
          writes.push({ path: ['drafts', ...field.path], value: undefined });
        }
      } else if (final !== undefined && differs) {
        if (!drafted || !isDeepEqual(draft.value, final)) {
          writes.push({ path: ['drafts', ...field.path], value: final });
        }
      } else {
        if (drafted) {
          writes.push({ path: ['drafts', ...field.path], value: undefined });
        }
        if (differs) {
          unsets.push(key);
        }
      }
    }
    // A key no row stands for: an autolink's stays either way, and a custom property's until the draft is finished.
    const others = this.#ownUnsets.value.filter((key) => !isKeyOfShownEntry(key) && !rows.has(key));
    if (mode === 'applies') {
      for (const draft of this.#otherDrafts()) {
        if (!edits.has(keyOf(draft.path))) {
          writes.push(draft);
        }
        writes.push({ path: ['drafts', ...draft.path], value: undefined });
      }
      for (const key of others.filter((other) => !other.includes('/'))) {
        writes.push({ path: key.split('.'), value: undefined });
      }
      return [...writes, ...this.#unsetWrite(others.filter((key) => key.includes('/')))];
    }
    return [...writes, ...this.#unsetWrite([...others, ...unsets, ...entryUnsets])];
  }

  async #change(field: SettingField, value: unknown): Promise<void> {
    const edits = new Map(this.#edits.value);
    this.#changeIn(edits, field, value);
    this.#edits.value = edits;
    this.saveError.value = undefined;
    await this.#previewEdits();
  }

  /** While a save is writing a change to the setting, putting it back is itself a change, to what it was. */
  #resetIn(edits: Map<string, SettingEdit>, field: SettingField): void {
    if (this.#settingEditsSaveIsWriting.has(keyOf(field.path))) {
      this.#changeIn(edits, field, this.#valueRowStartsFrom(field));
    } else {
      edits.delete(keyOf(field.path));
      this.#putBackWhatNothingTakesOut(edits, field.section);
    }
  }

  /**
   * A setting that stands alone takes the rest of its section out, and the
   * other way around. Where nothing does any longer, what GitHub has is there again.
   */
  #putBackWhatNothingTakesOut(edits: Map<string, SettingEdit>, section: string): void {
    if (!this.startsFromGitHub) {
      return;
    }
    const fields = fieldsOf(section);
    for (const alone of [true, false]) {
      const isSomeOtherSet = fields.some(
        (field) => field.excludesOtherSettingsInSection !== alone && edits.get(keyOf(field.path))?.value !== undefined,
      );
      for (const field of isSomeOtherSet
        ? []
        : fields.filter((item) => item.excludesOtherSettingsInSection === alone)) {
        if (edits.get(keyOf(field.path))?.value === undefined) {
          edits.delete(keyOf(field.path));
        }
      }
    }
  }

  #changeIn(edits: Map<string, SettingEdit>, field: SettingField, value: unknown): void {
    const change = (target: SettingField, next: unknown): void => {
      const key = keyOf(target.path);
      // A change back to what the file has, or will have once a save under way ends, is no change.
      const writing = this.#settingEditsSaveIsWriting.get(key);
      if (isDeepEqual(next, writing === undefined ? this.#valueRowStartsFrom(target) : writing.value)) {
        edits.delete(key);
      } else {
        edits.set(key, { path: target.path, value: next });
      }
    };
    change(field, value);
    if (value !== undefined) {
      // A setting that stands alone and the rest of its section take each other out.
      for (const other of fieldsOf(field.section)) {
        if (
          other !== field &&
          (field.excludesOtherSettingsInSection || other.excludesOtherSettingsInSection) &&
          this.#valueOf(other, edits) !== undefined
        ) {
          change(other, undefined);
        }
      }
    }
    this.#putBackWhatNothingTakesOut(edits, field.section);
  }

  /** What a profile for any owner already sets on repositories whose owner lacks it still shows, since an apply includes it. */
  #offers(need: OwnerNeed | undefined, isAlreadySet = false): boolean {
    return fits(this.ownerType.value, need) && (isAlreadySet || fits(this.#ownerTypeOfRepositories.value, need));
  }

  #offersSetting(field: SettingField, edits: ReadonlyMap<string, SettingEdit> = this.#edits.value): boolean {
    return this.#offers(needOf(field.path), edits.has(keyOf(field.path)) || this.#valueOf(field, edits) !== undefined);
  }

  /** The group's settings that the owner has, those GitHub hides for a value above them included. */
  #fieldsOffered(group: SettingGroup): readonly SettingField[] {
    return group.fields.filter((field) => this.#offersSetting(field));
  }

  /** Those whose value comes from this profile's own file, its draft, or an unsaved change, and not from a base profile. */
  #namedHereAmong(
    fields: readonly SettingField[],
    edits: ReadonlyMap<string, SettingEdit> = this.#edits.value,
  ): readonly SettingField[] {
    return fields.filter((field) => {
      const edit = edits.get(keyOf(field.path));
      const own = edit === undefined ? this.#valueRowStartsFrom(field) : edit.value;
      return own !== undefined;
    });
  }

  /**
   * Those with a value. A profile's save removes the settings a value turns
   * off only from its own file, so there only its own count; an apply skips
   * any with a value, from the profile or its edits.
   */
  #withValueAmong(fields: readonly SettingField[], edits: ReadonlyMap<string, SettingEdit>): readonly SettingField[] {
    return this.canHoldDrafts
      ? this.#namedHereAmong(fields, edits)
      : fields.filter((field) => this.#valueOf(field, edits) !== undefined);
  }

  /** The settings with a value that `field`'s value turns off on GitHub. */
  #settingsTurnedOffBy(field: SettingField, edits: ReadonlyMap<string, SettingEdit>): readonly SettingField[] {
    return this.#withValueAmong(
      fieldsOf(field.section).filter(
        (other) => this.#offersSetting(other, edits) && this.#turnedOffOnGitHub(other, edits)?.field === field,
      ),
      edits,
    );
  }

  #settingsNewlyTurnedOffBy(
    field: SettingField,
    value: unknown,
    edits: ReadonlyMap<string, SettingEdit>,
  ): readonly SettingField[] {
    const after = new Map(edits);
    this.#changeIn(after, field, value);
    // What has a value is judged before the change, which may itself stop naming a setting it turns off.
    // One that another setting already turns off goes at a save whatever this one's value.
    return this.#withValueAmong(fieldsOf(field.section), edits).filter(
      (other) =>
        this.#turnedOffOnGitHub(other, edits) === undefined &&
        this.#offersSetting(other, edits) &&
        this.#turnedOffOnGitHub(other, after)?.field === field,
    );
  }

  #batchOfFields(fields: readonly SettingField[]): GroupBatch {
    if (this.#saved.value === undefined) {
      return { namedHere: 0, namedHereThatGitHubHides: 0, unsaved: 0 };
    }
    const named = this.startsFromGitHub ? [] : this.#namedHereAmong(fields);
    return {
      namedHere: named.length,
      namedHereThatGitHubHides: named.filter((field) => this.#turnedOffOnGitHub(field)?.hidden === true).length,
      unsaved: fields.filter(
        (field) => this.#edits.value.has(keyOf(field.path)) || this.#typed.value.has(keyOf(field.path)),
      ).length,
    };
  }

  #forget(field: SettingField): void {
    if (this.#typed.value.has(keyOf(field.path))) {
      const typed = new Map(this.#typed.value);
      typed.delete(keyOf(field.path));
      this.#typed.value = typed;
    }
  }

  /** What the open file itself sets for a setting so it applies, as saved; undefined when a base sets it or nothing does. */
  #applied(field: SettingField): unknown {
    const saved = this.#saved.value;
    const source = saved?.sources[sectionOf(field)][field.key];
    return saved !== undefined && source === saved.chain[0] ? getIn(saved.profile, field.path) : undefined;
  }

  /**
   * What applies for a setting with these edits: the edit's value, or for a
   * setting with no edit, or one an edit stops setting here, what the
   * previewed profile has, which is the saved one while a preview is refused.
   */
  #valueOf(field: SettingField, edits: ReadonlyMap<string, SettingEdit>): unknown {
    const edit = edits.get(keyOf(field.path));
    const final = edit === undefined ? this.#valueRowStartsFrom(field) : edit.value;
    // A null is a value, which clears the setting on GitHub; only no value here falls through.
    return final === undefined
      ? getIn((this.#profileAsSaveWouldLeaveIt.value ?? this.#saved.value)?.profile, field.path)
      : final;
  }

  async #entriesChanged(): Promise<void> {
    this.#batchUndo.value = undefined;
    await this.#previewChanges();
  }

  /** Every change, save, and fresh read comes through here: each previews what a save would give, and what follows from it. */
  async #previewEdits(): Promise<void> {
    await this.#previewSave();
    // The list is followed as it is typed, and only while GitHub would show it.
    this.patterns?.follow(this.#patternLines.value);
  }

  async #previewSave(): Promise<void> {
    // Each leaves an open preview of a save out of date.
    this.closePreview();
    const turn = (this.#latestPreviewNumber += 1);
    // An entry that can't be saved as it stands, such as one with no name, is held back before the engine sees it.
    const edits =
      this.#saved.value === undefined
        ? []
        : [...this.#settingWrites(this.#edits.value, 'applies', []), ...this.#entryEdits.writes()];
    if (edits.length === 0) {
      this.#profileAsSaveWouldLeaveIt.value = undefined;
      this.unsavedChangesProblem.value = undefined;
      this.configurationProblems.value = this.#saved.value?.problems ?? [];
      return;
    }
    try {
      const { after } = await this.#store.preview(this.file, edits);
      if (turn === this.#latestPreviewNumber) {
        this.#profileAsSaveWouldLeaveIt.value = after;
        this.unsavedChangesProblem.value = undefined;
        this.configurationProblems.value = [];
      }
    } catch (error) {
      if (turn === this.#latestPreviewNumber) {
        // No profile to show but the saved one, with each edit laid over its own setting.
        this.#profileAsSaveWouldLeaveIt.value = undefined;
        this.configurationProblems.value =
          error instanceof ProfileError
            ? error.problems.map((problem) => {
                const [list, index, ...rest] = problem.path;
                if (
                  problem.file !== this.file ||
                  typeof index !== 'number' ||
                  !listSections.some((known) => known === list)
                ) {
                  return problem;
                }
                const removed = edits
                  .flatMap((edit): number[] => {
                    if ('list' in edit) {
                      return edit.list === list && edit.entry === undefined && edit.index !== undefined
                        ? [edit.index]
                        : [];
                    }
                    return edit.path[0] === list &&
                      edit.path.length === 2 &&
                      edit.value === undefined &&
                      /^\d+$/u.test(edit.path[1] ?? '')
                      ? [Number(edit.path[1])]
                      : [];
                  })
                  .sort((a, b) => a - b);
                let original = index;
                for (const at of removed) {
                  if (at <= original) {
                    original += 1;
                  }
                }
                return { ...problem, path: [list ?? '', original, ...rest] };
              })
            : [];
        this.unsavedChangesProblem.value = reasonOf(error, this.file);
      }
    }
  }

  /** The highest setting above `field` whose value hides it or greys it out on GitHub, a hiding one first. */
  #turnedOffOnGitHub(
    field: SettingField,
    edits: ReadonlyMap<string, SettingEdit> = this.#edits.value,
  ): TurnedOffOnGitHub | undefined {
    const condition = field.dependsOn;
    const above = fieldsOf(field.section).find((item) => item.key === condition?.otherSettingKeyInSameSection);
    if (condition === undefined || above === undefined) {
      return undefined;
    }
    const aboveTurnedOff = this.#turnedOffOnGitHub(above, edits);
    if (aboveTurnedOff?.hidden === true) {
      return aboveTurnedOff;
    }
    const aboveValue = this.#valueOf(above, edits);
    const own =
      aboveValue !== undefined && condition.values.some((item) => isDeepEqual(item, aboveValue))
        ? { field: above, value: aboveValue, hidden: condition.hiddenRatherThanGreyedOut }
        : undefined;
    return own?.hidden === true ? own : (aboveTurnedOff ?? own);
  }

  #rows(group: SettingGroup): SettingRow[] {
    const shown = this.#profileAsSaveWouldLeaveIt.value ?? this.#saved.value;
    if (shown === undefined) {
      return [];
    }
    const edits = this.#edits.value;
    const section = fieldsOf(group.fields[0]?.section ?? '');
    const installation = this.#installation.value;
    const choice = this.choiceToConfirm.value;
    return (
      group.fields
        // What the owner doesn't have is left out, settings and choices, so it is never part of a save.
        .filter(
          (field) =>
            keyOf(field.path) !== addedPatternsPath ||
            this.ownSettingsOf !== undefined ||
            this.#valueOf(field, edits) !== undefined,
        )
        .filter(
          (field) =>
            this.#configurationProblemFor(field) !== undefined ||
            (this.#offersSetting(field) &&
              this.#turnedOffOnGitHub(field)?.hidden !== true &&
              !this.#hasNothingToTakeOut(field)),
        )
        .map((field) => {
          const turnedOff = this.#turnedOffOnGitHub(field);
          const key = keyOf(field.path);
          const source = shown.sources[sectionOf(field)][field.key];
          const typed = this.#typed.value.get(key);
          const need = needOf(field.path);
          const value = this.#valueOf(field, edits);
          const applied = getIn(this.#saved.value?.profile, field.path);
          return {
            field,
            optionsOffered: field.options.filter((option) =>
              this.#offers(
                needOf(field.path, option.value),
                isDeepEqual(option.value, value) || isDeepEqual(option.value, applied),
              ),
            ),
            ownerTag:
              need === 'enterprise'
                ? ('Enterprise Cloud' as const)
                : need === 'organization' &&
                    this.ownerType.value === undefined &&
                    this.#ownerTypeOfRepositories.value !== 'organization'
                  ? ('Organizations' as const)
                  : undefined,
            value,
            source: source === undefined ? undefined : source === shown.chain[0] ? 'here' : basename(source),
            unsaved: edits.has(key),
            savedDraftHasSetting: this.#draft(field) !== undefined,
            valueShownIsFromDraft: !edits.has(key) && this.#draft(field) !== undefined,
            applied,
            greyedOutOnGitHubWhile:
              turnedOff === undefined ? undefined : { field: turnedOff.field, value: turnedOff.value },
            textBeingTyped: typed?.text,
            typedTextProblem: typed?.problem ?? this.#configurationProblemFor(field),
            hiddenWithTextThatCannotBeSaved: section.filter(
              (other) =>
                this.#turnedOffOnGitHub(other)?.field === field &&
                this.#typed.value.get(keyOf(other.path))?.problem !== undefined,
            ),
            turnsOff: this.startsFromGitHub ? [] : this.#settingsTurnedOffBy(field, edits),
            choiceToConfirm: choice?.field === field ? choice : undefined,
            turnedOffByChoiceToConfirm: choice?.turnsOff.includes(field) === true,
            missingPermissions:
              installation === undefined
                ? []
                : permissionsMissingForProfilePart(installation, field.section, field.key.split('.')[0]),
            missingPermissionsItsGroupAndSectionDoNotName: [],
            reasonNotRead: applied === undefined ? this.#reasonSettingNotRead(field) : undefined,
          };
        })
    );
  }

  /** As for a Pages site that GitHub doesn't have. */
  #hasNothingToTakeOut(field: SettingField): boolean {
    return (
      this.startsFromGitHub &&
      field.excludesOtherSettingsInSection &&
      getIn(this.#saved.value?.profile, field.path) !== undefined
    );
  }

  #settingNotRead(field: SettingField): Warning | undefined {
    return this.notRead.value.find(
      (warning) =>
        warning.section === field.section &&
        (warning.key === undefined ||
          `${field.key}.`.startsWith(`${[warning.key, warning.field].filter(Boolean).join('.')}.`)),
    );
  }

  /** What GitHub reports only while another setting is on can still be changed, together with that one. */
  #reasonSettingNotRead(field: SettingField): string | undefined {
    const warning = this.#settingNotRead(field);
    return warning?.cause === 'not_applicable' ? undefined : warning?.message;
  }

  whyNotReported(field: SettingField): string | undefined {
    const warning = this.#settingNotRead(field);
    return warning?.cause === 'not_applicable' ? warning.message : undefined;
  }

  listCannotBeChanged(list: EntryList): boolean {
    return this.entryListMissingPermissions.value[list].length > 0 || this.reasonListNotRead(list) !== undefined;
  }

  /** Why the whole list couldn't be read, which leaves nothing in it to change. */
  reasonListNotRead(list: EntryList): string | undefined {
    return this.notRead.value.find(
      (warning) => warning.section === list && warning.key === undefined && warning.cause !== 'unloadable',
    )?.message;
  }

  /** What the list leaves out, or leaves out of an entry, with why: all of it where the warning names no entry. */
  notReadIn(list: EntryList, entryName?: string): readonly Warning[] {
    return this.notRead.value.filter(
      (warning) =>
        warning.section === list &&
        (entryName === undefined
          ? warning.field === undefined
          : warning.field !== undefined && warning.key === entryName),
    );
  }

  #problemMatchesField(problem: ConfigurationProblem, field: SettingField): boolean {
    return problem.path.length >= field.path.length && field.path.every((part, index) => part === problem.path[index]);
  }

  #configurationProblemFor(field: SettingField): string | undefined {
    const problem = this.configurationProblems.value.find((problem) => this.#problemMatchesField(problem, field));
    return problem === undefined
      ? undefined
      : problem.file === this.file
        ? problem.message
        : `${problem.message} Open ${basename(problem.file)} to correct it.`;
  }
}
