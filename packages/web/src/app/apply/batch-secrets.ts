import { computed, signal } from '@preact/signals';
import type { SecretPlace } from '@repotted/core';

import type { SecretsRequest } from './queued-secrets.js';
import { listedOrLeftOut, needsValue, type ReviewedSecret, type SecretToWrite } from './secret-groups.js';
import { secretPlaceKey, SecretValues, type ValuePlace, valuePlaceKey } from './secret-values.js';

export interface SecretOfRepository {
  readonly repository: string;
  readonly secret: ReviewedSecret;
}

/** One name in one place, the repository or an environment by name, in all the repositories that list it. */
export interface BatchSecret extends SecretPlace {
  readonly key: string;
  /** Those that need a value first. */
  readonly repositories: readonly SecretOfRepository[];
}

export interface SecretToSet {
  readonly repository: string;
  readonly secret: SecretToWrite;
  readonly value: ValuePlace;
}

interface ReviewedRepository {
  readonly repository: string;
  /** Undefined when the review doesn't say, as for one left out of the batch or that couldn't be compared. */
  readonly secrets: readonly ReviewedSecret[] | undefined;
  readonly leftOut: readonly string[];
}

interface Choices {
  /** Of a secret that is set everywhere, which nothing is asked for until then. */
  readonly isBeingChanged: boolean;
  readonly hasSeparateValues: boolean;
  /** By repository, in lower case, where the person or a typed value decided. */
  readonly selected: ReadonlyMap<string, boolean>;
}

const noChoices: Choices = { isBeingChanged: false, hasSeparateValues: false, selected: new Map() };

export function lacksSecret({ secret }: SecretOfRepository): boolean {
  return secret.state === 'missing';
}

export function holdsFiller({ secret }: SecretOfRepository): boolean {
  return secret.holdsFiller;
}

export function canBeSelected({ secret }: SecretOfRepository): boolean {
  return secret.lockReason === undefined;
}

function batchSecretsOf(repositories: readonly ReviewedRepository[]): readonly BatchSecret[] {
  const byPlace = Map.groupBy(
    repositories.flatMap(({ repository, secrets = [] }) => secrets.map((secret) => ({ repository, secret }))),
    ({ secret }) => secretPlaceKey(secret),
  );
  const isNeeded = ({ secret }: SecretOfRepository): boolean => needsValue(secret);
  const neededFirst = (left: SecretOfRepository, right: SecretOfRepository): number =>
    Number(isNeeded(right)) - Number(isNeeded(left));
  return [...byPlace]
    .flatMap(([key, listing]): BatchSecret[] => {
      const [first] = listing;
      return first === undefined
        ? []
        : [
            {
              key,
              name: first.secret.name,
              environment: first.secret.environment,
              repositories: listing.toSorted(neededFirst),
            },
          ];
    })
    .toSorted((left, right) => Number(right.repositories.some(isNeeded)) - Number(left.repositories.some(isNeeded)));
}

/**
 * What a batch asks for the secrets its repositories list, each once for all of them: which repositories get a value,
 * and whether it is one for all or one for each. What is typed stays in `values` until an apply takes it over.
 */
export class BatchSecrets {
  readonly values = new SecretValues();
  readonly #secrets = signal<readonly BatchSecret[]>([]);
  readonly #choices = signal<ReadonlyMap<string, Choices>>(new Map());
  readonly #startsOpen = signal(false);
  /** By repository, what its last review that says so listed, with what is left out for now and can be put back. */
  #listed: ReadonlyMap<string, readonly SecretPlace[]> = new Map();
  #handedOver: readonly SecretToSet[] = [];

  readonly list = computed(() => this.#secrets.value);

  /** Whether the review asked for a value as it was made, whatever is asked for since. */
  readonly startsOpen = computed(() => this.#startsOpen.value);

  /** What applying sets now. Never a value: `values` has those. */
  readonly toSet = computed((): readonly SecretToSet[] =>
    this.#secrets.value.flatMap((secret) =>
      this.isAskedFor(secret)
        ? secret.repositories
            .filter((item) => this.isSelected(secret, item))
            .map((item) => ({ ...item, value: this.valuePlaceOf(secret, item.repository) }))
            .filter(({ value }) => this.values.hasValueFor(value))
            .map((item) => ({
              ...item,
              secret: { ...item.secret, getsFiller: this.values.usesFillerFor(item.value) },
            }))
            .filter(({ secret: { state, getsFiller } }) => state === 'missing' || !getsFiller)
        : [],
    ),
  );

  /** Typed for nothing that applying sets now, such as one with no repository selected for it. */
  readonly unusedValues = computed(() => this.values.countUnused(this.toSet.value.map(({ value }) => value)));

  readonly #repositoriesToSet = computed(() => Map.groupBy(this.toSet.value, ({ repository }) => repository));

  readonly hasProblem = computed(() => {
    // One value can go to many repositories, and is long to look at each time a key is pressed.
    const places = new Map(this.toSet.value.map(({ value }) => [valuePlaceKey(value), value]));
    return [...places.values()].some((place) => this.values.problemWith(place) !== undefined);
  });

  toSetIn(repository: string): readonly SecretToSet[] {
    return this.#repositoriesToSet.value.get(repository) ?? [];
  }

  #choicesFor({ key }: BatchSecret): Choices {
    return this.#choices.value.get(key) ?? noChoices;
  }

