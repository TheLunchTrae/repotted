import { isRecord } from '@repotted/core';

import { valueInFewWords } from './value-in-few-words.js';

/** What an item of a list is known by, so the same item is compared with itself wherever it sits. */
function identityOf(item: unknown): string | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  if (item['actor_type'] !== undefined) {
    return `${valueInFewWords(item['actor_type'], '')} ${valueInFewWords(item['actor_id'] ?? undefined, 'any')}`.trim();
  }
  if (item['type'] !== undefined && item['id'] !== undefined) {
    return `${valueInFewWords(item['type'], '')} ${valueInFewWords(item['id'], '')}`;
  }
  const known = item['type'] ?? item['context'] ?? item['name'];
  return typeof known === 'string' ? known : undefined;
}

/**
 * What differs between two values of an entry's field, narrowed to where
 * they differ: a key of an object, or an item of a list by what it is known
 * by, so a rule with one changed number is that number and not two whole
 * lists of rules.
 */
export function narrowed(path: string, from: unknown, to: unknown): { path: string; from: unknown; to: unknown }[] {
  if (JSON.stringify(from) === JSON.stringify(to)) {
    return [];
  }
  if (isRecord(from) && isRecord(to)) {
    return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((key) =>
      narrowed(`${path}.${key}`, from[key], to[key]),
    );
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    const before = new Map(from.map((item: unknown) => [identityOf(item), item]));
    const after = new Map(to.map((item: unknown) => [identityOf(item), item]));
    // Items with nothing to know them by, or two known by the same, are compared as the whole list.
    if (!before.has(undefined) && !after.has(undefined) && before.size === from.length && after.size === to.length) {
      return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) =>
        narrowed(`${path}[${key ?? ''}]`, before.get(key), after.get(key)),
      );
    }
  }
  return [{ path, from, to }];
}
