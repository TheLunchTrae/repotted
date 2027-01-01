import { type OneTimeChanges, secretsDeletedFrom } from '../plan/one-time.js';
import type { SecretPlace } from '../plan/sections/secrets.js';
import { ProfileError } from '../profiles/profile-error.js';
import type { EntryEdit, ProfileEdit } from '../profiles/profile.js';
import {
  entryName,
  listSectionEntries,
  type NamedEntry,
  type Profile,
  variableOrSecretKey,
} from '../profiles/schema.js';
import { isDeepEqual } from '../shared/equal.js';
import { getIn, isRecord } from '../shared/records.js';

/**
 * On a variable of an environment whose name was changed, the name it has on
 * GitHub. An environment is edited whole, so nothing else tells a new name
 * from one variable in place of another.
 */
export const previousNameKey = 'previous_name';

export interface OneTimeEdits {
  /** As `createStagedApply` takes them. */
  readonly settings: Readonly<Record<string, unknown>>;
  readonly oneTime: OneTimeChanges;
}

type Rename = NonNullable<OneTimeChanges['renames']>[number];

interface Collected {
  readonly settings: Record<string, unknown>;
  readonly renames: Rename[];
  readonly deletedSecrets: NonNullable<OneTimeChanges['deleted_secrets']>;
}

function setIn(root: Record<string, unknown>, [key, ...rest]: readonly string[], value: unknown): void {
  if (key === undefined) {
    return;
  }
  if (rest.length === 0) {
    root[key] = value;
    return;
  }
  const child = root[key];
  const inner = isRecord(child) ? child : {};
  root[key] = inner;
  setIn(inner, rest, value);
}

function withoutPreviousName({ [previousNameKey]: _previous, ...entry }: NamedEntry): NamedEntry {
  return entry;
}

function entriesOf(holder: NamedEntry | undefined, list: string): readonly NamedEntry[] {
  const entries = holder?.[list];
  return Array.isArray(entries) ? entries.filter(isRecord) : [];
}

function addTo(holder: Record<string, unknown>, list: string, entry: NamedEntry): void {
  holder[list] = [...entriesOf(holder, list), entry];
}

function named(list: EntryEdit['list'], entries: readonly NamedEntry[], name: string): NamedEntry | undefined {
  const { key } = listSectionEntries[list];
  return entries.find((entry) => key(entryName(list, entry)) === key(name));
}

/** What each entry that is edited is called on GitHub and in the apply: one that is new has no `from`, and one that goes no `to`. */
interface NamesOfEdit {
  readonly from: string | undefined;
  readonly to: string | undefined;
}

/**
 * A name that one entry gives up and another takes would leave it to the order
 * of the writes which of the two has it, so the first has to be applied first.
 * One that another entry keeps would change that entry instead.
 */
function refuseNamesTakenFromOthers(
  list: EntryEdit['list'],
  existing: readonly NamedEntry[],
  edits: readonly NamesOfEdit[],
): void {
  const { key, noun } = listSectionEntries[list];
  const edited = new Set(edits.flatMap(({ from }) => (from === undefined ? [] : [key(from)])));
  const taken = new Set(
    existing.map((entry) => key(entryName(list, entry))).filter((existingName) => !edited.has(existingName)),
  );
  const givenUp = new Map(
    edits.flatMap(({ from, to }) =>
      from === undefined || (to !== undefined && key(from) === key(to))
        ? []
        : [[key(from), to === undefined ? 'deletes' : 'renames'] as const],
    ),
  );
  for (const to of edits.flatMap((edit) => edit.to ?? [])) {
    if (taken.has(key(to))) {
      throw new ProfileError(`Another ${noun} is already named "${to}"`);
    }
    taken.add(key(to));
    const how = givenUp.get(key(to));
    if (how !== undefined) {
      throw new ProfileError(
        `This apply ${how} ${noun} "${to}", so nothing else can have that name until it is applied`,
      );
    }
  }
}

/** What the entry sets that the one there is doesn't have yet. What it no longer sets stays as it is on GitHub. */
function changedFields(entry: NamedEntry, existing: NamedEntry): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entry).filter(([field, value]) => field !== 'name' && !isDeepEqual(value, existing[field])),
  );
}

