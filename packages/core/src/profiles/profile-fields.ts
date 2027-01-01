import { type Document, isAlias, isMap, isNode, isScalar, isSeq, type Node, Pair, visit, YAMLMap, YAMLSeq } from 'yaml';
import { z } from 'zod';

import { unknownKeyHandling } from '#unknown-key-handling';

import { isRecord } from '../shared/records.js';
import { settleIgnoredBypassActorIds } from './bypass-actors.js';
import { closestKnownKey, didYouMean } from './closest-known-key.js';
import { draftSettings, listSectionEntries, isListSection, profileFile } from './schema.js';
import { yamlDocument, yamlValue } from './yaml-text.js';

type FieldPath = readonly (string | number)[];

export interface UnknownField {
  readonly path: FieldPath;
  readonly key: string;
  /** As `has_wikii: true` does, where a section or an entry holds a list, a map, or nothing yet. */
  readonly holdsSingleValue: boolean;
  /** A question that names the key it may have been meant as, or where the key goes. */
  readonly suggestion?: string;
}

function acceptsDiscriminator(schema: z.core.$ZodType, key: string, value: unknown): boolean {
  if (schema instanceof z.ZodDiscriminatedUnion) {
    return schema.options.some((option) => acceptsDiscriminator(option, key, value));
  }
  const field: unknown = schema instanceof z.ZodObject ? schema.shape[key] : undefined;
  return field instanceof z.ZodType && field.safeParse(value).success;
}

/** Drafts keep unfinished known values, using the same field names as applying configuration. */
function schemaAt(schema: z.core.$ZodType, path: FieldPath): z.core.$ZodType {
  const [section, key] = path;
  if (section === 'drafts' && path.length === 2 && key !== 'unset' && typeof key === 'string') {
    const field: unknown = Reflect.get(profileFile.shape, key);
    return field instanceof z.ZodType ? field : schema;
  }
  if (path.length === 2 && typeof section === 'string' && typeof key === 'number' && isListSection(section)) {
    return listSectionEntries[section].schema;
  }
  return schema;
}

function schemaForValue(schema: z.core.$ZodType, value: unknown): z.core.$ZodType {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return schemaForValue(schema.unwrap(), value);
  }
  if (schema instanceof z.ZodDiscriminatedUnion && isRecord(value)) {
    const key = schema.def.discriminator;
    const branch =
      schema.options.find((option) => acceptsDiscriminator(option, key, value[key])) ??
      schema.options.find((option) => acceptsDiscriminator(option, key, undefined));
    return branch === undefined ? schema : schemaForValue(branch, value);
  }
  return schema;
}

function keysOfEveryBranch(schema: z.core.$ZodType | undefined): readonly string[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return keysOfEveryBranch(schema.unwrap());
  }
  if (schema instanceof z.ZodDiscriminatedUnion) {
    return schema.options.flatMap(keysOfEveryBranch);
  }
  return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
}

/** Without `extends`, which the schema knows only to refuse. */
function keysToSuggest(schema: z.ZodObject): readonly string[] {
  return Object.keys(schema.shape).filter((key) => key !== 'extends');
}

const settingsSections = Object.keys(draftSettings.shape).filter((key) => key !== 'unset');

function placesOfKey(schema: z.core.$ZodType | undefined, key: string): number {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return placesOfKey(schema.unwrap(), key);
  }
  if (schema instanceof z.ZodArray) {
    return placesOfKey(schema.element, key);
  }
  const inside =
    schema instanceof z.ZodDiscriminatedUnion
      ? schema.options
      : schema instanceof z.ZodObject
        ? Object.values<z.core.$ZodType>(schema.shape)
        : [];
  const own = schema instanceof z.ZodObject && Object.hasOwn(schema.shape, key) ? 1 : 0;
  return inside.reduce((count, part) => count + placesOfKey(part, key), own);
}

/**
 * For a key that is right, in the wrong section, as GitHub's API has
 * `allow_squash_merge` among the repository's settings. One that has several
 * places, such as `enabled`, says too little about which was meant.
 */
