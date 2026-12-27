import { computed, type ReadonlySignal, signal } from '@preact/signals';
import { environmentKey, type SecretPlace, variableOrSecretKey } from '@repotted/core';

const mostKilobytes = 48;

/** Stands in for a value that is still to come. No secret, so unlike a typed value it can be saved and shown. */
export const fillerValue = 'REPOTTED_FILLER_REPLACE_ME';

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

/** Where a typed value goes: one repository, or, in a review of several, all that are selected unless it names one. */
export interface ValuePlace extends SecretPlace {
  readonly repository?: string | undefined;
}

export function valuePlaceKey(place: ValuePlace): string {
  return JSON.stringify([secretPlaceKey(place), place.repository?.toLowerCase() ?? null]);
}

export function valuePlaceInWords(place: ValuePlace): string {
  return `${secretInWords(place)}${place.repository === undefined ? '' : ` in ${place.repository}`}`;
}

/** As `gh secret set` does: a value pasted or read from a file often ends in a line break that is no part of it. */
function withoutTrailingLineBreaks(typed: string): string {
  let end = typed.length;
  while (end > 0 && ['\n', '\r'].includes(typed.charAt(end - 1))) {
    end -= 1;
  }
  return typed.slice(0, end);
}

/** Follows words that count secrets, such as "2 secrets", to say how many of them get the filler value. */
export function fillersInWords(secrets: number, fillers: number): string {
  return fillers === 0 ? '' : `${fillers === secrets ? '' : `, ${fillers}`} with a filler value`;
}

function valueIn(typed: string): string | undefined {
  const value = withoutTrailingLineBreaks(typed);
  return value === '' ? undefined : value;
}

/**
 * What was typed for each secret. It lives in this tab's memory alone and is never saved, so it is out of reach of
 * everything that copies or prints an object: JSON, a string and a structured clone of it hold nothing.
 */
export class SecretValues {
  /** Behind a function, since whatever is computed from a signal keeps a way back to what the signal holds. */
  readonly #typed = signal((): ReadonlyMap<string, string> => new Map());
  readonly #placesWithValue = this.#placesWhere((value) => value !== undefined);
  readonly #placesWithFiller = this.#placesWhere((value) => value === fillerValue);

  /** By way of a text, which stays the same while a value is typed on, so what depends on it alone isn't drawn on every key. */
  #placesWhere(matches: (value: string | undefined) => boolean): ReadonlySignal<ReadonlySet<string>> {
    const keys = computed(() =>
      [...this.#typed.value()].flatMap(([key, typed]) => (matches(valueIn(typed)) ? [key] : [])).join('\n'),
    );
    return computed(() => new Set(keys.value.split('\n').filter((key) => key !== '')));
  }

  #keep(typedByPlace: ReadonlyMap<string, string>): void {
    this.#typed.value = () => typedByPlace;
  }

  /** Also what has no value to write, such as an empty line. */
  get isEmpty(): boolean {
    return this.#typed.value().size === 0;
  }

  /** Whether it holds something that is lost with it, which filler isn't. */
  get holdsTyped(): boolean {
    return this.#typed.value().size > this.#placesWithFiller.value.size;
  }

  typedFor(place: ValuePlace): string {
    return this.#typed.value().get(valuePlaceKey(place)) ?? '';
  }

  /** What would be written, or undefined when nothing would. */
  valueFor(place: ValuePlace): string | undefined {
    return valueIn(this.typedFor(place));
  }

  hasValueFor(place: ValuePlace): boolean {
    return this.#placesWithValue.value.has(valuePlaceKey(place));
  }

  usesFillerFor(place: ValuePlace): boolean {
    return this.#placesWithFiller.value.has(valuePlaceKey(place));
  }

  /** Takes the place of what is typed, as typing takes the place of the filler. */
  useFillerFor(place: ValuePlace, usesFiller: boolean): void {
    this.type(place, usesFiller ? fillerValue : '');
  }

  forgetFillersOf(places: readonly ValuePlace[]): void {
    for (const place of places.filter((each) => this.usesFillerFor(each))) {
      this.forget(place);
    }
  }

  /** Typed for a place that isn't among those used. Filler is no loss. */
  countUnused(used: readonly ValuePlace[]): number {
    const usedKeys = new Set(used.map(valuePlaceKey));
    return [...this.#placesWithValue.value].filter(
      (key) => !usedKeys.has(key) && !this.#placesWithFiller.value.has(key),
    ).length;
  }

  problemWith(place: ValuePlace): string | undefined {
    const bytes = new TextEncoder().encode(this.valueFor(place) ?? '').length;
    return bytes > mostKilobytes * 1024
      ? `GitHub takes up to ${mostKilobytes} KB, and this is ${Math.ceil(bytes / 102.4) / 10} KB. Shorten it to apply.`
      : undefined;
  }

  type(place: ValuePlace, typed: string): void {
    const next = new Map(this.#typed.peek()());
    if (typed === '') {
      next.delete(valuePlaceKey(place));
    } else {
      next.set(valuePlaceKey(place), typed);
    }
    this.#keep(next);
  }

  forget(place: ValuePlace): void {
    this.type(place, '');
  }

  forgetAll(): void {
    this.#keep(new Map());
  }

  forgetAllBut(places: readonly ValuePlace[]): void {
    const kept = new Set(places.map(valuePlaceKey));
    this.#keep(new Map([...this.#typed.peek()()].filter(([key]) => kept.has(key))));
  }

  /** Moves what was typed out of `other`, for the places or for all, so a value is never held twice. */
  takeFrom(other: SecretValues, places?: readonly ValuePlace[]): void {
    const typed = [...other.#typed.peek()()];
    const keys = places?.map(valuePlaceKey) ?? typed.map(([key]) => key);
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
