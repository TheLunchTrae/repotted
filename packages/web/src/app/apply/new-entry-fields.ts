import { isRecord } from '@repotted/core';

import { bypassModes, describeBypassActor } from '../profile-editor/bypass-actors.js';
import { ruleKinds } from '../profile-editor/entry-names.js';
import { valueInFewWords } from './value-in-few-words.js';

export interface NewEntryField {
  /** Its place in the entry, such as `rules[deletion]` or `conditions.ref_name.include`. */
  readonly key: string;
  readonly value: string;
}

export function bypassActorInWords(actor: unknown): string {
  if (!isRecord(actor)) {
    return valueInFewWords(actor, 'Not set');
  }
  const mode = actor['bypass_mode'] ?? 'always';
  const modeName = bypassModes.find(([key]) => key === mode)?.[1] ?? valueInFewWords(mode, '');
  return `${describeBypassActor(actor, new Map()).name} (${modeName.toLowerCase()})`;
}

function inWords(words: (item: Readonly<Record<string, unknown>>) => string): (item: unknown) => string {
  return (item) => (isRecord(item) ? words(item) : valueInFewWords(item, 'Not set'));
}

/** Lists whose items are each a few words, by the key of the list. */
const itemInWords: Readonly<Record<string, (item: unknown) => string>> = {
  bypass_actors: bypassActorInWords,
  reviewers: inWords(({ type, id }) => `${valueInFewWords(type, '')} ${valueInFewWords(id, '')}`),
  branch_policies: inWords(({ type, name }) => `${valueInFewWords(type, 'branch')} ${valueInFewWords(name, '')}`),
  secrets: inWords(({ name }) => valueInFewWords(name, '')),
  required_status_checks: inWords(
    ({ context, integration_id: app }) =>
      `${valueInFewWords(context, '')}${typeof app === 'number' ? ` (App ${app})` : ''}`,
  ),
};

/** An empty one leaves the entry without effect, so it is said. */
const emptyKeysToSay = new Set(['conditions', 'include', 'rules']);

function fieldsAt(path: string, value: unknown): NewEntryField[] {
  const key = path.slice(path.lastIndexOf('.') + 1);
  if (value === undefined || value === null || value === '') {
    return [];
  }
  const fieldsInside = isRecord(value)
    ? Object.entries(value).flatMap(([inside, insideValue]) => fieldsAt(`${path}.${inside}`, insideValue))
    : undefined;
  const held: unknown = fieldsInside ?? value;
  if (Array.isArray(held) && held.length === 0) {
    return emptyKeysToSay.has(key) ? [{ key: path, value: 'None' }] : [];
  }
  if (Array.isArray(value)) {
    if (path === 'rules') {
      return value.filter(isRecord).flatMap((rule) => {
        const type = valueInFewWords(rule['type'], '');
        const name = ruleKinds.find(([kind]) => kind === type)?.[1] ?? 'On';
        return [{ key: `rules[${type}]`, value: name }, ...fieldsAt(`rules[${type}].parameters`, rule['parameters'])];
      });
    }
    if (path === 'variables') {
      return value.filter(isRecord).map((variable) => ({
        key: `variables[${valueInFewWords(variable['name'], '')}]`,
        value: variable['absent'] === true ? 'Deleted' : valueInFewWords(variable['value'], 'Not set'),
      }));
    }
    const words = itemInWords[key];
    return [{ key: path, value: words === undefined ? valueInFewWords(value, '') : value.map(words).join(', ') }];
  }
  return fieldsInside ?? [{ key: path, value: valueInFewWords(value, '') }];
}

/** What a new entry holds besides its name, less what is unset or empty. */
export function newEntryFields(entry: Readonly<Record<string, unknown>>): readonly NewEntryField[] {
  const { name: _name, key_prefix: _keyPrefix, ...values } = entry;
  return Object.entries(values).flatMap(([key, value]) => fieldsAt(key, value));
}