/** Without a target a ruleset covers nothing, which its entry says by leaving the whole condition out. */
function withTargetsTakenOut(list: EntryEdit['list'], entry: NamedEntry, existing: NamedEntry): NamedEntry {
  const refName = (holder: NamedEntry): unknown => getIn(holder, ['conditions', 'ref_name']);
  return list !== 'rulesets' || refName(existing) === undefined || refName(entry) !== undefined
    ? entry
    : {
        ...entry,
        conditions: {
          ...(isRecord(entry['conditions']) ? entry['conditions'] : {}),
          ref_name: { include: [], exclude: [] },
        },
      };
}

function variableChanges(
  entry: NamedEntry,
  existing: NamedEntry | undefined,
  environment: string,
  renames: Rename[],
): readonly NamedEntry[] {
  const before = entriesOf(existing, 'variables');
  const kept = new Set<NamedEntry>();
  const names: NamesOfEdit[] = [];
  const changes = entriesOf(entry, 'variables').flatMap((variable): readonly NamedEntry[] => {
    const previous = variable[previousNameKey];
    const was = named('variables', before, typeof previous === 'string' ? previous : entryName('variables', variable));
    const wanted = withoutPreviousName(variable);
    const to = entryName('variables', wanted);
    if (was === undefined) {
      names.push({ from: undefined, to });
      return [wanted];
    }
    kept.add(was);
    const from = entryName('variables', was);
    names.push({ from, to });
    const { key } = listSectionEntries.variables;
    if (key(from) !== key(to)) {
      renames.push({ section: 'variables', environment, from, to });
      return [wanted];
    }
    return isDeepEqual(was['value'], wanted['value']) ? [] : [wanted];
  });
  const gone = before.filter((variable) => !kept.has(variable));
  refuseNamesTakenFromOthers('variables', before, [
    ...names,
    ...gone.map((variable) => ({ from: entryName('variables', variable), to: undefined })),
  ]);
  return [...changes, ...gone.map((variable) => ({ name: entryName('variables', variable), absent: true }))];
}

function addEnvironment(entry: NamedEntry, existing: NamedEntry | undefined, collected: Collected): void {
  const name = entryName('environments', entry);
  const { variables: _variables, secrets: _secrets, ...own } = entry;
  const variables = variableChanges(
    entry,
    existing,
    existing === undefined ? name : entryName('environments', existing),
    collected.renames,
  );
  const before = entriesOf(existing, 'secrets');
  const secrets = entriesOf(entry, 'secrets');
  const isListedIn = (list: readonly NamedEntry[], secret: NamedEntry): boolean =>
    named('secrets', list, entryName('secrets', secret)) !== undefined;
  const added = secrets.filter((secret) => !isListedIn(before, secret));
  for (const secret of before.filter((item) => !isListedIn(secrets, item))) {
    collected.deletedSecrets.push({ name: entryName('secrets', secret), environment: name });
  }
  const changed = existing === undefined ? own : changedFields(own, existing);
  // GitHub takes name patterns only with the policy that they apply under.
  if (changed['branch_policies'] !== undefined) {
    changed['deployment_branch_policy'] = own['deployment_branch_policy'];
  } else if (changed['deployment_branch_policy'] !== undefined && own['branch_policies'] !== undefined) {
    changed['branch_policies'] = own['branch_policies'];
  }
  const wanted = {
    name,
    ...changed,
    ...(variables.length === 0 ? {} : { variables }),
    ...(added.length === 0 ? {} : { secrets: added }),
  };
  if (existing === undefined || Object.keys(wanted).length > 1) {
    addTo(collected.settings, 'environments', wanted);
  }
}

