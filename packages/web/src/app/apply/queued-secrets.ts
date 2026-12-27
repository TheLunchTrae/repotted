// The secrets that queued applies set after their changes. An apply that sets
// some has a second file in the queue's folder, with the names still to set and
// never a value: only the tab a value was typed in can write it. A version of
// the app that doesn't know such a file can't read it as an apply, and removes it.

import { computed, signal } from '@preact/signals';
import {
  fromBase64,
  type GitHub,
  GitHubError,
  type NamedSecret,
  parseRepo,
  readSecrets,
  readSecretsPublicKey,
  type SecretPlace,
  SecretWriteError,
  toBase64,
  variableOrSecretKey,
  writeSealedSecret,
} from '@repotted/core';
import * as z from 'zod/mini';

import { mkdir, readdir, readFile, rm, writeFile } from '../../engine/files.js';
import { isSignedOut } from '../account/account.js';
import { messageOf } from '../failure.js';
import { applyQueueFolder } from '../storage/kept-files.js';
import { sealedBox } from './sealed-box.js';
import { secretInWords, secretPlaceKey, SecretValues } from './secret-values.js';

const savedSecret = z.object({
  name: z.string(),
  environment: z.optional(z.string()),
  /** When GitHub said it was last set, as the review saw it. Left out for one that was missing. */
  reviewedSetAt: z.optional(z.string()),
  /** Set before GitHub is asked to write it, and taken back when GitHub answers that it didn't. */
  mayBeWritten: z.boolean(),
});

const savedSecrets = z.object({
  account: z.string(),
  repository: z.string(),
  profileName: z.string(),
  position: z.number(),
  /** How many changes the apply writes before its secrets. */
  changes: z.number(),
  secretsSet: z.number(),
  secrets: z.array(savedSecret),
  /** The values went with the sign-in, not with the tab. */
  signInLost: z.boolean(),
});

type Problem =
  | { readonly kind: 'refused'; readonly reason: string; readonly isRateLimit?: boolean }
  /** GitHub failed as it answered, or its answer never came. */
  | { readonly kind: 'not-confirmed'; readonly reason: string }
  /** GitHub doesn't have it as the review saw it. */
  | { readonly kind: 'changed-since-review'; readonly setAt: string | undefined };

type SecretToSet = z.infer<typeof savedSecret> & { readonly problem?: Problem | undefined };

export interface SecretsOfApply extends Omit<z.infer<typeof savedSecrets>, 'secrets'> {
  readonly id: string;
  readonly secrets: readonly SecretToSet[];
  /** Asked to try again, once its turn comes. */
  readonly waitsToTryAgain: boolean;
}

/** What an apply is to set besides its changes. */
export interface SecretsRequest {
  /** As the review saw them. */
  readonly secrets: readonly NamedSecret[];
  readonly values: SecretValues;
}

/** The changes of an apply are written, and some of its secrets aren't set. */
export class SecretsNotSetError extends Error {
  readonly changes: number;
  readonly secretsSet: number;

  constructor(written: { readonly changes: number; readonly secretsSet: number }, secretsNotSet: string) {
    super(secretsNotSet);
    this.name = 'SecretsNotSetError';
    this.changes = written.changes;
    this.secretsSet = written.secretsSet;
  }
}

const fileSuffix = '.secrets.json';

export function idOfSecretsFile(name: string): string | undefined {
  return name.endsWith(fileSuffix) ? name.slice(0, -fileSuffix.length) : undefined;
}

function fileOf(id: string): string {
  return `${applyQueueFolder}/${id}${fileSuffix}`;
}

function listed(secrets: readonly SecretPlace[]): string {
  return new Intl.ListFormat('en').format(secrets.map(secretInWords));
}

function reasonOf(error: unknown): string {
  return (error instanceof SecretWriteError ? error.reason : messageOf(error)).replace(/\.$/u, '');
}

