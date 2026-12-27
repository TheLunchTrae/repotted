import { type Document, parseDocument } from 'yaml';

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
    throw new ProfileError(`${source} is not valid YAML`);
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
