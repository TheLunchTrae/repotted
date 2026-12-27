import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { type Document, isMap, isNode, isSeq, parse, parseDocument, stringify, YAMLMap, YAMLSeq } from 'yaml';
import { z } from 'zod';

import { rulesetFromGitHubExport } from '../plan/sections/rulesets.js';
import { getIn, isRecord } from '../shared/records.js';
import { joinedVariables, variableReferencesOf } from './environment-variables.js';
import { documentText, moveLeadingCommentAndBlankLine, removeTopLevelKey } from './profile-fields.js';
import {
  declaredReferences,
  holdsYamlAnchorOrAlias,
  ProfileError,
  referencePath,
  updateMap,
  withRewrittenReferences,
} from './profile.js';
import {
  definitionKind,
  definitionSections,
  type DefinitionKind,
  listSectionEntries,
  isListSection,
} from './schema.js';

/**
 * An exported profile carries each reusable definition it references under
 * this key, by the reference as the profile writes it, so the file imports
 * where those definitions aren't. No saved profile holds it.
 */
const bundledKey = 'bundled';

/** An imported profile can say here which `BundledChoice` its import starts on. No saved profile holds it. */
const keepBundledKey = 'keep_bundled';

const bundledChoice = z.enum(['reusable', 'inside']);

/** Whether the definitions a profile carries are saved to their libraries or written into the profile. */
export type BundledChoice = z.infer<typeof bundledChoice>;

type DefinitionSection = (typeof definitionSections)[DefinitionKind];

export interface BundledDefinition {
  /** As everything in the exported file writes it, the other definitions it carries included. */
  readonly reference: string;
  readonly kind: DefinitionKind;
  readonly section: DefinitionSection;
  /** The definition's file name without its extension, which names it in its library. */
  readonly name: string;
  readonly text: string;
}

export interface ProfileImport {
  /** Undefined for a profile. */
  readonly kind: DefinitionKind | undefined;
  /** The file as imported, without the definitions it carries or how it asks to keep them. */
  readonly text: string;
  readonly bundled: readonly BundledDefinition[];
  /** The choice the file asks for, or undefined when it names none. */
  readonly keepBundled: BundledChoice | undefined;
}

function lineEndingsOf(source: string, text: string): string {
  return source.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text;
}

/** YAML keeps a comment set apart at the top or the end of a file outside its contents. */
function contentsWithAllComments({ contents, commentBefore, comment }: Document.Parsed): unknown {
  const firstKey = isMap(contents) ? contents.items[0]?.key : undefined;
  if (isMap(contents) && isNode(firstKey)) {
    const joined = (...comments: readonly (string | null | undefined)[]): string | null => {
      const present = comments.filter((each) => typeof each === 'string');
      return present.length === 0 ? null : present.join('\n\n');
    };
    firstKey.commentBefore = joined(commentBefore, firstKey.commentBefore);
    contents.comment = joined(contents.comment, comment);
  }
  return contents;
}

/**
 * The saved file with each definition it needs carried under `bundled`, those
 * its environments and its reusable environments reference included. Every
 * reference to a definition is written the same way, from the exported file's
 * folder, so the file imports without knowing where the definitions were.
 */
export async function exportProfile(file: string): Promise<string> {
  const saved = await readFile(file, 'utf8');
  const [error] = parseDocument(saved).errors;
  if (error !== undefined) {
    throw new ProfileError(`${file} is not valid YAML`, { cause: error });
  }
  const folder = path.dirname(file);
  const referencesByTarget = new Map<string, string>();
  const withItsReferencesCarried = (text: string, directory: string): string => {
    const carried = (reference: string): string => {
      const target = path.resolve(directory, reference);
      const written =
        referencesByTarget.get(target) ?? (directory === folder ? reference : referencePath(folder, target));
      referencesByTarget.set(target, written);
      return written;
    };
    declaredReferences(text).forEach(carried);
    return withRewrittenReferences(text, carried);
  };
  const text = withItsReferencesCarried(saved, folder);
  if (referencesByTarget.size === 0) {
    return saved;
  }
  const document = parseDocument(text);
  if (document.has(bundledKey)) {
    throw new ProfileError(`${file} already has a ${bundledKey} key`);
  }
  const bundled = new YAMLMap();
  // Reading an environment adds the variables it references, which the loop comes to after it.
  for (const [target, reference] of referencesByTarget) {
    let definition: string;
    try {
      definition = await readFile(target, 'utf8');
    } catch (error) {
      throw new ProfileError(`Cannot read reusable definition ${reference}`, { cause: error });
    }
    try {
      definition = withItsReferencesCarried(definition, path.dirname(target));
    } catch (error) {
      throw new ProfileError(`The reusable definition ${reference} is not valid YAML`, { cause: error });
    }
    bundled.set(reference, contentsWithAllComments(parseDocument(definition)));
  }
  document.set(bundledKey, bundled);
  return documentText(document, text);
}

