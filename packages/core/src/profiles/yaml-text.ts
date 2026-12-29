import {
  CST,
  type Document,
  isAlias,
  isCollection,
  isMap,
  isPair,
  isScalar,
  Lexer,
  type Node,
  parseDocument,
  type Tags,
  visit,
  type YAMLMap,
} from 'yaml';

import { visibleLines, visibleText } from '../shared/visible-text.js';
import { ProfileError } from './profile-error.js';

interface ReadYaml {
  readonly document: Document.Parsed;
  readonly value: unknown;
}

// The library looks through all the anchors for each alias, and for each key that is a list or a map.
const mostAnchorsAliasesAndLongKeys = 1000;
// An alias of an anchor that holds aliases repeats what those repeat too, so a short text could stand for a huge one.
const mostRepeatedByAliases = 1_000_000;
// The library goes over what is in brackets, and writes it out, again for each level around it.
const mostLevels = 50;
const plainTags = new Set(
  ['str', 'int', 'float', 'bool', 'null', 'map', 'seq'].map((type) => `tag:yaml.org,2002:${type}`),
);

function hasTagReadAsText({ tag }: Node): boolean {
  return tag?.startsWith('tag:yaml.org,2002:') === true && !plainTags.has(tag);
}

function repeatsKey({ items }: YAMLMap): boolean {
  const keys = items.map(({ key }) => (isScalar(key) ? key.value : key));
  return new Set(keys).size < keys.length;
}

/** Checked before the library parses the text, which can take long or run out of memory for a line with many levels. */
function nestsTooDeepInLine(text: string): boolean {
  let brackets = 0;
  let listsAndKeys = 0;
  let isScalarNext = false;
  for (const token of new Lexer().lex(text)) {
    if (isScalarNext) {
      listsAndKeys = 0;
    } else if (token === '[' || token === '{') {
      brackets += 1;
    } else if (token === ']' || token === '}') {
      brackets = Math.max(0, brackets - 1);
    } else if (token === '-' || token === '?' || token === ':') {
      listsAndKeys += 1;
    } else if (token === ',' || token.includes('\n')) {
      listsAndKeys = 0;
    }
    if (brackets > mostLevels || listsAndKeys > mostLevels) {
      return true;
    }
    isScalarNext = token === CST.SCALAR;
  }
  return false;
}

/** Whether a value would read or be written back as something else, or the library would take long to read or write the document. */
function isRefused(document: Document.Parsed): boolean {
  const sizeByAnchor = new Map<string, number>();
  const found = { anchorsAliasesAndLongKeys: 0, repeatedByAliases: 0, insideLongKey: false, refused: false };

  const sizeOf = (node: unknown, level: number): number => {
    if (isAlias(node)) {
      const size = sizeByAnchor.get(node.source) ?? 0;
      found.anchorsAliasesAndLongKeys += 1;
      found.repeatedByAliases += size;
      return size;
    }
    if (isPair(node)) {
      const { insideLongKey } = found;
      // The merge key of YAML 1.1. Repotted couldn't take a field out of what it brings in.
      found.refused ||= isScalar(node.key) && typeof node.key.value === 'symbol';
      const isLongKey = isCollection(node.key);
      if (isLongKey) {
        found.anchorsAliasesAndLongKeys += 1;
        found.refused ||= insideLongKey;
        found.insideLongKey = true;
      }
      const keySize = sizeOf(node.key, level);
      found.insideLongKey = insideLongKey;
      return keySize + sizeOf(node.value, level);
    }
    if (!isScalar(node) && !isCollection(node)) {
      return 1;
    }
    found.refused ||= level > mostLevels || hasTagReadAsText(node) || (isMap(node) && repeatsKey(node));
    if (node.anchor !== undefined) {
      found.anchorsAliasesAndLongKeys += 1;
      // Until all of it is read, an alias of it would be inside it and never end.
      sizeByAnchor.set(node.anchor, Infinity);
    }
    const size = isScalar(node)
      ? 1 + String(node.value).length
      : node.items.reduce((sum: number, item) => sum + sizeOf(item, level + 1), 1);
    if (node.anchor !== undefined) {
      sizeByAnchor.set(node.anchor, size);
    }
    return size;
  };

  sizeOf(document.contents, 0);
  return (
    found.refused ||
    found.anchorsAliasesAndLongKeys > mostAnchorsAliasesAndLongKeys ||
    found.repeatedByAliases > mostRepeatedByAliases
  );
}

/** Without the library's own limit on aliases, which can look through the whole file for each one. `isRefused` has the limit instead. */
export function yamlValue(document: Document): unknown {
  return document.toJS({ maxAliasCount: -1 });
}

/** A profile has no use for an ordered map, and the library compares each of its keys with every other. */
const withoutOrderedMaps = (tags: Tags): Tags =>
  tags.filter((tag) => typeof tag === 'string' || tag.tag !== 'tag:yaml.org,2002:omap');

/**
 * Undefined for text that isn't valid YAML, which an alias without its anchor
 * makes it too. The YAML library's own errors and warnings quote the text,
 * which may hold a secret's value pasted by mistake, so none of them gets out.
 * Its own check for repeated keys compares each key of a map with every other,
 * and its pretty errors count lines from the start each time, so both are off.
 */
function readYaml(text: string): ReadYaml | undefined {
  if (nestsTooDeepInLine(text)) {
    return undefined;
  }
  const document = parseDocument(text, {
    logLevel: 'error',
    prettyErrors: false,
    uniqueKeys: false,
    resolveKnownTags: false,
    customTags: withoutOrderedMaps,
  });
  if (document.errors.length > 0) {
    return undefined;
  }
  try {
    if (isRefused(document)) {
      return undefined;
    }
    return { document, value: yamlValue(document) };
  } catch {
    return undefined;
  }
}

function readValidYaml(text: string, source: string): ReadYaml {
  const read = readYaml(text);
  if (read === undefined) {
    throw new ProfileError(`${visibleText(source)} is not valid YAML`);
  }
  return read;
}

export function yamlDocumentIfValid(text: string): Document.Parsed | undefined {
  return readYaml(text)?.document;
}

export function parseYamlIfValid(text: string): unknown {
  return readYaml(text)?.value;
}

export function yamlDocument(text: string, source = 'The file'): Document.Parsed {
  return readValidYaml(text, source).document;
}

export function parseYaml(text: string, source = 'The file'): unknown {
  return readValidYaml(text, source).value;
}

/** The same YAML to show, with each control or invisible character in it as an escape, which YAML reads only in double quotes. */
export function visibleYaml(text: string): string {
  if (visibleLines(text) === text) {
    return text;
  }
  const document = yamlDocument(text);
  visit(document, {
    Scalar(_key, node) {
      if (typeof node.value === 'string' && visibleLines(node.value) !== node.value) {
        node.type = 'QUOTE_DOUBLE';
      }
    },
  });
  return visibleLines(document.toString({ lineWidth: 0 }));
}