  #choose({ key }: BatchSecret, choices: Partial<Choices>): void {
    this.#choices.value = new Map(this.#choices.peek()).set(key, {
      ...(this.#choices.peek().get(key) ?? noChoices),
      ...choices,
    });
  }

  isAskedFor(secret: BatchSecret): boolean {
    return secret.repositories.some((item) => needsValue(item.secret)) || this.#choicesFor(secret).isBeingChanged;
  }

  hasSeparateValues(secret: BatchSecret): boolean {
    return this.#choicesFor(secret).hasSeparateValues;
  }

  isSelected(batchSecret: BatchSecret, item: SecretOfRepository): boolean {
    return this.#isChosen(batchSecret, item) && !this.keepsItsValue(batchSecret, item);
  }

  #isChosen(batchSecret: BatchSecret, item: SecretOfRepository): boolean {
    return (
      canBeSelected(item) &&
      (this.#choicesFor(batchSecret).selected.get(item.repository.toLowerCase()) ?? needsValue(item.secret))
    );
  }

  /** While the one value for all is filler, which never replaces another. */
  keepsItsValue(batchSecret: BatchSecret, item: SecretOfRepository): boolean {
    const { name, environment } = batchSecret;
    return (
      !lacksSecret(item) && !this.hasSeparateValues(batchSecret) && this.values.usesFillerFor({ name, environment })
    );
  }

  /** Each place that filler can be used for, by the way of entering values that is shown. */
  readonly missingPlaces = computed((): readonly ValuePlace[] =>
    this.#secrets.value.flatMap((secret) => {
      const missing = secret.repositories.filter((item) => lacksSecret(item) && this.isSelected(secret, item));
      const places = missing.map(({ repository }) => this.valuePlaceOf(secret, repository));
      return this.hasSeparateValues(secret) ? places : places.slice(0, 1);
    }),
  );

  valuePlaceOf(secret: BatchSecret, repository: string): ValuePlace {
    const { name, environment } = secret;
    return this.hasSeparateValues(secret) ? { name, environment, repository } : { name, environment };
  }

  #holdsOneForAll({ name, environment }: BatchSecret): boolean {
    return this.values.hasValueFor({ name, environment });
  }

  #holdsSeparateValues({ name, environment, repositories }: BatchSecret): boolean {
    return repositories.some(({ repository }) => this.values.hasValueFor({ name, environment, repository }));
  }

  #holdsTypedValue({ name, environment, repositories }: BatchSecret): boolean {
    const places = [
      { name, environment },
      ...repositories.map(({ repository }) => ({ name, environment, repository })),
    ];
    return places.some((place) => this.values.hasValueFor(place) && !this.values.usesFillerFor(place));
  }

  /** Whether something is typed that the way of entering values now shown leaves unused. */
  holdsUnusedValues(secret: BatchSecret): boolean {
    return this.hasSeparateValues(secret) ? this.#holdsOneForAll(secret) : this.#holdsSeparateValues(secret);
  }

  /** Whether there is another way to enter values, or one to go back to. */
  canSwitchHowEntered(secret: BatchSecret): boolean {
    return secret.repositories.length > 1 || this.hasSeparateValues(secret) || this.holdsUnusedValues(secret);
  }

  select(secret: BatchSecret, repositories: readonly string[], isSelected: boolean): void {
    const { selected } = this.#choices.peek().get(secret.key) ?? noChoices;
    this.#choose(secret, {
      selected: new Map([...selected, ...repositories.map((name) => [name.toLowerCase(), isSelected] as const)]),
    });
  }

  /** Each way keeps what is typed in it, so going back finds it again. */
  separateValues(secret: BatchSecret, hasSeparateValues: boolean): void {
    this.#choose(secret, { hasSeparateValues });
  }

  startChanging(secret: BatchSecret): void {
    this.#choose(secret, { isBeingChanged: true });
  }

  keepAsSet(secret: BatchSecret): void {
    const { name, environment, key } = secret;
    this.values.forget({ name, environment });
    // Also those with the environment left out, whose fields are out of reach.
    for (const repository of this.#listed.keys()) {
      this.values.forget({ name, environment, repository });
    }
    this.#choices.value = new Map([...this.#choices.peek()].filter(([other]) => other !== key));
  }

  /** Keeps what is typed and selected for names still listed. */
  review(repositories: readonly ReviewedRepository[]): void {
    this.#keepSelectionsOfTypedValues();
    this.#listed = new Map(
      repositories.map(({ repository, secrets, leftOut }) => {
        const listedBefore = this.#listed.get(repository) ?? [];
        return [repository, secrets === undefined ? listedBefore : listedOrLeftOut(secrets, listedBefore, leftOut)];
      }),
    );
    const places = [...this.#listed].flatMap(([repository, listed]) =>
      listed.map(({ name, environment }) => ({ name, environment, repository })),
    );
    this.values.forgetAllBut([...places.map(({ name, environment }) => ({ name, environment })), ...places]);
    const listedKeys = new Set(places.map(secretPlaceKey));
    this.#choices.value = new Map([...this.#choices.peek()].filter(([key]) => listedKeys.has(key)));
    this.#secrets.value = batchSecretsOf(repositories);
    this.#deselectThoseSetBeforeFiller();
    this.values.forgetFillersOf(
      this.#secrets
        .peek()
        .flatMap(({ name, environment, repositories: listing }) => [
          ...(listing.some(lacksSecret) ? [] : [{ name, environment }]),
          ...listing.filter((item) => !lacksSecret(item)).map(({ repository }) => ({ name, environment, repository })),
        ]),
    );
    this.#startsOpen.value = this.#secrets.peek().some((secret) => this.isAskedFor(secret));
  }

  /** Filler was to go to what lacks the secret, so a value set by now is replaced only once it is selected again. */
  #deselectThoseSetBeforeFiller(): void {
    for (const secret of this.#secrets.peek()) {
      const { selected } = this.#choicesFor(secret);
      const setSince = secret.repositories
        .filter((item) => !lacksSecret(item) && this.values.usesFillerFor(this.valuePlaceOf(secret, item.repository)))
        .map(({ repository }) => repository.toLowerCase())
        .filter((repository) => selected.get(repository) === true);
      if (setSince.length > 0) {
        this.#choose(secret, { selected: new Map([...selected].filter(([name]) => !setSince.includes(name))) });
      }
    }
  }

  /**
   * Whoever typed a value saw which repositories get it, so a review that finds one set or missing by then changes none.
   * One that couldn't be selected was nobody's choice, so it starts afresh once it can be.
   */
  #keepSelectionsOfTypedValues(): void {
    for (const secret of this.#secrets.peek().filter((each) => this.#holdsTypedValue(each))) {
      this.#choose(secret, {
        isBeingChanged: true,
        selected: new Map([
          ...this.#choicesFor(secret).selected,
          ...secret.repositories
            .filter(canBeSelected)
            .map((item) => [item.repository.toLowerCase(), this.#isChosen(secret, item)] as const),
        ]),
      });
    }
  }

  /** By repository, what to set there. What an apply takes over is no longer held here. */
  handOver(): ReadonlyMap<string, SecretsRequest> {
    this.#handedOver = this.toSet.peek();
    const requests = new Map(
      [...this.#repositoriesToSet.peek()].map(([repository, toSet]) => {
        const values = new SecretValues();
        for (const { secret, value } of toSet) {
          values.type(secret, this.values.typedFor(value));
        }
        return [repository, { secrets: toSet.map(({ secret }) => secret), values }] as const;
      }),
    );
    for (const { value } of this.#handedOver) {
      this.values.forget(value);
    }
    return requests;
  }

  /** By repository, what an apply took over and didn't write. Only those stay selected for it. */
  takeBack(notWritten: ReadonlyMap<string, SecretValues>): void {
    const typedAgainFor = ({ repository, secret }: SecretToSet): string =>
      notWritten.get(repository)?.typedFor(secret) ?? '';
    for (const batchSecret of this.#secrets.peek()) {
      const handedOver = this.#handedOver.filter(({ value }) => secretPlaceKey(value) === batchSecret.key);
      if (handedOver.length === 0) {
        continue;
      }
      for (const item of handedOver) {
        const typed = typedAgainFor(item);
        if (typed !== '') {
          this.values.type(item.value, typed);
        }
        this.select(batchSecret, [item.repository], typed !== '');
      }
      this.#choose(batchSecret, { isBeingChanged: handedOver.some((item) => typedAgainFor(item) !== '') });
    }
    this.#handedOver = [];
  }

  forgetAll(): void {
    this.values.forgetAll();
    this.#secrets.value = [];
    this.#choices.value = new Map();
    this.#startsOpen.value = false;
    this.#listed = new Map();
    this.#handedOver = [];
  }
}