function suggestedPlace(key: string, parent: FieldPath): string | undefined {
  const inDrafts = parent[0] === 'drafts';
  if (inDrafts && settingsSections.includes(key)) {
    return didYouMean(`drafts.${key}`);
  }
  if (settingsSections.includes(key) || isListSection(key)) {
    return `Did you mean "${key}" at the top level?`;
  }
  const [parentSection, ...deeper] = inDrafts ? parent.slice(1) : parent;
  if (
    deeper.length > 0 ||
    (parentSection !== undefined && !settingsSections.includes(String(parentSection))) ||
    placesOfKey(profileFile, key) !== 1
  ) {
    return undefined;
  }
  const schemas: Readonly<Record<string, z.core.$ZodType>> = profileFile.shape;
  const section = settingsSections.find((name) => keysOfEveryBranch(schemas[name]).includes(key));
  return section === undefined ? undefined : didYouMean(`${inDrafts ? 'drafts.' : ''}${section}.${key}`);
}

export function holdsSecrets(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Object.hasOwn(value, 'secrets') || Object.values(value).some(holdsSecrets))
  );
}

/**
 * The schema refuses these whole, wherever they are: a misspelled kind of
 * reference must not silently stop managing what it names, and a secret's value
 * in a place that can't have one has to be seen rather than dropped.
 */
function isLeftToSchema([section, second, key, ...deeper]: FieldPath, value: unknown): boolean {
  if (section === 'drafts') {
    return key === undefined && (second === 'secrets' || (second === 'environments' && holdsSecrets(value)));
  }
  const part = second === undefined ? section : section === 'environments' && deeper.length === 0 ? key : undefined;
  return part === 'references' || part === 'secrets';
}

export interface ProfileFieldsOptions {
  /** For a file whose schema says which sections it takes and refuses any other. */
  readonly keepsUnknownSections?: boolean;
}

export function profileFields(
  value: unknown,
  { keepsUnknownSections = false }: ProfileFieldsOptions = {},
): {
  readonly known: unknown;
  readonly unknown: readonly UnknownField[];
  /** Left out of `known` too, as the target of a ruleset with `absent: true`, which needs only its name. */
  readonly unused: readonly FieldPath[];
} {
  const unknown: UnknownField[] = [];
  const unused: FieldPath[] = [];
  const read = (schema: z.core.$ZodType, value: unknown, path: FieldPath): unknown => {
    const anyBranch = schemaAt(schema, path);
    const field = schemaForValue(anyBranch, value);
    if (field instanceof z.ZodObject && isRecord(value)) {
      return Object.fromEntries(
        Object.entries(value).flatMap(([key, item]) => {
          const at = [...path, key];
          const child: unknown = field.shape[key];
          if (isLeftToSchema(at, item) && (key !== 'references' || child instanceof z.ZodType)) {
            return [[key, item]];
          }
          if (child instanceof z.ZodType) {
            return [[key, read(child, item, at)]];
          }
          if (field.def.catchall instanceof z.ZodUnknown || (keepsUnknownSections && path.length === 0)) {
            return [[key, item]];
          }
          if (keysOfEveryBranch(anyBranch).includes(key)) {
            unused.push(at);
            return [];
          }
          const suggestion = suggestedPlace(key, path) ?? didYouMean(closestKnownKey(key, keysToSuggest(field)));
          unknown.push({
            path: at,
            key,
            holdsSingleValue: item !== null && typeof item !== 'object',
            ...(suggestion === undefined ? {} : { suggestion }),
          });
          return [];
        }),
      );
    }
    if (field instanceof z.ZodArray && Array.isArray(value)) {
      return value.map((item, index) => read(field.element, item, [...path, index]));
    }
    return value;
  };
  return { known: read(profileFile, value, []), unknown, unused };
}

export function moveLeadingCommentAndBlankLine(from: Node, to: Node): void {
  if (from.commentBefore !== undefined && from.commentBefore !== null) {
    // A comment the key already has stays, under the one that moves.
    to.commentBefore =
      to.commentBefore === undefined || to.commentBefore === null
        ? from.commentBefore
        : `${from.commentBefore}\n${to.commentBefore}`;
    from.commentBefore = null;
  }
  if (from.spaceBefore === true) {
    to.spaceBefore = true;
    from.spaceBefore = false;
  }
}

/** The comment over the key goes to the key after it, and a file whose first key goes doesn't start with a blank line. */
export function removeTopLevelKey(document: Document, name: string): void {
  const contents = document.contents;
  if (isMap(contents)) {
    const at = contents.items.findIndex((pair) => isScalar(pair.key) && pair.key.value === name);
    const key = contents.items[at]?.key;
    const next = contents.items[at + 1];
    if (isScalar(key) && next !== undefined) {
      const nextKey = isNode(next.key) ? next.key : document.createNode(next.key);
      next.key = nextKey;
      moveLeadingCommentAndBlankLine(key, nextKey);
      if (at === 0) {
        nextKey.spaceBefore = false;
      }
    }
  }
  document.delete(name);
}