function problemInWords(secret: SecretToSet, problem: Problem): string {
  const name = secretInWords(secret);
  switch (problem.kind) {
    case 'refused':
      return secret.mayBeWritten
        ? `This try didn't set ${name}: ${problem.reason}. An earlier one may have.`
        : `${name} wasn't set: ${problem.reason}.`;
    case 'not-confirmed':
      return `GitHub didn't confirm ${name}, so it may or may not be set: ${problem.reason}.`;
    case 'changed-since-review':
      return `${name} was ${
        problem.setAt === undefined ? 'deleted' : secret.reviewedSetAt === undefined ? 'set' : 'changed'
      } on GitHub after you reviewed this apply, so your value wasn't written.`;
  }
}

function valuesGoneInWords({ secrets, signInLost }: SecretsOfApply): string {
  const what = signInLost ? 'Your sign-in ended' : 'The page closed';
  const sentences = [
    { secrets: secrets.filter((secret) => !secret.mayBeWritten), when: 'before', state: 'set' },
    { secrets: secrets.filter((secret) => secret.mayBeWritten), when: 'while', state: 'being set' },
  ].flatMap(({ secrets: these, when, state }) =>
    these.length === 0 ? [] : [`${when} ${listed(these)} ${these.length === 1 ? 'was' : 'were'} ${state}`],
  );
  return `${what} ${sentences.join(', and ')}, and Repotted doesn't keep values. Enter ${secrets.length === 1 ? 'it' : 'them'} again.`;
}

function allBut(secrets: readonly SecretToSet[], secret: SecretPlace): readonly SecretToSet[] {
  return secrets.filter((other) => secretPlaceKey(other) !== secretPlaceKey(secret));
}

function answeredWithoutWriting(error: unknown): boolean {
  return (
    error instanceof SecretWriteError &&
    error.cause instanceof GitHubError &&
    error.cause.receivedResponse &&
    error.cause.status < 500
  );
}

interface QueuedSecretsOptions {
  readonly github: GitHub;
  readonly account: string;
  readonly filesKept: () => Promise<void>;
}

export class QueuedSecrets {
  readonly #options: QueuedSecretsOptions;
  readonly #applies = signal<readonly SecretsOfApply[]>([]);
  readonly #valuesByApply = new Map<string, SecretValues>();

  constructor(options: QueuedSecretsOptions) {
    this.#options = options;
  }