function referencesOfOwnIn(value: unknown): Map<string, DefinitionSection> {
  const references = getIn(value, ['references']);
  return new Map(
    Object.values(definitionSections).flatMap((section) => {
      const listed = getIn(references, [section]);
      return (Array.isArray(listed) ? listed : [])
        .filter((reference): reference is string => typeof reference === 'string')
        .map((reference) => [reference, section] as const);
    }),
  );
}

function environmentsIn(value: unknown): readonly unknown[] {
  const environments = getIn(value, ['environments']);
  return Array.isArray(environments) ? environments : [];
}

/** What the file and the definitions it carries reference, each with the section it is for. */
function sectionsOfReferences(
  value: Record<string, unknown>,
  carried: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, DefinitionSection> {
  const sections = referencesOfOwnIn(value);
  const addVariablesOf = (environments: readonly unknown[]): void => {
    for (const reference of environments.flatMap(variableReferencesOf)) {
      sections.set(reference, 'variables');
    }
  };
  addVariablesOf(environmentsIn(value));
  for (const [reference, section] of [...sections]) {
    if (section === 'environments' && Object.hasOwn(carried, reference)) {
      addVariablesOf(environmentsIn(carried[reference]));
    }
  }
  return sections;
}

/** With its comments, unless it shares parts through YAML anchors, which can lie outside it. */
function definitionText(carriedNodes: unknown, reference: string, definition: unknown): string {
  const node = isMap(carriedNodes) ? carriedNodes.get(reference, true) : undefined;
  return stringify(isMap(node) && !holdsYamlAnchorOrAlias(node) ? node : definition, { lineWidth: 0 });
}

/**
 * Reads an imported file as a profile or a definition, taking out the
 * definitions an exported profile carries and its `keep_bundled`. Each
 * definition must be one the file or another it carries references, of the
 * kind its reference is for. The rest of the file is checked where it is
 * saved, as any profile is.
 */
export function readProfileImport(text: string): ProfileImport {
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    throw new ProfileError('The file is not valid YAML', { cause: document.errors[0] });
  }
  const value: unknown = document.toJS();
  if (value !== null && value !== undefined && !isRecord(value)) {
    throw new ProfileError('The file is not a profile or a reusable definition');
  }
  // No profile or definition has these at its top level; a ruleset GitHub exported has them all.
  if (isRecord(value) && typeof value['name'] === 'string' && 'enforcement' in value && 'target' in value) {
    let ruleset: unknown;
    try {
      ruleset = rulesetFromGitHubExport(value);
    } catch (error) {
      throw new ProfileError('The file is not a ruleset as GitHub exports it', { cause: error });
    }
    return {
      kind: 'ruleset',
      text: stringify({ kind: 'ruleset', rulesets: [ruleset] }, { lineWidth: 0 }),
      bundled: [],
      keepBundled: undefined,
    };
  }
  const kindRead = definitionKind.safeParse(value?.['kind']);
  const kind = value?.['kind'] === undefined ? undefined : kindRead.data;
  if (value?.['kind'] === 'repository') {
    throw new ProfileError(
      "The file holds one repository's own settings. Open that repository to change them, or take out kind and apply_to to import them as a profile.",
    );
  }
  if (value?.['kind'] !== undefined && kind === undefined) {
    throw new ProfileError(`The file's kind must be one of ${definitionKind.options.join(', ')}`);
  }
  const carried = value?.[bundledKey];
  const keepBundledValue = value?.[keepBundledKey];
  if (carried === undefined && keepBundledValue === undefined) {
    return { kind, text, bundled: [], keepBundled: undefined };
  }
  // An environment is the one definition that can take variables from others.
  if (kind !== undefined && kind !== 'environment') {
    throw new ProfileError(
      carried === undefined
        ? `A reusable definition cannot set ${keepBundledKey}, which is for a profile that carries definitions`
        : `A reusable definition cannot carry others under ${bundledKey}`,
    );
  }
  const keepBundledRead = bundledChoice.optional().safeParse(keepBundledValue);
  if (!keepBundledRead.success) {
    throw new ProfileError(`The file's ${keepBundledKey} must be one of ${bundledChoice.options.join(', ')}`);
  }
  removeTopLevelKey(document, keepBundledKey);
  if (carried === undefined) {
    return { kind, text: documentText(document, text), bundled: [], keepBundled: keepBundledRead.data };
  }
  if (!isRecord(carried)) {
    throw new ProfileError(`${bundledKey} must map each reference to its definition`);
  }
  const sections = sectionsOfReferences(value ?? {}, carried);
  const carriedNodes = document.get(bundledKey);
  const bundled: BundledDefinition[] = [];
  for (const [reference, definition] of Object.entries(carried)) {
    const section = sections.get(reference);
    if (section === undefined) {
      throw new ProfileError(`${bundledKey} holds ${reference}, which the profile doesn't reference`);
    }
    const definitionKindRead = isRecord(definition) ? definitionKind.safeParse(definition['kind']).data : undefined;
    if (definitionKindRead === undefined || definitionSections[definitionKindRead] !== section) {
      throw new ProfileError(`${reference} is not a reusable ${section} definition`);
    }
    bundled.push({
      reference,
      kind: definitionKindRead,
      section,
      name: path.basename(reference).replace(/\.ya?ml$/iu, ''),
      text: lineEndingsOf(text, definitionText(carriedNodes, reference, definition)),
    });
  }
  removeTopLevelKey(document, bundledKey);
  return { kind, text: documentText(document, text), bundled, keepBundled: keepBundledRead.data };
}

