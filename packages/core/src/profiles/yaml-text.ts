import { type Document, parseDocument, visit } from 'yaml';

import { visibleLines, visibleText } from '../shared/visible-text.js';
import { ProfileError } from './profile-error.js';

interface ReadYaml {
  readonly document: Document.Parsed;
  readonly value: unknown;
}

/**
 * Undefined for text that isn't valid YAML, which an alias without its anchor
 * makes it too. The YAML library's own errors and warnings quote the text,
 * which may hold a secret's value pasted by mistake, so none of them gets out.
 */
function readYaml(text: string): ReadYaml | undefined {
  const document = parseDocument(text, { logLevel: 'error' });
  if (document.errors.length > 0) {
    return undefined;
  }
  try {
    return { document, value: document.toJS() };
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
