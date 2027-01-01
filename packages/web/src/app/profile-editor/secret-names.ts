import {
  entryValueProblems,
  environmentKey,
  holdsSecretInName,
  type SecretPlace,
  variableOrSecretKey,
} from '@repotted/core';

import { secretPlaceKey } from '../apply/secret-values.js';
import { ordinal } from '../counted.js';
import { type Entry, withKey } from './entry-forms.js';
import { entriesAt } from './variables.js';

export function secretNamesIn(holder: unknown): readonly string[] {
  return entriesAt(holder, 'secrets').flatMap(({ name }) => (typeof name === 'string' ? [name] : []));
}

export function dateOfSecret(updatedAt: string): string {
  return new Date(updatedAt).toLocaleDateString([], { dateStyle: 'medium' });
}

export function withSecretNames(environment: Entry, names: readonly string[]): Entry {
  return withKey(environment, 'secrets', names.length === 0 ? undefined : names.map((name) => ({ name })));
}

export function isSameSecretName(left: string, right: string): boolean {
  return variableOrSecretKey(left.trim()) === variableOrSecretKey(right.trim());
}

export function isSameEnvironment(left: string, right: string): boolean {
  return environmentKey(left) === environmentKey(right);
}

export function isSameSecret(left: SecretPlace, right: SecretPlace): boolean {
  return secretPlaceKey(left) === secretPlaceKey(right);
}

/** What to call a listed name that looks like a secret's value, which is never repeated. Undefined for any other. */
export function placeOfSecretLikeValue(name: string, index: number): string | undefined {
  return holdsSecretInName(name) === undefined ? undefined : `The ${ordinal(index + 1)} secret name`;
}

function separateNames(typed: string): readonly string[] {
  return typed.split(/[\s,]+/u).filter((name) => name !== '');
}

/** A field with one line drops the line breaks of what is put in it, which would join the names. */
function onOneLine(names: readonly string[]): string {
  return names.join(' ');
}

export interface TypedSecretNames {
  /** To put on the list, as GitHub keeps them. */
  readonly names: readonly string[];
  readonly problem: string | undefined;
  /** What stays in the field to correct, which is never something that looks like a secret's value. */
  readonly leftInField: string;
}

/** Undefined for text without a secret's value in it. */
export function readAsRefusedValue(text: string): TypedSecretNames | undefined {
  const format = holdsSecretInName(text);
  if (format === undefined) {
    return undefined;
  }
  const separate = separateNames(text);
  const at = separate.findIndex((name) => holdsSecretInName(name) !== undefined);
  const refusal =
    separate.length === 1 || at === -1
      ? `That looked like ${format}, so it wasn't kept.`
      : `The ${ordinal(at + 1)} name looked like ${format}, so none were kept.`;
  return { names: [], problem: `${refusal} List the secret's name here, never its value.`, leftInField: '' };
}

/** Why what is typed can't be added, whatever is on the list already. Names a bad one by its place, since its text could be a value. */
export function problemOfTypedSecretNames(typed: string): string | undefined {
  const separate = separateNames(typed);
  const problems = separate.map((name) => entryValueProblems('secrets', { name })[0]?.message);
  const at = problems.findIndex((message) => message !== undefined);
  if (at === -1) {
    return undefined;
  }
  return separate.length === 1
    ? `${problems[at] ?? ''}.`
    : `The ${ordinal(at + 1)} name can't be used, so none are added. ${problems[at] ?? ''}.`;
}

export function readTypedSecretNames(typed: string, listed: readonly string[]): TypedSecretNames {
  const separate = separateNames(typed);
  const refused = readAsRefusedValue(typed);
  if (refused !== undefined) {
    return refused;
  }
  const invalid = problemOfTypedSecretNames(typed);
  if (invalid !== undefined) {
    return { names: [], problem: invalid, leftInField: onOneLine(separate) };
  }
  const names = [...new Set(separate.map(variableOrSecretKey))];
  const already = names.filter((name) => listed.some((other) => isSameSecretName(other, name)));
  return {
    names: names.filter((name) => !already.includes(name)),
    problem:
      already.length === 0
        ? undefined
        : `${new Intl.ListFormat('en').format(already)} ${already.length === 1 ? 'is' : 'are'} already on the list.`,
    leftInField: onOneLine(already),
  };
}

/**
 * Reads several names, or a value to refuse, as they are pasted, so a value never gets to the field. Undefined for a
 * single name, which waits there for Add. `before` and `after` are the field's text around the place it is pasted in.
 */
export function readPastedSecretNames(
  pasted: string,
  { before, after }: { readonly before: string; readonly after: string },
  listed: readonly string[],
): TypedSecretNames | undefined {
  const joined = `${before}${pasted}${after}`;
  return (
    readAsRefusedValue(pasted) ??
    readAsRefusedValue(joined) ??
    (separateNames(joined).length > 1 ? readTypedSecretNames(joined, listed) : undefined)
  );
}
