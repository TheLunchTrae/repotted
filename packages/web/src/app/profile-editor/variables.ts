import { entryValueProblems, looksLikeSecret, variableKey, variableReferencesOf } from '@repotted/core';

import { type Entry, isEntry, items, withKey } from './entry-forms.js';

export function variablesOf(environment: Entry | undefined): readonly Entry[] {
  return items(environment?.['variables']).filter(isEntry);
}

export function withVariables(environment: Entry, variables: readonly Entry[]): Entry {
  return withKey(environment, 'variables', variables.length === 0 ? undefined : variables);
}

export function withVariableReferences(environment: Entry, references: readonly string[]): Entry {
  return withKey(environment, 'references', references.length === 0 ? undefined : { variables: references });
}

export function withoutVariableReferenceAt(environment: Entry, index: number): Entry {
  return withVariableReferences(
    environment,
    variableReferencesOf(environment).filter((_, at) => at !== index),
  );
}

/** Cleared text leaves the value out, which can't be saved, so a variable isn't emptied by accident. */
export function withVariableValue(variable: Entry, typed: string): Entry {
  return withKey(variable, 'value', typed === '' ? undefined : typed);
}

/** GitHub keeps variable names in uppercase. */
export function asVariableName(typed: string): string {
  return typed.trim().toUpperCase();
}

export function isSameVariable(left: unknown, right: unknown): boolean {
  return (
    typeof left === 'string' && typeof right === 'string' && variableKey(left.trim()) === variableKey(right.trim())
  );
}

export function variableNameProblem(name: string): string | undefined {
  return entryValueProblems('variables', { name, value: '' }).find(({ path }) => path[0] === 'name')?.message;
}

export function nameSoundsLikeSecret(name: string): boolean {
  return /SECRET|TOKEN|PASSWORD|PRIVATE_KEY/iu.test(name);
}

/** Never repeats the value. */
export function problemOfValueLikeSecret(value: unknown): string | undefined {
  const secret = typeof value === 'string' ? looksLikeSecret(value) : undefined;
  return secret === undefined
    ? undefined
    : `This looks like ${secret}. A variable is saved with your profiles and shows in workflow logs, so keep it as a secret on GitHub instead.`;
}

/** A value that holds the save back until the user says it isn't a secret. */
export interface SecretCheck {
  readonly problem: string;
  readonly saidNotToBeSecret: boolean;
}
