import path from 'node:path';

import { type Document, isAlias, isMap, isNode, parseDocument, visit } from 'yaml';

import { isDeepEqual } from '../shared/equal.js';
import { isRecord } from '../shared/records.js';
import { documentText } from './profile-fields.js';
import { assertProfileText, settingPath, settingsSections, updateMap } from './profile.js';
import { entryName, isListSection, listSectionEntries, type ListSection } from './schema.js';

/** Both sides changed the same thing, each in its own way. */
class ChangedOnBothSides extends Error {}

/** One value in three versions; undefined where a version lacks it. */
interface Versions<Value = unknown> {
  readonly before: Value | undefined;
  readonly ours: Value | undefined;
  readonly theirs: Value | undefined;
}

/** Answers what to take of a value that both sides changed, or throws. */
type Settle = (versions: Versions) => unknown;

function mapVersions<Value, Mapped>(
  { before, ours, theirs }: Versions<Value>,
  map: (value: Value | undefined) => Mapped,
): { readonly before: Mapped; readonly ours: Mapped; readonly theirs: Mapped } {
  return { before: map(before), ours: map(ours), theirs: map(theirs) };
}

function joinValue(versions: Versions, joinBoth: Settle): unknown {
  const { before, ours, theirs } = versions;
  if (isDeepEqual(ours, theirs) || isDeepEqual(ours, before)) {
    return theirs;
  }
  return isDeepEqual(theirs, before) ? ours : joinBoth(versions);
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

function joinLists(versions: Versions, keyOf: (item: unknown) => string | undefined, settle: Settle): unknown {
  const { before, ours, theirs } = mapVersions(versions, (value) => itemsByKey(value, keyOf));
  if (before === undefined || ours === undefined || theirs === undefined) {
    return settle(versions);
  }
  const bothRemovedOne = [...before.keys()].some((key) => !ours.has(key) && !theirs.has(key));
  const addsItsOwn = (side: ReadonlyMap<string, unknown>, other: ReadonlyMap<string, unknown>): boolean =>
    [...side.keys()].some((key) => !before.has(key) && !other.has(key));
  // Most likely one item that each side gave another name, which would become two.
  if (bothRemovedOne && addsItsOwn(ours, theirs) && addsItsOwn(theirs, ours)) {
    return settle(versions);
  }
  const joined = [...new Set([...theirs.keys(), ...ours.keys()])].flatMap((key) => {
    const item = joinValue({ before: before.get(key), ours: ours.get(key), theirs: theirs.get(key) }, settle);
    return item === undefined ? [] : [item];
  });
  return joined.length === 0 ? undefined : joined;
}

function joinAt(versions: Versions, place: readonly string[], settle: Settle): unknown {
  return joinValue(versions, () => {
    const [first = ''] = place;
    if (place.length === 1 && isListSection(first)) {
      return joinLists(versions, (entry) => entryKey(first, entry), settle);
    }
    if (place.length === 2 && first === 'references') {
      return joinLists(versions, (reference) => path.join(String(reference)), settle);
    }
    const { before, ours, theirs } = mapVersions(versions, (value) => value ?? {});
    if (!holdsSettings(place) || !isRecord(before) || !isRecord(ours) || !isRecord(theirs)) {
      return settle(versions);
    }
    const joined = Object.fromEntries(
      [...new Set([...Object.keys(theirs), ...Object.keys(ours)])].flatMap((key) => {
        const setting = mapVersions({ before, ours, theirs }, (side) =>
          side !== undefined && Object.hasOwn(side, key) ? side[key] : undefined,
        );
        const value = joinAt(setting, [...place, key], settle);
        return value === undefined ? [] : [[key, value]];
      }),
    );
    return Object.keys(joined).length === 0 ? undefined : joined;
  });
}

function sharesParts(document: Document): boolean {
  let shares = false;
  visit(document, (_, node) => {
    if (isAlias(node) || (isNode(node) && node.anchor !== undefined)) {
      shares = true;
      return visit.BREAK;
    }
    return undefined;
  });
  return shares;
}

/**
 * Lays what `ours` changed since `before` over `theirs`, which keeps its
 * comments. Each setting and each entry is taken whole, from the `prefer` side
 * where both changed it. Undefined when both changed one and no side is
 * preferred, or when the two don't make a valid file together.
 */
export function joinProfileChanges(
  texts: { readonly before: string; readonly ours: string; readonly theirs: string },
  prefer?: 'ours' | 'theirs',
): string | undefined {
  const { before, ours, theirs } = mapVersions(texts, (text = '') => parseDocument(text));
  if (
    [before, ours, theirs].some((document) => document.errors.length > 0 || sharesParts(document)) ||
    !isMap(theirs.contents)
  ) {
    return undefined;
  }
  const settle: Settle = (versions) => {
    if (prefer === undefined) {
      throw new ChangedOnBothSides();
    }
    return versions[prefer];
  };
  try {
    const joined = joinAt({ before: before.toJS(), ours: ours.toJS(), theirs: theirs.toJS() }, [], settle);
    updateMap(theirs, theirs.contents, isRecord(joined) ? joined : {});
    const text = documentText(theirs, texts.theirs);
    assertProfileText(text, 'the joined file');
    return text;
  } catch {
    // Nothing here waits or reads a file, so what is thrown is about the texts.
    return undefined;
  }
}