/** Only keys go; known values, their comments, and list positions stay. Returns whether any went. */
export function removeUnknownProfileFields(document: Document, options?: ProfileFieldsOptions): boolean {
  const { known, unknown, unused } = profileFields(yamlValue(document), options);
  if (unknown.length === 0 && unused.length === 0) {
    return false;
  }
  const pairs: Pair[] = [];
  visit(document, {
    Pair: (_, pair) => {
      pairs.push(pair);
    },
  });
  // Use YAML's conversion for alias, complex, null, and newly inserted keys too, all in one, since each looks through the whole document.
  const eachAlone = new YAMLSeq();
  eachAlone.items = pairs.map((pair) => {
    const alone = new YAMLMap();
    alone.items = [new Pair(pair.key, null)];
    return alone;
  });
  const keys = new Map<Pair, string>();
  for (const [index, converted] of z
    .array(z.unknown())
    .parse(eachAlone.toJS(document, { maxAliasCount: -1 }))
    .entries()) {
    const pair = pairs[index];
    const [key] = isRecord(converted) ? Object.keys(converted) : [];
    if (pair !== undefined && key !== undefined) {
      keys.set(pair, key);
    }
  }
  const replacementFor = (node: Node, value: unknown): Node => {
    const replacement = document.createNode(value, { aliasDuplicateObjects: false });
    if (node.comment !== undefined) {
      replacement.comment = node.comment;
    }
    if (node.commentBefore !== undefined) {
      replacement.commentBefore = node.commentBefore;
    }
    return replacement;
  };
  const retain = (node: unknown, value: unknown): unknown => {
    if (isAlias(node)) {
      // An anchor can serve different sections. Each alias keeps the fields known at its own use.
      return replacementFor(node, value);
    }
    if (isMap(node) && isRecord(value)) {
      const first = node.items[0]?.key;
      node.items = node.items.filter((pair) => {
        const key = keys.get(pair);
        return key !== undefined && Object.hasOwn(value, key);
      });
      const kept = node.items[0]?.key;
      if (first !== kept && isNode(first)) {
        moveLeadingCommentAndBlankLine(first, isNode(kept) ? kept : node);
      }
      for (const pair of node.items) {
        const key = keys.get(pair);
        if (key !== undefined) {
          if (isAlias(pair.key) || isMap(pair.key) || isSeq(pair.key)) {
            pair.key = replacementFor(pair.key, key);
          }
          pair.value = retain(pair.value, value[key]);
        }
      }
    } else if (isSeq(node) && Array.isArray(value)) {
      node.items = node.items.map((item, index) => retain(item, value[index]));
    }
    return node;
  };
  retain(document.contents, known);
  return true;
}

/** Whether the first list written in lines under its key is indented, as lists are by default. */
function indentsLists(source: string): boolean {
  let keyIndent: string | undefined;
  for (const line of source.split(/\r?\n/u)) {
    if (/^[ \t]*(?:#|$)/u.test(line)) {
      continue;
    }
    const itemIndent = /^( *)- /u.exec(line)?.[1];
    if (keyIndent !== undefined && itemIndent !== undefined) {
      return keyIndent !== itemIndent;
    }
    keyIndent = /:[ \t]*(?:#|$)/u.test(line) ? /^( *)[^\s#-]/u.exec(line)?.[1] : undefined;
  }
  return true;
}

/** With the source's indent width up to 8, list indentation and line endings. */
export function documentText(document: Document, source: string): string {
  const text = document.toString({
    lineWidth: 0,
    indent: Math.min(/^( +)\S/mu.exec(source)?.[1]?.length ?? 2, 8),
    indentSeq: indentsLists(source),
  });
  return source.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text;
}

/** Returns whether it changed anything. */
export function tidyProfileDocument(document: Document, options?: ProfileFieldsOptions): boolean {
  const removedAny = removeUnknownProfileFields(document, options);
  const settledAny = settleIgnoredBypassActorIds(document);
  return removedAny || settledAny;
}

/** Where unknown keys are refused, they stay for the check of the edited file to refuse. */
export function tidyEditedDocument(document: Document, options?: ProfileFieldsOptions): void {
  if (unknownKeyHandling === 'refused') {
    settleIgnoredBypassActorIds(document);
  } else {
    tidyProfileDocument(document, options);
  }
}

export function tidiedProfileText(text: string): string {
  const document: Document = yamlDocument(text);
  return tidyProfileDocument(document) ? documentText(document, text) : text;
}
