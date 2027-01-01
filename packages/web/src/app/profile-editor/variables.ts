import {
  entryValueProblems,
  getIn,
  looksLikeSecret,
  previousNameKey,
  type Variable,
  variableOrSecretKey,
  variableReferencesOf,
} from '@repotted/core';

import { type Entry, isEntry, items, withKey } from './entry-forms.js';

export function entriesAt(holder: unknown, list: string): readonly Entry[] {
  return items(getIn(holder, [list])).filter(isEntry);
}

export function variablesOf(environment: Entry | undefined): readonly Entry[] {
  return entriesAt(environment, 'variables');
}

/** Every one with text for a value in a file as parsed, those of its environments included, whatever else is wrong with it. */
export function variablesSetIn(file: unknown): readonly Variable[] {
  return [file, ...entriesAt(file, 'environments')]
    .flatMap((holder) => entriesAt(holder, 'variables'))
    .flatMap(({ name, value }) =>
      typeof value === 'string' ? [{ name: typeof name === 'string' ? name : 'A variable', value }] : [],
    );
}

export function withVariables(environment: Entry, variables: readonly Entry[]): Entry {
  return withKey(environment, 'variables', variables.length === 0 ? undefined : variables);
}

export function isSameVariable(left: unknown, right: unknown): boolean {
  return (
    typeof left === 'string' &&
    typeof right === 'string' &&
    variableOrSecretKey(left.trim()) === variableOrSecretKey(right.trim())
  );
}

/** The name that GitHub has the environment's variable under, where that may be another than the one it gets. */
function nameOnGitHub(variable: Entry): unknown {
  return variable[previousNameKey] ?? variable['name'];
}

/** Which of `existing`, as GitHub has them, the variable is. */
export function existingVariableOf(variable: Entry, existing: readonly Entry[]): Entry | undefined {
  return existing.find((item) => isSameVariable(item['name'], nameOnGitHub(variable)));
}

export function deletedVariables(existing: readonly Entry[], variables: readonly Entry[]): readonly Entry[] {
  return existing.filter((item) => !variables.some((variable) => existingVariableOf(variable, [item]) !== undefined));
}

/** Marked with the name it had, so that it is renamed on GitHub and not put in the place of another. */
export function renamedVariable(variable: Entry, name: string, was: Entry | undefined): Entry {
  return {
    ...withKey(
      variable,
      previousNameKey,
      was === undefined || isSameVariable(was['name'], name) ? undefined : was['name'],
    ),
    name,
  };
}

/** In place of the one of that name, where the environment has it. */
export function withSharedVariable(environment: Entry, { name, value }: Variable): Entry {
  const variables = variablesOf(environment);
  return withVariables(
    environment,
    variables.some((variable) => isSameVariable(variable['name'], name))
      ? variables.map((variable) => (isSameVariable(variable['name'], name) ? { ...variable, value } : variable))
      : [...variables, { name, value }],
  );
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
    : `This looks like ${secret}. A variable isn't kept secret and shows in workflow logs, so keep it as a secret on GitHub instead.`;
}

/** A value that holds the save back until the user says it isn't a secret. */
export interface SecretCheck {
  readonly problem: string;
  readonly saidNotToBeSecret: boolean;
}

/** A variable whose value looks like a secret, where the editor has no field to ask about it under. */
export interface VariableLikeSecret extends SecretCheck {
  readonly name: string;
  readonly value: string;
}

export function variablesLikeSecretsAmong(
  variables: readonly Variable[],
  isSaidNotToBeSecret: (value: string) => boolean,
): readonly VariableLikeSecret[] {
  return variables.flatMap(({ name, value }) => {
    const problem = problemOfValueLikeSecret(value);
    return problem === undefined ? [] : [{ name, value, problem, saidNotToBeSecret: isSaidNotToBeSecret(value) }];
  });
}

export interface KeyedVariable {
  readonly key: number;
  readonly variable: Entry;
}

/** Each variable with the key it had `before`, which one that was edited in its place keeps, and a new one for one that is new. */
export function keyedVariables(
  variables: readonly Entry[],
  before: readonly KeyedVariable[],
): readonly KeyedVariable[] {
  let lastKey = Math.max(0, ...before.map(({ key }) => key));
  return variables.map((variable, index) => {
    const inItsPlace = before[index];
    const known =
      before.find((item) => item.variable === variable) ??
      (inItsPlace !== undefined && before.length === variables.length && !variables.includes(inItsPlace.variable)
        ? inItsPlace
        : undefined);
    return { key: known?.key ?? (lastKey += 1), variable };
  });
}
