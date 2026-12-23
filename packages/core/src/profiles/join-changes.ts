import { type Document, isAlias, isMap, isNode, parseDocument, visit } from 'yaml';

import { isDeepEqual } from '../shared/equal.js';
import { isRecord } from '../shared/records.js';
import { documentText } from './profile-fields.js';
import { assertProfileText, settingPath, settingsSections, updateMap } from './profile.js';
import { entryName, isListSection, listSectionEntries, type ListSection } from './schema.js';

/** Both sides changed the same thing, each in its own way. */
class ChangedOnBothSides extends Error {}

/** One of the three versions of a value; undefined where the version lacks it. */
interface Versions<Value = unknown> {
  readonly before: Value | undefined;
  readonly ours: Value | undefined;
  readonly theirs: Value | undefined;
}

function joinValue({ before, ours, theirs }: Versions, join: () => unknown): unknown {
  if (isDeepEqual(ours, theirs) || isDeepEqual(ours, before)) {
    return theirs;
  }
  return isDeepEqual(theirs, before) ? ours : join();
}

function refuse(): never {
  throw new ChangedOnBothSides();
}

/** A place whose keys are settings of their own, as opposed to one setting whose value is a map. */
function holdsSettings(path: readonly string[]): boolean {
  const [first, ...rest] = path;
  if (first === 'drafts') {
    return rest.length === 0 || (rest[0] !== 'drafts' && holdsSettings(rest));
  }
  return (
    first === undefined ||
    (path.length === 1 && (first === 'references' || settingsSections.some((section) => section === first))) ||
    settingPath(path) === 'group'
  );
}

function joinSettings(versions: Versions, joinSetting: (key: string, versions: Versions) => unknown): unknown {
  const sides = Object.values(versions).map((value: unknown) => value ?? {});
  if (!sides.every(isRecord)) {
    return refuse();
  }
  const [before = {}, ours = {}, theirs = {}] = sides;
  const joined = Object.fromEntries(
    [...new Set([...Object.keys(theirs), ...Object.keys(ours)])].flatMap((key) => {
      const value = joinSetting(key, { before: before[key], ours: ours[key], theirs: theirs[key] });
      return value === undefined ? [] : [[key, value]];
    }),
  );
  return Object.keys(joined).length === 0 ? undefined : joined;
}

/** An entry is known by its name, and a draft of it beside it is another. */
function entriesByKey(list: ListSection, entries: unknown): ReadonlyMap<string, unknown> {
  if (entries === undefined) {
    return new Map();
  }
  if (!Array.isArray(entries) || !entries.every(isRecord)) {
    return refuse();
  }
  const byKey = new Map(
    entries.map((entry) => [
      JSON.stringify([listSectionEntries[list].key(entryName(list, entry)), entry['draft'] === true]),
      entry,
    ]),
  );
  return byKey.size === entries.length ? byKey : refuse();
}

function joinKeyed({ before, ours, theirs }: Versions<ReadonlyMap<string, unknown>>): unknown[] | undefined {
  const keys = new Set([...(theirs?.keys() ?? []), ...(ours?.keys() ?? [])]);
  const joined = [...keys].flatMap((key) => {
    const value = joinValue({ before: before?.get(key), ours: ours?.get(key), theirs: theirs?.get(key) }, refuse);
    return value === undefined ? [] : [value];
  });
  return joined.length === 0 ? undefined : joined;
}

function referencesByPath(references: unknown): ReadonlyMap<string, unknown> {
  return new Map((Array.isArray(references) ? references : []).map((reference) => [String(reference), reference]));
}

function mapped<Value, Mapped>(
  { before, ours, theirs }: Versions<Value>,
  map: (value: Value | undefined) => Mapped,
): Versions<Mapped> {
  return { before: map(before), ours: map(ours), theirs: map(theirs) };
}

function joinAt(versions: Versions, path: readonly string[]): unknown {
  return joinValue(versions, () => {
    const [first = ''] = path;
    if (path.length === 1 && isListSection(first)) {
      return joinKeyed(mapped(versions, (entries) => entriesByKey(first, entries)));
    }
    if (path.length === 2 && first === 'references') {
      return joinKeyed(mapped(versions, referencesByPath));
    }
    return holdsSettings(path) ? joinSettings(versions, (key, inner) => joinAt(inner, [...path, key])) : refuse();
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
 * comments. Each setting and each entry is taken whole. Undefined when both
 * changed the same one, or when the two don't make a valid file together.
 */
export function joinProfileChanges(versions: {
  readonly before: string;
  readonly ours: string;
  readonly theirs: string;
}): string | undefined {
  const [before, ours, theirs] = [versions.before, versions.ours, versions.theirs].map((text) => parseDocument(text));
  if (
    before === undefined ||
    ours === undefined ||
    theirs === undefined ||
    [before, ours, theirs].some((document) => document.errors.length > 0 || sharesParts(document)) ||
    !isMap(theirs.contents)
  ) {
    return undefined;
  }
  try {
    const joined = joinAt({ before: before.toJS(), ours: ours.toJS(), theirs: theirs.toJS() }, []);
    updateMap(theirs, theirs.contents, isRecord(joined) ? joined : {});
    const text = documentText(theirs, versions.theirs);
    assertProfileText(text, 'the joined file');
    return text;
  } catch {
    // Nothing here waits or reads a file, so what is thrown is about the texts.
    return undefined;
  }
}
