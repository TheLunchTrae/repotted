import path from 'node:path';

import { isMap } from 'yaml';

import { isDeepEqual } from '../shared/equal.js';
import { isRecord } from '../shared/records.js';
import { documentText } from './profile-fields.js';
import { assertProfileText, holdsYamlAnchorOrAlias, settingPath, settingsSections, updateMap } from './profile.js';
import { entryName, isListSection, listSectionEntries, type ListSection } from './schema.js';
import { yamlDocumentIfValid } from './yaml-text.js';

class ChangedOnBothSides extends Error {}

/** One value in three versions; undefined where a version lacks it. */
interface Versions<Value = unknown> {
  readonly before: Value | undefined;
  readonly ours: Value | undefined;
  readonly theirs: Value | undefined;
}

type Side = 'ours' | 'theirs';

/** Which side to take where both changed something. */
type Prefer = Side | undefined;

function settle<Value>(versions: Versions<Value>, prefer: Prefer): Value | undefined {
  if (prefer === undefined) {
    throw new ChangedOnBothSides();
  }
  return versions[prefer];
}

function mapVersions<Value, Mapped>(
  { before, ours, theirs }: Versions<Value>,
  map: (value: Value | undefined) => Mapped,
): { readonly before: Mapped; readonly ours: Mapped; readonly theirs: Mapped } {
  return { before: map(before), ours: map(ours), theirs: map(theirs) };
}

function joinValue(versions: Versions, joinBoth: () => unknown): unknown {
  const { before, ours, theirs } = versions;
  if (isDeepEqual(ours, theirs) || isDeepEqual(ours, before)) {
    return theirs;
  }
  return isDeepEqual(theirs, before) ? ours : joinBoth();
}

/** A place whose keys are settings of their own, as opposed to one setting whose value is a map. */
function holdsSettings(place: readonly string[]): boolean {
  const [first, ...rest] = place;
  if (first === 'drafts') {
    return rest.length === 0 || (rest[0] !== 'drafts' && holdsSettings(rest));
  }
  return (
    first === undefined ||
    (place.length === 1 && (first === 'references' || settingsSections.some((section) => section === first))) ||
    settingPath(place) === 'group'
  );
}

/** An entry is known by its name, and a draft of it beside it is another. */
function entryKey(list: ListSection, entry: unknown): string | undefined {
  return isRecord(entry)
    ? JSON.stringify([listSectionEntries[list].key(entryName(list, entry)), entry['draft'] === true])
    : undefined;
}

/** Undefined for what isn't a list, or a list whose items can't be told apart. */
function itemsByKey(
  value: unknown,
  keyOf: (item: unknown) => string | undefined,
): ReadonlyMap<string, unknown> | undefined {
  const items: unknown = value ?? [];
  if (!Array.isArray(items)) {
    return undefined;
  }
  const byKey = new Map<string, unknown>();
  for (const item of items as unknown[]) {
    const key = keyOf(item);
    if (key === undefined || byKey.has(key)) {
      return undefined;
    }
    byKey.set(key, item);
  }
  return byKey;
}

/** The keys of the entries that a label says it is the new name of. A draft renames nothing. */
function keysOfLabelsRenamedBy(label: unknown): readonly string[] {
  const oldNames = isRecord(label) && label['draft'] !== true ? label['renamed_from'] : undefined;
  return Array.isArray(oldNames) ? (oldNames as unknown[]).flatMap((name) => entryKey('labels', { name }) ?? []) : [];
}

/**
 * The items that can't stay together though each side's own list is right:
 * one that says it replaces another the list still has, and two that say they
 * replace the same one.
 */
function keysOfClashingReplacements(
  items: ReadonlyMap<string, unknown>,
  keysReplacedBy: (item: unknown) => readonly string[],
): readonly string[] {
  const replacements = new Map<string, string[]>();
  for (const [key, item] of items) {
    for (const replaced of keysReplacedBy(item)) {
      replacements.set(replaced, [...(replacements.get(replaced) ?? []), key]);
    }
  }
  return [...replacements].flatMap(([replaced, by]) =>
    items.has(replaced) ? [replaced, ...by] : by.length > 1 ? by : [],
  );
}