function valueOf(item: unknown): unknown {
  return isNode(item) ? (item.toJSON() as unknown) : item;
}

type NamedVariable = Readonly<Record<string, unknown>> & { readonly name: string };

function isNamedVariable(item: unknown): item is NamedVariable {
  return isRecord(item) && typeof item['name'] === 'string' && item['draft'] !== true;
}

function entryKey(section: DefinitionSection, entry: unknown): string | undefined {
  if (!isRecord(entry) || typeof entry['name'] !== 'string') {
    return undefined;
  }
  const name = listSectionEntries[section].key(entry['name']);
  // A draft and an applying entry of one name stand side by side, so they replace only their own kind.
  return `${entry['draft'] === true ? 'draft' : 'entry'}:${name}`;
}

/** The rest of what the entry references stays as references. */
function writeCarriedVariablesInto(
  document: Document,
  environment: YAMLMap,
  carriedVariables: ReadonlyMap<string, readonly NamedVariable[]>,
): void {
  const entry = valueOf(environment);
  const references = variableReferencesOf(entry);
  if (!isRecord(entry) || !references.some((reference) => carriedVariables.has(reference))) {
    return;
  }
  const { references: _references, ...rest } = entry;
  const left = references.filter((reference) => !carriedVariables.has(reference));
  const linked = references.flatMap((reference) => carriedVariables.get(reference) ?? []);
  const own: unknown[] = Array.isArray(rest['variables']) ? rest['variables'] : [];
  const variables = [
    ...joinedVariables(linked, own.filter(isNamedVariable)),
    ...own.filter((item) => !isNamedVariable(item)),
  ];
  updateMap(document, environment, {
    ...rest,
    ...(left.length === 0 ? {} : { references: { variables: left } }),
    ...(variables.length === 0 ? {} : { variables }),
  });
}

