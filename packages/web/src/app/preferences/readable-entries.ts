import { isRecord } from '@repotted/core';
import type * as z from 'zod/mini';

function parsed<Entry>(schema: z.ZodMiniType<Entry>, entry: unknown): Entry[] {
  const result = schema.safeParse(entry);
  return result.success ? [result.data] : [];
}

/** A value edited by hand is read one entry at a time, so one that can't be read hides no other. */
export function readableItems<Item>(schema: z.ZodMiniType<Item>, value: unknown): Item[] {
  return Array.isArray(value) ? value.flatMap((item) => parsed(schema, item)) : [];
}

export function readableEntries<Entry>(schema: z.ZodMiniType<Entry>, value: unknown): Record<string, Entry> {
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).flatMap(([name, entry]) => parsed(schema, entry).map((read) => [name, read])),
      )
    : {};
}
