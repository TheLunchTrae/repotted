import { signal } from '@preact/signals';
import { environmentKey, type SecretPlace, variableOrSecretKey } from '@repotted/core';

const mostKilobytes = 48;

/** Tells the secrets of one repository apart, as GitHub does. */
export function secretPlaceKey({ name, environment }: SecretPlace): string {
  return JSON.stringify([environment === undefined ? null : environmentKey(environment), variableOrSecretKey(name)]);
}

/** What follows a secret's name to say where it is: nothing for the repository's own. */
export function environmentInWords({ environment }: SecretPlace): string {
  return environment === undefined ? '' : ` for ${environment}`;
}

export function secretInWords(secret: SecretPlace): string {
  return `${secret.name}${environmentInWords(secret)}`;
}

/** As `gh secret set` does: a value pasted or read from a file often ends in a line break that is no part of it. */
function withoutTrailingLineBreaks(typed: string): string {
  let end = typed.length;
  while (end > 0 && ['\n', '\r'].includes(typed.charAt(end - 1))) {
    end -= 1;
  }
  return typed.slice(0, end);
}

/**
 * What was typed for each secret. It lives in this tab's memory alone and is never saved, so it is out of reach of
 * everything that copies or prints an object: JSON, a string and a structured clone of it hold nothing.
 */
export class SecretValues {
  /** Behind a function, since whatever is computed from a signal keeps a way back to what the signal holds. */
  readonly #typed = signal((): ReadonlyMap<string, string> => new Map());

  #keep(typedByPlace: ReadonlyMap<string, string>): void {
    this.#typed.value = () => typedByPlace;
  }

  /** Also what has no value to write, such as an empty line. */
  get isEmpty(): boolean {
    return this.#typed.value().size === 0;
  }

  typedFor(place: SecretPlace): string {
    return this.#typed.value().get(secretPlaceKey(place)) ?? '';
  }

  /** What would be written, or undefined when nothing would. */
  valueFor(place: SecretPlace): string | undefined {
    const value = withoutTrailingLineBreaks(this.typedFor(place));
    return value === '' ? undefined : value;
  }

  problemWith(place: SecretPlace): string | undefined {
    const bytes = new TextEncoder().encode(this.valueFor(place) ?? '').length;
    return bytes > mostKilobytes * 1024
      ? `GitHub takes up to ${mostKilobytes} KB, and this is ${Math.ceil(bytes / 102.4) / 10} KB. Shorten it to apply.`
      : undefined;
  }

  type(place: SecretPlace, typed: string): void {
    const next = new Map(this.#typed.peek()());
    if (typed === '') {
      next.delete(secretPlaceKey(place));
    } else {
      next.set(secretPlaceKey(place), typed);
    }
    this.#keep(next);
  }

  forget(place: SecretPlace): void {
    this.type(place, '');
  }

  forgetAll(): void {
    this.#keep(new Map());
  }

  forgetAllBut(places: readonly SecretPlace[]): void {
    const kept = new Set(places.map(secretPlaceKey));
    this.#keep(new Map([...this.#typed.peek()()].filter(([key]) => kept.has(key))));
  }

  /** Moves what was typed out of `other`, for the places or for all, so a value is never held twice. */
  takeFrom(other: SecretValues, places?: readonly SecretPlace[]): void {
    const typed = [...other.#typed.peek()()];
    const keys = places?.map(secretPlaceKey) ?? typed.map(([key]) => key);
    const isTaken = ([key]: readonly [string, string]): boolean => keys.includes(key);
    this.#keep(new Map([...this.#typed.peek()(), ...typed.filter(isTaken)]));
    other.#keep(new Map(typed.filter((entry) => !isTaken(entry))));
  }

  toJSON(): undefined {
    return undefined;
  }

  toString(): string {
    return 'SecretValues';
  }
}
