import { entryValueProblems, looksLikeSecret, variableOrSecretKey } from '@repotted/core';

import { type Entry, withKey } from './entry-forms.js';
import { entriesAt } from './variables.js';

export function secretNamesIn(holder: unknown): readonly string[] {
  return entriesAt(holder, 'secrets').flatMap(({ name }) => (typeof name === 'string' ? [name] : []));
}

export function withSecretNames(environment: Entry, names: readonly string[]): Entry {
  return withKey(environment, 'secrets', names.length === 0 ? undefined : names.map((name) => ({ name })));
}

export function isSameSecretName(left: string, right: string): boolean {
  return variableOrSecretKey(left.trim()) === variableOrSecretKey(right.trim());
}

function separateNames(typed: string): readonly string[] {
  return typed.split(/[\s,]+/u).filter((name) => name !== '');
}

/** A single name waits for Add. Several names, or a value to refuse, don't, so a value never gets to the field. */
export function isReadAsPasted(pasted: string): boolean {
  return separateNames(pasted).length > 1 || looksLikeSecret(pasted) !== undefined;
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

/** Never repeats text that could be a secret's value in a problem. */
export function readTypedSecretNames(typed: string, listed: readonly string[]): TypedSecretNames {
  const separate = separateNames(typed);
  const format = looksLikeSecret(typed);
  if (format !== undefined) {
    return {
      names: [],
      problem: `That looked like ${format}, so it wasn't kept. List the secret's name here, never its value.`,
      leftInField: '',
    };
  }
  const invalid = separate.flatMap((name) => entryValueProblems('secrets', { name })).at(0);
  if (invalid !== undefined) {
    return {
      names: [],
      problem: `${separate.length > 1 ? 'None of these were added. ' : ''}${invalid.message}.`,
      leftInField: onOneLine(separate),
    };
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