function addEntry({ list, name: before, entry: edited }: EntryEdit, existing: Profile, collected: Collected): void {
  const { key, noun } = listSectionEntries[list];
  const was = named(list, existing[list] ?? [], before);
  const entry = edited === undefined || edited['absent'] === true ? undefined : withoutPreviousName(edited);
  if (entry === undefined) {
    if (was === undefined) {
      return;
    }
    const name = entryName(list, was);
    if (list === 'secrets') {
      collected.deletedSecrets.push({ name });
    } else {
      addTo(collected.settings, list, { name, absent: true });
    }
    return;
  }
  const name = entryName(list, entry);
  if (list === 'environments') {
    if (was !== undefined && key(before) !== key(name)) {
      throw new ProfileError(`GitHub can't rename an ${noun}, so add "${name}" and delete "${before}" instead`);
    }
    addEnvironment(entry, was, collected);
    return;
  }
  if (was === undefined) {
    addTo(collected.settings, list, entry);
    return;
  }
  const from = entryName(list, was);
  const isRenamed = key(from) !== key(name);
  if (list === 'secrets') {
    if (isRenamed) {
      throw new ProfileError(`GitHub can't rename a ${noun}, so add one with its value and delete the other instead`);
    }
    return;
  }
  // A variable is its value, so one that changes at all is written whole.
  const changed =
    list === 'variables' ? { value: entry['value'] } : changedFields(withTargetsTakenOut(list, entry, was), was);
  const changesItself = Object.keys(changed).some((field) => !isDeepEqual(changed[field], was[field]));
  // GitHub keeps the case of a label's name, and variables in uppercase.
  if (!changesItself && !isRenamed && (list !== 'labels' || from === name)) {
    return;
  }
  if (isRenamed && list === 'labels') {
    addTo(collected.settings, list, { name, ...changed, renamed_from: [from] });
    return;
  }
  if (isRenamed && list !== 'labels') {
    collected.renames.push({ section: list, from, to: name });
  }
  addTo(collected.settings, list, { name, ...changed });
}

function addSecretToSet({ name, environment }: SecretPlace, collected: Collected): void {
  const isIn = (holder: NamedEntry): boolean => named('secrets', entriesOf(holder, 'secrets'), name) !== undefined;
  const isDeleted = secretsDeletedFrom({ deleted_secrets: collected.deletedSecrets }, environment).some(
    (deleted) => variableOrSecretKey(deleted.name) === variableOrSecretKey(name),
  );
  if (isDeleted) {
    return;
  }
  if (environment === undefined) {
    if (!isIn(collected.settings)) {
      addTo(collected.settings, 'secrets', { name });
    }
    return;
  }
  const environments = entriesOf(collected.settings, 'environments');
  const holder = named('environments', environments, environment);
  if (holder === undefined) {
    addTo(collected.settings, 'environments', { name: environment, secrets: [{ name }] });
  } else if (holder['absent'] !== true && !isIn(holder)) {
    addTo(holder, 'secrets', { name });
  }
}

/**
 * What edits over everything a repository has change, and nothing else: what
 * was loaded and left alone is in none of it, so it is never written back. An
 * edit that stops setting something says nothing about the repository, and is
 * no change either. `replacedSecrets` are to get a new value.
 */
export function oneTimeEdits(
  existing: Profile,
  edits: readonly ProfileEdit[],
  replacedSecrets: readonly SecretPlace[] = [],
): OneTimeEdits {
  const collected: Collected = { settings: {}, renames: [], deletedSecrets: [] };
  for (const list of new Set(edits.flatMap((edit) => ('list' in edit ? [edit.list] : [])))) {
    refuseNamesTakenFromOthers(
      list,
      existing[list] ?? [],
      edits.flatMap((edit) => {
        if (!('list' in edit) || edit.list !== list) {
          return [];
        }
        const was = named(list, existing[list] ?? [], edit.name);
        return [
          {
            from: was === undefined ? undefined : entryName(list, was),
            to: edit.entry === undefined || edit.entry['absent'] === true ? undefined : entryName(list, edit.entry),
          },
        ];
      }),
    );
  }
  for (const edit of edits) {
    if ('list' in edit) {
      addEntry(edit, existing, collected);
    } else if (edit.value !== undefined && !isDeepEqual(edit.value, getIn(existing, edit.path))) {
      setIn(collected.settings, edit.path, edit.value);
    }
  }
  for (const secret of replacedSecrets) {
    addSecretToSet(secret, collected);
  }
  const { settings, renames, deletedSecrets } = collected;
  return {
    settings,
    oneTime: {
      ...(renames.length === 0 ? {} : { renames }),
      ...(deletedSecrets.length === 0 ? {} : { deleted_secrets: deletedSecrets }),
    },
  };
}