/** An entry can't be rewritten apart from the anchors it shares with others, so each alias becomes a copy. */
function parseWithoutAliases(text: string): Document {
  const document = parseDocument(text);
  return holdsYamlAnchorOrAlias(document)
    ? parseDocument(stringify(document.toJS(), { aliasDuplicateObjects: false, lineWidth: 0 }))
    : document;
}

/**
 * The imported profile with its carried definitions written into it, so it
 * resolves as it did with the references: referenced entries keep their
 * places, an inline entry of the same name replaces one in place, and the
 * rest of the inline entries follow.
 */
export function withBundledInside(imported: ProfileImport): string {
  if (imported.bundled.length === 0) {
    return imported.text;
  }
  const document = parseWithoutAliases(imported.text);
  const inside = new Set(imported.bundled.map((item) => item.reference));
  const ownReferences = referencesOfOwnIn(document.toJS());
  for (const section of Object.values(definitionSections)) {
    const definitions = imported.bundled.filter(
      (item) => item.section === section && ownReferences.has(item.reference),
    );
    if (definitions.length === 0) {
      continue;
    }
    const referenced = definitions.flatMap((item) => {
      const entries = parseDocument(item.text).get(section);
      if (!isSeq(entries)) {
        return [];
      }
      const [first] = entries.items;
      if (isNode(first)) {
        moveLeadingCommentAndBlankLine(entries, first);
      }
      return entries.items;
    });
    const existing = document.get(section, true);
    const inlineItems = isSeq(existing) ? [...existing.items] : [];
    const inlineKeys = inlineItems.map((item) => entryKey(section, valueOf(item)));
    const used = new Set<number>();
    const items: unknown[] = [];
    for (const entry of referenced) {
      const key = entryKey(section, valueOf(entry));
      const replacement = inlineKeys.findIndex((other, index) => !used.has(index) && other === key);
      if (replacement === -1) {
        items.push(entry);
      } else {
        used.add(replacement);
        items.push(inlineItems[replacement]);
      }
    }
    items.push(...inlineItems.filter((_, index) => !used.has(index)));
    const list = new YAMLSeq();
    list.items = items;
    document.set(section, list);
    // The profile's own entries and drafts of a name outrank the definition's unset of it, so that unset is left out.
    const replacedInline = new Set(
      inlineKeys.flatMap((key) => (key === undefined ? [] : [key.replace(/^draft:/u, 'entry:')])),
    );
    const unsetKey = (key: string): string | undefined =>
      key.startsWith(`${section}/`) ? entryKey(section, { name: key.slice(section.length + 1) }) : undefined;
    const ownUnset = valueOf(document.getIn(['drafts', 'unset']));
    const known = new Set(
      (Array.isArray(ownUnset) ? (ownUnset as unknown[]) : []).flatMap((key) =>
        typeof key === 'string' ? [unsetKey(key) ?? key] : [],
      ),
    );
    for (const item of definitions) {
      const value: unknown = parse(item.text);
      const drafts = isRecord(value) ? value['drafts'] : undefined;
      const keys = isRecord(drafts) ? drafts['unset'] : undefined;
      for (const key of Array.isArray(keys) ? keys : []) {
        const comparable = typeof key === 'string' ? (unsetKey(key) ?? key) : undefined;
        if (comparable !== undefined && !known.has(comparable) && !replacedInline.has(comparable)) {
          known.add(comparable);
          if (!document.hasIn(['drafts', 'unset'])) {
            document.setIn(['drafts', 'unset'], document.createNode([]));
          }
          document.addIn(['drafts', 'unset'], key);
        }
      }
    }
  }
  const carriedVariables = new Map(
    imported.bundled
      .filter((item) => item.section === 'variables')
      .map((item) => {
        const variables = getIn(parse(item.text), ['variables']);
        return [item.reference, Array.isArray(variables) ? variables.filter(isNamedVariable) : []];
      }),
  );
  const environments = document.get('environments');
  for (const environment of isSeq(environments) ? environments.items : []) {
    if (isMap(environment)) {
      writeCarriedVariablesInto(document, environment, carriedVariables);
    }
  }
  // A definition's owner type applies to the profile that references it, so one written in keeps it.
  const owners = new Set(
    imported.bundled.flatMap((item) => {
      const value: unknown = parse(item.text);
      return isRecord(value) && typeof value['owner_type'] === 'string' ? [value['owner_type']] : [];
    }),
  );
  const ownOwner: unknown = document.get('owner_type');
  const [owner] = owners;
  if (owners.size > 1 || (owner !== undefined && ownOwner !== undefined && ownOwner !== owner)) {
    throw new ProfileError("The profile's reusable definitions are for different owner types");
  }
  if (owner !== undefined && ownOwner === undefined) {
    document.set('owner_type', owner);
  }
  const references = document.get('references', true);
  if (isMap(references)) {
    for (const pair of [...references.items]) {
      const listed = pair.value;
      if (isSeq(listed)) {
        listed.items = listed.items.filter((item) => {
          const reference = valueOf(item);
          return typeof reference !== 'string' || !inside.has(reference);
        });
        if (listed.items.length === 0) {
          references.delete(pair.key);
        }
      }
    }
    if (references.items.length === 0) {
      removeTopLevelKey(document, 'references');
    }
  }
  return documentText(document, imported.text);
}

