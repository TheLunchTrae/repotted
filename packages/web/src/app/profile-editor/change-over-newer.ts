import { isDeepEqual, previousNameKey, variableOrSecretKey } from '@repotted/core';

import { type Entry, hexColor, isEntry } from './entry-forms.js';

/** The keys that tell one item of a list from another, where the rest of it is what it sets. */
const identifyingKeys = ['name', 'type', 'actor_type', 'actor_id', 'id', 'context', 'tool', 'path'];

/** Lists that an entry leaves out while they are empty. */
const listsLeftOutWhileEmpty: ReadonlySet<string> = new Set(['variables', 'secrets']);

interface Versions<Value = unknown> {
  /** What the change was made on. */
  readonly before: Value;
  readonly changed: Value;
  /** What there is by now. */
  readonly now: Value;
}

type ItemsById = ReadonlyMap<string, unknown>;

function mapItems(list: unknown, change: (item: Entry) => Entry): unknown {
  return Array.isArray(list) ? list.map((item: unknown) => (isEntry(item) ? change(item) : item)) : list;
}

function trimmed(name: unknown): unknown {
  return typeof name === 'string' ? name.trim() : name;
}

function asSecretOrVariable(item: Entry): Entry {
  return typeof item['name'] === 'string' ? { ...item, name: variableOrSecretKey(item['name'].trim()) } : item;
}

/** An entry as GitHub answers with it once it is written, so that what an apply wrote is no change to what was typed. */
function asGitHubHasIt(entry: Entry): Entry {
  const { variables, secrets, branch_policies: policies } = entry;
  const color = hexColor(entry);
  return {
    ...entry,
    name: trimmed(entry['name']),
    ...(color === undefined ? {} : { color }),
    ...(variables === undefined ? {} : { variables: mapItems(variables, asSecretOrVariable) }),
    ...(secrets === undefined ? {} : { secrets: mapItems(secrets, asSecretOrVariable) }),
    ...(policies === undefined
      ? {}
      : { branch_policies: mapItems(policies, (policy) => ({ ...policy, type: policy['type'] ?? 'branch' })) }),
  };
}

function takesPatterns({ deployment_branch_policy: policy }: Entry): boolean {
  return isEntry(policy) && policy['custom_branch_policies'] === true;
}

/** GitHub takes name patterns only with the policy that they apply under, so the two go as the change has them. */
function withPolicyOfItsPatterns(entry: Entry, changed: Entry): Entry {
  if (entry['branch_policies'] === undefined || takesPatterns(entry)) {
    return entry;
  }
  const { branch_policies: _patterns, ...withoutPatterns } = entry;
  return takesPatterns(changed)
    ? { ...entry, deployment_branch_policy: changed['deployment_branch_policy'] }
    : withoutPatterns;
}

function identifiedBy(item: unknown): string {
  const known = isEntry(item) ? identifyingKeys.filter((key) => key in item) : [];
  return JSON.stringify(known.length === 0 || !isEntry(item) ? item : known.map((key) => [key, item[key]]));
}

/** An item that is renamed goes by the name it had before, on GitHub too once the rename is done there. */
function itemsById({ before, changed, now }: Versions<readonly unknown[]>): Versions<ItemsById> {
  const namesNow = new Set(now.filter(isEntry).map(({ name }) => name));
  const previousNames = new Map(
    changed
      .filter(isEntry)
      .filter((item) => item[previousNameKey] !== undefined && !namesNow.has(item[previousNameKey]))
      .map((item) => [item['name'], item[previousNameKey]]),
  );
  const keyed = (list: readonly unknown[]): readonly (readonly [string, unknown])[] =>
    list.map((item) => [
      identifiedBy(
        isEntry(item) && 'name' in item
          ? { ...item, name: item[previousNameKey] ?? previousNames.get(item['name']) ?? item['name'] }
          : item,
      ),
      item,
    ]);
  const isEachItsOwn = [before, changed, now].every((list) => new Map(keyed(list)).size === list.length);
  const byId = (list: readonly unknown[]): ItemsById =>
    new Map(isEachItsOwn ? keyed(list) : list.map((item) => [JSON.stringify(item), item]));
  return { before: byId(before), changed: byId(changed), now: byId(now) };
}