  readonly applies = computed(() => this.#applies.value);

  /** Whether closing the tab would lose a value that is still to be written. */
  readonly holdsValues = computed(() => this.#applies.value.some(({ id }) => this.holdsValuesOf(id)));

  of(id: string): SecretsOfApply | undefined {
    return this.#applies.value.find((apply) => apply.id === id);
  }

  holdsValuesOf(id: string): boolean {
    return this.#valuesByApply.get(id)?.isEmpty === false;
  }

  /** Why the secrets left of an apply aren't set, once their turn has come. */
  whyNotSet(apply: SecretsOfApply): string {
    return this.holdsValuesOf(apply.id)
      ? apply.secrets
          .flatMap((secret) => (secret.problem === undefined ? [] : [problemInWords(secret, secret.problem)]))
          .join(' ')
      : valuesGoneInWords(apply);
  }

  /** Said beside **Try again**, which a page that shows its review again doesn't have. */
  whatTryingAgainDoes(apply: SecretsOfApply): string {
    return this.holdsValuesOf(apply.id) && apply.secrets.some(({ problem }) => problem?.kind === 'changed-since-review')
      ? 'Try again to write it anyway.'
      : '';
  }

  async load(): Promise<void> {
    const names = await readdir(applyQueueFolder, { withFileTypes: true }).then(
      (found) => found.map((item) => item.name),
      () => [],
    );
    const loaded: SecretsOfApply[] = [];
    for (const id of names.flatMap((name) => idOfSecretsFile(name) ?? [])) {
      if (this.of(id) !== undefined) {
        continue;
      }
      const saved = await readFile(fileOf(id), 'utf8')
        .then((text) => savedSecrets.parse(JSON.parse(text)))
        .catch(() => undefined);
      if (saved === undefined || saved.account !== this.#options.account || saved.secrets.length === 0) {
        await rm(fileOf(id), { force: true });
      } else {
        loaded.push({ ...saved, id, waitsToTryAgain: false });
      }
    }
    this.#applies.value = [...loaded, ...this.#applies.value].toSorted((left, right) => left.position - right.position);
  }

  /** Takes the values over, so whoever typed them no longer holds them. */
  async add(
    id: string,
    { secrets, values }: SecretsRequest,
    apply: Pick<SecretsOfApply, 'repository' | 'profileName' | 'position' | 'changes'>,
  ): Promise<void> {
    const taken = new SecretValues();
    taken.takeFrom(values, secrets);
    this.#valuesByApply.set(id, taken);
    const added: SecretsOfApply = {
      ...apply,
      id,
      account: this.#options.account,
      secretsSet: 0,
      signInLost: false,
      waitsToTryAgain: false,
      secrets: secrets.map((secret) => ({
        name: secret.name,
        environment: secret.environment,
        reviewedSetAt: secret.state === 'set' ? secret.updated_at : undefined,
        mayBeWritten: false,
      })),
    };
    this.#applies.value = [...this.#applies.value, added];
    await this.#keep(added);
  }

  /**
   * Writes each value held for the apply, and leaves out of it what is then set. One that fails keeps its value
   * and why, and doesn't stop the others. Throws only GitHub's refusal of the sign-in.
   */
  async write(id: string): Promise<void> {
    await this.#change(id, (apply) => ({ ...apply, waitsToTryAgain: false }));
    const apply = this.of(id);
    if (apply === undefined) {
      return;
    }
    let rateLimit: Problem | undefined;
    for (const secret of apply.secrets) {
      if (this.#valuesByApply.get(id)?.valueFor(secret) === undefined) {
        continue;
      }
      const problem = rateLimit ?? (await this.#set(apply, secret));
      if (problem !== undefined) {
        await this.#changeSecret(id, secret, (current) => ({ ...current, problem }));
        rateLimit = problem.kind === 'refused' && problem.isRateLimit === true ? problem : undefined;
      }
    }
  }

  async #set(applyOfSecret: SecretsOfApply, secret: SecretToSet): Promise<Problem | undefined> {
    const { github } = this.#options;
    const { id } = applyOfSecret;
    const repo = parseRepo(applyOfSecret.repository);
    let asked = false;
    try {
      const live = await readSecrets(github, repo, secret.environment);
      if (!live.available) {
        return { kind: 'refused', reason: live.reason };
      }
      const setAt = live.secrets.find(
        ({ name }) => variableOrSecretKey(name) === variableOrSecretKey(secret.name),
      )?.updated_at;
      if (setAt !== secret.reviewedSetAt && !secret.mayBeWritten) {
        return { kind: 'changed-since-review', setAt };
      }
      const publicKey = await readSecretsPublicKey(github, repo, secret);
      const valueStillHeld = (): string | undefined => this.#valuesByApply.get(id)?.valueFor(secret);
      const value = valueStillHeld();
      if (value === undefined) {
        return undefined;
      }
      const encrypted_value = toBase64(sealedBox(new TextEncoder().encode(value), fromBase64(publicKey.key)));
      await this.#changeSecret(id, secret, (current) => ({ ...current, mayBeWritten: true }));
      await this.#options.filesKept();
      if (valueStillHeld() === undefined) {
        await this.#changeSecret(id, secret, (current) => ({ ...current, mayBeWritten: secret.mayBeWritten }));
        return undefined;
      }
      asked = true;
      await writeSealedSecret(github, repo, secret, { encrypted_value, key_id: publicKey.key_id });
    } catch (error) {
      const neverWritten = !asked || answeredWithoutWriting(error);
      if (neverWritten) {
        await this.#changeSecret(id, secret, (current) => ({ ...current, mayBeWritten: secret.mayBeWritten }));
      }
      const cause = error instanceof SecretWriteError ? error.cause : error;
      if (isSignedOut(cause)) {
        throw cause;
      }
      return neverWritten
        ? {
            kind: 'refused',
            reason: reasonOf(error),
            isRateLimit: cause instanceof GitHubError && cause.rateLimited,
          }
        : { kind: 'not-confirmed', reason: reasonOf(error) };
    }
    this.#valuesByApply.get(id)?.forget(secret);
    await this.#change(id, (apply) => ({
      ...apply,
      secretsSet: apply.secretsSet + 1,
      secrets: allBut(apply.secrets, secret),
    }));
    await this.#takeOutOfEarlierApplies(applyOfSecret, secret);
    return undefined;
  }

  /** Trying one of those again would write its older value over the one that is now set. */
  async #takeOutOfEarlierApplies({ repository, position }: SecretsOfApply, secret: SecretPlace): Promise<void> {
    const earlier = this.#applies.value.filter(
      (apply) => apply.position < position && apply.repository.toLowerCase() === repository.toLowerCase(),
    );
    await this.takeOut(
      earlier.map(({ id }) => id),
      [secret],
    );
  }

  /** What else an apply has left to set stays with it. */
  async takeOut(ids: readonly string[], secrets: readonly SecretPlace[]): Promise<void> {
    const applies = this.#applies.value.filter(({ id }) => ids.includes(id));
    await Promise.all(
      applies.map(async ({ id, secrets: before }) => {
        const left = secrets.reduce(allBut, before);
        if (left.length < before.length) {
          for (const secret of secrets) {
            this.#valuesByApply.get(id)?.forget(secret);
          }
          await this.#change(id, (apply) => ({ ...apply, secrets: left }));
        }
      }),
    );
  }

  /** What GitHub was found to have instead of what was reviewed is then replaced, since the person was told of it. */
  async tryAgain(id: string): Promise<void> {
    await this.#change(id, (apply) => ({
      ...apply,
      waitsToTryAgain: true,
      secrets: apply.secrets.map(({ problem, ...secret }) => ({
        ...secret,
        reviewedSetAt: problem?.kind === 'changed-since-review' ? problem.setAt : secret.reviewedSetAt,
      })),
    }));
  }

  /** For a page that shows its review again, with the values still typed in it. */
  giveBackValues(ids: readonly string[], holderFor: (repository: string) => SecretValues): void {
    for (const apply of this.#applies.peek().filter(({ id }) => ids.includes(id))) {
      const held = this.#valuesByApply.get(apply.id);
      this.#valuesByApply.delete(apply.id);
      if (held !== undefined) {
        holderFor(apply.repository).takeFrom(held);
      }
    }
  }

  forgetValues(ids: readonly string[]): void {
    for (const id of ids) {
      this.#valuesByApply.get(id)?.forgetAll();
    }
  }

  /**
   * For a sign-in that ended. The names stay, so the next visit says which values are gone, those of `givenBack`
   * with the pages that had them.
   */
  async forgetAllValues(givenBack: readonly string[]): Promise<void> {
    const lost = this.#applies.value
      .map(({ id }) => id)
      .filter((id) => this.holdsValuesOf(id) || givenBack.includes(id));
    this.forgetValues([...this.#valuesByApply.keys()]);
    await Promise.all(lost.map((id) => this.#change(id, (apply) => ({ ...apply, signInLost: true }))));
  }

  async remove(ids: readonly string[]): Promise<void> {
    this.forgetValues(ids);
    this.#applies.value = this.#applies.value.filter((apply) => !ids.includes(apply.id));
    for (const id of ids) {
      this.#valuesByApply.delete(id);
    }
    await Promise.all(ids.map((id) => rm(fileOf(id), { force: true })));
  }

  async #changeSecret(id: string, secret: SecretPlace, change: (secret: SecretToSet) => SecretToSet): Promise<void> {
    await this.#change(id, (apply) => ({
      ...apply,
      secrets: apply.secrets.map((other) => (secretPlaceKey(other) === secretPlaceKey(secret) ? change(other) : other)),
    }));
  }

  /** An apply that has left the queue meanwhile stays gone, and one with no secret left goes. */
  async #change(id: string, change: (apply: SecretsOfApply) => SecretsOfApply): Promise<void> {
    const apply = this.of(id);
    if (apply === undefined) {
      return;
    }
    const changed = change(apply);
    if (changed.secrets.length === 0) {
      await this.remove([id]);
      return;
    }
    this.#applies.value = this.#applies.value.map((other) => (other.id === id ? changed : other));
    await this.#keep(changed);
  }

  /** Keeps what the file's schema names and nothing else. */
  async #keep(apply: SecretsOfApply): Promise<void> {
    const file = JSON.stringify(savedSecrets.parse(apply));
    await mkdir(applyQueueFolder, { recursive: true });
    if (this.of(apply.id) !== undefined) {
      await writeFile(fileOf(apply.id), file);
    }
  }
}