export interface OneTimeSettings {
  /** What a one-time apply sets, as a profile writes it, with no drafts, references, or kind. */
  readonly settings: Record<string, unknown>;
  /** Whether the file held drafts, which a one-time apply leaves out as every apply does. */
  readonly leftOutDrafts: boolean;
}

/**
 * The settings an imported file sets, for a one-time apply that saves
 * nothing: carried definitions written in, drafts left out. References the
 * file carries no definition for are refused, since a one-time apply has no
 * profiles folder to find them in. The settings are checked where the apply
 * is staged.
 */
export function oneTimeSettings(imported: ProfileImport): OneTimeSettings {
  const value: unknown = parse(withBundledInside(imported));
  const read: Record<string, unknown> = isRecord(value) ? value : {};
  const { references = {} } = read;
  const named: unknown[] = [
    ...(isRecord(references) ? Object.values(references) : [references]).flat(),
    ...environmentsIn(read).flatMap(variableReferencesOf),
  ].filter((reference) => reference !== null);
  if (named.length > 0) {
    throw new ProfileError(
      `The file references ${named.join(', ')} without carrying ${named.length === 1 ? 'it' : 'them'}. Export the profile from Repotted to carry its definitions.`,
    );
  }
  if (read['extends'] !== undefined) {
    throw new ProfileError(
      'A profile cannot extend another. Copy the settings it needs into the file, or apply the profiles together.',
    );
  }
  // A definition sets only its own section, as its library holds it to.
  const section = imported.kind === undefined ? undefined : definitionSections[imported.kind];
  const outside = Object.keys(read).filter(
    (key) => section !== undefined && ![section, 'kind', 'owner_type', 'drafts'].includes(key),
  );
  if (outside.length > 0) {
    throw new ProfileError(
      `${imported.kind ?? ''} definitions may only set that section (${section ?? ''}), its drafts, and owner_type`,
    );
  }
  const settings: Record<string, unknown> = {};
  let leftOutDrafts = false;
  for (const [key, entry] of Object.entries(read)) {
    if (key === 'drafts') {
      leftOutDrafts = true;
    } else if (isListSection(key) && Array.isArray(entry)) {
      const kept = entry.filter((item: unknown) => !isRecord(item) || item['draft'] !== true);
      leftOutDrafts ||= kept.length < entry.length;
      if (kept.length > 0) {
        settings[key] = kept;
      }
    } else if (key !== 'kind' && key !== 'references') {
      settings[key] = entry;
    }
  }
  if (Object.keys(settings).every((key) => key === 'owner_type')) {
    throw new ProfileError(
      leftOutDrafts ? 'The file holds only drafts, which an apply leaves out.' : 'The file sets nothing to apply.',
    );
  }
  return { settings, leftOutDrafts };
}