function withoutRenameThatIsDone(item: unknown, now: unknown): unknown {
  if (!isEntry(item) || !isEntry(now) || item['name'] !== now['name']) {
    return item;
  }
  const { [previousNameKey]: _done, ...renamed } = item;
  return renamed;
}

class ChangeOverNewer {
  conflicts = false;

  value({ before, changed, now }: Versions): unknown {
    if (isDeepEqual(changed, before)) {
      return now;
    }
    if (isDeepEqual(now, before) || isDeepEqual(now, changed)) {
      return changed;
    }
    if (Array.isArray(changed) && Array.isArray(now)) {
      return this.list({ before: Array.isArray(before) ? before : [], changed, now });
    }
    if (isEntry(changed) && isEntry(now)) {
      return this.record({ before: isEntry(before) ? before : {}, changed, now });
    }
    this.conflicts = true;
    return changed;
  }

  /** In GitHub's order, so that a list which ends up with the same items is the same list. */
  list(lists: Versions<readonly unknown[]>): readonly unknown[] {
    const { before, changed, now } = itemsById(lists);
    const fromNow = [...now].flatMap(([id, item]) => {
      const earlier = before.get(id);
      if (changed.has(id)) {
        return [withoutRenameThatIsDone(this.value({ before: earlier, changed: changed.get(id), now: item }), item)];
      }
      this.conflicts ||= earlier !== undefined && !isDeepEqual(item, earlier);
      return earlier === undefined ? [item] : [];
    });
    const onlyHere = [...changed].flatMap(([id, item]) => {
      const earlier = before.get(id);
      if (now.has(id) || (earlier !== undefined && isDeepEqual(item, earlier))) {
        return [];
      }
      this.conflicts ||= earlier !== undefined;
      return [item];
    });
    return [...fromNow, ...onlyHere];
  }

  record({ before, changed, now }: Versions<Entry>): Entry {
    return Object.fromEntries(
      [...new Set([...Object.keys(now), ...Object.keys(changed)])].flatMap((key) => {
        const isLeftOutWhileEmpty = listsLeftOutWhileEmpty.has(key);
        const valueIn = (entry: Entry): unknown => (isLeftOutWhileEmpty ? (entry[key] ?? []) : entry[key]);
        const value = this.value({ before: valueIn(before), changed: valueIn(changed), now: valueIn(now) });
        const isLeftOut = value === undefined || (isLeftOutWhileEmpty && Array.isArray(value) && value.length === 0);
        return isLeftOut ? [] : [[key, value]];
      }),
    );
  }
}

/**
 * A change made on an entry as it was `before`, made on the entry there is
 * `now` instead, so that it takes back nothing that changed in between. The
 * change holds its entry whole, and written over the newer one as it is, it
 * would. For a new entry whose name is taken by now, `before` is undefined.
 * It conflicts where both changed the same part, and has that as the change
 * made it.
 */
export function entryOverNewer(
  before: Entry | undefined,
  changed: Entry,
  now: Entry,
): { readonly entry: Entry; readonly conflicts: boolean } {
  const merge = new ChangeOverNewer();
  const entry = merge.record({ before: before ?? {}, changed: asGitHubHasIt(changed), now });
  return { entry: withPolicyOfItsPatterns(entry, changed), conflicts: merge.conflicts };
}

/** As `entryOverNewer`, for a setting that is a list. */
export function listedSettingOverNewer(
  before: readonly unknown[],
  changed: readonly unknown[],
  now: readonly unknown[],
): readonly unknown[] {
  return new ChangeOverNewer().list({ before, changed, now });
}
