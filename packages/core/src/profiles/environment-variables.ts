import { isRecord } from '../shared/records.js';
import {
  type EnvironmentEntry,
  type EnvironmentEntryInFile,
  type VariableEntry,
  variableOrSecretKey,
} from './schema.js';

type Entry = Readonly<Record<string, unknown>>;

/** The shared variables an environment entry names, by their paths. The entry can be a draft, or one a schema refuses. */
export function variableReferencesOf(entry: unknown): string[] {
  const references = isRecord(entry) && isRecord(entry['references']) ? entry['references']['variables'] : undefined;
  return Array.isArray(references) ? references.filter((path): path is string => typeof path === 'string') : [];
}

export function withRewrittenVariableReferences<Written extends Entry>(
  entry: Written,
  rewrite: (reference: string) => string,
): Written {
  const references = variableReferencesOf(entry);
  return references.length === 0 ? entry : { ...entry, references: { variables: references.map(rewrite) } };
}

/** The linked variables come first, and one the entry holds itself takes the place of a linked one of its name. */
export function joinedVariables<Named extends { readonly name: string }>(
  linked: readonly Named[],
  own: readonly Named[],
): Named[] {
  const ownByKey = new Map(own.map((item) => [variableOrSecretKey(item.name), item]));
  const linkedKeys = new Set(linked.map((item) => variableOrSecretKey(item.name)));
  return [
    ...linked.map((item) => ownByKey.get(variableOrSecretKey(item.name)) ?? item),
    ...own.filter((item) => !linkedKeys.has(variableOrSecretKey(item.name))),
  ];
}

export function withLinkedVariables(
  { references: _references, ...entry }: Exclude<EnvironmentEntryInFile, { absent: true }>,
  linked: readonly VariableEntry[],
): EnvironmentEntry {
  const variables = joinedVariables(linked, entry.variables ?? []);
  return variables.length === 0 ? entry : { ...entry, variables };
}