function joinLists(
  versions: Versions,
  keyOf: (item: unknown) => string | undefined,
  prefer: Prefer,
  keysReplacedBy: (item: unknown) => readonly string[] = () => [],
): unknown {
  const { before, ...sides } = mapVersions(versions, (value) => itemsByKey(value, keyOf));
  const { ours, theirs } = sides;
  if (before === undefined || ours === undefined || theirs === undefined) {
    return settle(versions, prefer);
  }
  const lists = { ours, theirs };
  const addedOnlyBy = (side: Side, other: Side): readonly string[] =>
    [...lists[side].keys()].filter((key) => !before.has(key) && !lists[other].has(key));
  // An added item that says what it replaces is no guess, and neither is where the replaced one went.
  const addedWithoutSayingWhatItReplaces = (side: Side, other: Side): readonly string[] =>
    addedOnlyBy(side, other).filter((key) => keysReplacedBy(lists[side].get(key)).length === 0);
  // Taking an item away and adding another is most likely giving it a new name. When the other side did
  // something else with that item, keeping both sides' would make two of it. An item both sides took away
  // can have two new names only where the other side added one too.
  const countOfPossiblyRenamedBy = (side: Side, other: Side): number => {
    const said = new Set([...lists[side].values()].flatMap(keysReplacedBy));
    const takenAway = [...before].filter(([key]) => !lists[side].has(key) && !said.has(key));
    const changedByOther = takenAway.filter(
      ([key, item]) => lists[other].has(key) && !isDeepEqual(lists[other].get(key), item),
    );
    const takenAwayByBoth = takenAway.filter(([key]) => !lists[other].has(key));
    return changedByOther.length + Math.min(takenAwayByBoth.length, addedOnlyBy(other, side).length);
  };
  const renamesWhatOtherChanged = (side: Side, other: Side): boolean =>
    addedWithoutSayingWhatItReplaces(side, other).length > 0 && countOfPossiblyRenamedBy(side, other) > 0;
  if (
    prefer === undefined &&
    (renamesWhatOtherChanged('ours', 'theirs') || renamesWhatOtherChanged('theirs', 'ours'))
  ) {
    throw new ChangedOnBothSides();
  }
  const [preferred, other] = prefer === 'ours' ? (['ours', 'theirs'] as const) : (['theirs', 'ours'] as const);
  const possibleNewNames = addedWithoutSayingWhatItReplaces(other, preferred);
  // With more items added than taken away, some are new and nothing says which, so none is left out.
  const leftOut = new Set(
    possibleNewNames.length <= countOfPossiblyRenamedBy(other, preferred) ? possibleNewNames : [],
  );
  const joined = new Map<string, unknown>();
  for (const key of new Set([...theirs.keys(), ...ours.keys()])) {
    const item = mapVersions({ before, ours, theirs }, (side) => side?.get(key));
    const value = leftOut.has(key) ? undefined : joinValue(item, () => settle(item, prefer));
    if (value !== undefined) {
      joined.set(key, value);
    }
  }
  const differsFromPreferred = (key: string): boolean => !isDeepEqual(joined.get(key), lists[preferred].get(key));
  // An item of the other side that didn't stay as that side has it replaces nothing after all.
  const keysNoLongerReplaced = (): readonly string[] =>
    [...lists[other]]
      .filter(([key, item]) => !isDeepEqual(item, before.get(key)) && !isDeepEqual(item, joined.get(key)))
      .flatMap(([, item]) => keysReplacedBy(item));
  // The preferred side's list is right by itself, and each round brings the joined one closer to it.
  for (;;) {
    const unsettled = [...keysOfClashingReplacements(joined, keysReplacedBy), ...keysNoLongerReplaced()].filter(
      differsFromPreferred,
    );
    if (unsettled.length === 0) {
      break;
    }
    if (prefer === undefined) {
      throw new ChangedOnBothSides();
    }
    for (const key of unsettled) {
      const kept = lists[preferred].get(key);
      if (kept === undefined) {
        joined.delete(key);
      } else {
        joined.set(key, kept);
      }
    }
  }
  return joined.size === 0 ? undefined : [...joined.values()];
}

function joinAt(versions: Versions, place: readonly string[], prefer: Prefer): unknown {
  return joinValue(versions, () => {
    const [first = ''] = place;
    if (place.length === 1 && isListSection(first)) {
      return joinLists(
        versions,
        (entry) => entryKey(first, entry),
        prefer,
        first === 'labels' ? keysOfLabelsRenamedBy : undefined,
      );
    }
    if (place.length === 2 && first === 'references') {
      return joinLists(versions, (reference) => path.join(String(reference)), prefer);
    }
    if (place.length === 2 && first === 'drafts' && place[1] === 'unset') {
      return joinLists(versions, String, prefer);
    }
    const { before, ours, theirs } = mapVersions(versions, (value) => value ?? {});
    if (!holdsSettings(place) || !isRecord(before) || !isRecord(ours) || !isRecord(theirs)) {
      return settle(versions, prefer);
    }
    const joined = Object.fromEntries(
      [...new Set([...Object.keys(theirs), ...Object.keys(ours)])].flatMap((key) => {
        const setting = mapVersions({ before, ours, theirs }, (side) =>
          side !== undefined && Object.hasOwn(side, key) ? side[key] : undefined,
        );
        const value = joinAt(setting, [...place, key], prefer);
        return value === undefined ? [] : [[key, value]];
      }),
    );
    return Object.keys(joined).length === 0 ? undefined : joined;
  });
}

/**
 * Lays what `ours` changed since `before` over `theirs`, which keeps its
 * comments. Each setting and each entry is taken whole, from the `prefer` side
 * where both changed it. Undefined when both changed one and no side is
 * preferred, or when the two don't make a valid file together.
 */
export function joinProfileChanges(
  texts: { readonly before: string; readonly ours: string; readonly theirs: string },
  prefer?: Side,
): string | undefined {
  const { before, ours, theirs } = mapVersions(texts, (text = '') => yamlDocumentIfValid(text));
  if (
    [before, ours, theirs].some((document) => document === undefined || holdsYamlAnchorOrAlias(document)) ||
    !isMap(theirs?.contents)
  ) {
    return undefined;
  }
  try {
    const values = mapVersions({ before, ours, theirs }, (document): unknown => document?.toJS());
    const joined = joinAt(values, [], prefer);
    if (isDeepEqual(joined ?? {}, values.theirs)) {
      return texts.theirs;
    }
    updateMap(theirs, theirs.contents, isRecord(joined) ? joined : {});
    const text = documentText(theirs, texts.theirs);
    assertProfileText(text, 'the joined file');
    return text;
  } catch {
    // Nothing here waits or reads a file, so what is thrown is about the texts.
    return undefined;
  }
}
