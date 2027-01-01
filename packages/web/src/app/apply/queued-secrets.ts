// The secrets that queued applies set after their changes. An apply that sets
// some has a second file in the queue's folder, with the names still to set and
// never a typed value: only the tab one was typed in can write it. The filler
// value is no secret, so a later visit writes that, and the file also holds what
// was written of it until that is recorded. A version of the app that doesn't
// know such a file can't read it as an apply, and removes it.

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
import { type FillerRecords, type FillerSecret, savedFillerSecrets } from '../repositories/filler-secrets.js';
import { applyQueueFolder } from '../storage/kept-files.js';
import { sealedBox } from './sealed-box.js';
import type { SecretToWrite } from './secret-groups.js';
import { secretInWords, secretPlaceKey, SecretValues } from './secret-values.js';

const savedSecret = z.object({
  name: z.string(),
  environment: z.optional(z.string()),
  /** When GitHub said it was last set, as the review saw it. Left out for one that was missing. */
  reviewedSetAt: z.optional(z.string()),
  /** Set before GitHub is asked to write it, and taken back when GitHub answers that it didn't. */
  mayBeWritten: z.boolean(),
  /** It gets the filler value. A version of the app that doesn't know this asks for a value instead. */
  filler: z.optional(z.literal(true)),
});

const savedSecrets = z.object({
  account: z.string(),
  repository: z.string(),
  profileName: z.string(),
  position: z.number(),
  /** How many changes the apply writes before its secrets. */
  changes: z.number(),
  secretsSet: z.number(),
  /** Of those set, how many got the filler value. */
  fillersSet: z.optional(z.number()),
  secrets: z.array(savedSecret),
  /** The values went with the sign-in, not with the tab. */
  signInLost: z.boolean(),
  /** Only of an apply with filler, which a later visit writes by itself unless too much time has passed. */
  addedAt: z.optional(z.number()),
  /** Written, and not yet known to be recorded. */
  fillersToRecord: z.optional(savedFillerSecrets),
});

type Problem =
  | { readonly kind: 'refused'; readonly reason: string; readonly isRateLimit?: boolean }
  /** GitHub failed as it answered, or its answer never came. */
  | { readonly kind: 'not-confirmed'; readonly reason: string }
  /** GitHub doesn't have it as the review saw it. */
  | { readonly kind: 'changed-since-review'; readonly setAt: string | undefined }
  /** It has a value by now, which filler never replaces. */
  | { readonly kind: 'filler-kept-out' }
  /** It got filler, and shows as set all the same. */
  | { readonly kind: 'filler-not-recorded'; readonly reason: string };

type SecretToSet = z.infer<typeof savedSecret> & { readonly problem?: Problem | undefined };

/** Trying again would change nothing: there is only something to say. */
function isSettled({ problem }: SecretToSet): boolean {
  return problem?.kind === 'filler-kept-out' || problem?.kind === 'filler-not-recorded';
}

export interface SecretsOfApply extends Omit<z.infer<typeof savedSecrets>, 'secrets' | 'fillersToRecord'> {
  readonly id: string;
  readonly secrets: readonly SecretToSet[];
  readonly fillersToRecord?: readonly FillerSecret[] | undefined;
  /** Asked to try again, once its turn comes. */
  readonly waitsToTryAgain: boolean;
}

/** What an apply is to set besides its changes. */
export interface SecretsRequest {
  /** As the review saw them. */
  readonly secrets: readonly (NamedSecret & Pick<SecretToWrite, 'getsFiller'>)[];
  readonly values: SecretValues;
}

/** The changes of an apply are written, and some of its secrets aren't set. */
export class SecretsNotSetError extends Error {
  readonly changes: number;
  readonly secretsSet: number;
  readonly fillersSet: number;
  readonly secretsNotSet: readonly SecretPlace[];

  constructor(
    written: Pick<SecretsOfApply, 'changes' | 'secretsSet' | 'fillersSet' | 'secrets'>,
    whyTheyAreNotSet: string,
  ) {
    super(whyTheyAreNotSet);
    this.name = 'SecretsNotSetError';
    this.changes = written.changes;
    this.secretsSet = written.secretsSet;
    this.fillersSet = written.fillersSet ?? 0;
    this.secretsNotSet = written.secrets.map(({ name, environment }) => ({
      name,
      ...(environment === undefined ? {} : { environment }),
    }));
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
    case 'filler-kept-out':
      return secret.mayBeWritten
        ? `${name} has a value on GitHub, and Repotted can't tell whether that is the filler value, so it shows as set.`
        : `${name} was set on GitHub after you reviewed this apply, so it keeps that value and got no filler value.`;
    case 'filler-not-recorded':
      return `${name} got the filler value, but Repotted couldn't record that, so it shows as set: ${problem.reason}.`;
  }
}

function whatEnded({ signInLost }: SecretsOfApply): string {
  return signInLost ? 'Your sign-in ended' : 'The page closed';
}

function valuesGoneInWords(apply: SecretsOfApply, secrets: readonly SecretToSet[]): string {
  const sentences = [
    { secrets: secrets.filter((secret) => !secret.mayBeWritten), when: 'before', state: 'set' },
    { secrets: secrets.filter((secret) => secret.mayBeWritten), when: 'while', state: 'being set' },
  ].flatMap(({ secrets: these, when, state }) =>
    these.length === 0 ? [] : [`${when} ${listed(these)} ${these.length === 1 ? 'was' : 'were'} ${state}`],
  );
  return `${whatEnded(apply)} ${sentences.join(', and ')}, and Repotted doesn't keep values. Enter ${secrets.length === 1 ? 'it' : 'them'} again.`;
}

function allBut(secrets: readonly SecretToSet[], secret: SecretPlace): readonly SecretToSet[] {
  return secrets.filter((other) => secretPlaceKey(other) !== secretPlaceKey(secret));
}

function hasNothingLeft({
  secrets,
  fillersToRecord = [],
}: Pick<SecretsOfApply, 'secrets' | 'fillersToRecord'>): boolean {
  return secrets.length + fillersToRecord.length === 0;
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
  readonly assignments: { readonly fillers: FillerRecords };
}

export class QueuedSecrets {
  readonly #options: QueuedSecretsOptions;
  readonly #applies = signal<readonly SecretsOfApply[]>([]);
  readonly #valuesByApply = new Map<string, SecretValues>();
  /** The applies with written fillers whose record this visit has tried to save. */
  readonly #recorded = new Set<string>();

  constructor(options: QueuedSecretsOptions) {
    this.#options = options;
  }

  /** Those with a secret left, not those that only have something to record. */
  readonly applies = computed(() => this.#applies.value.filter(({ secrets }) => secrets.length > 0));

  /** Whether closing the tab would lose a typed value that is still to be written. */
  readonly holdsTyped = computed(() => this.applies.value.some(({ id }) => this.#holdsTypedOf(id)));

  of(id: string): SecretsOfApply | undefined {
    return this.applies.value.find((apply) => apply.id === id);
  }

  #holdsTypedOf(id: string): boolean {
    return this.#valuesByApply.get(id)?.holdsTyped === true;
  }

  /** What the apply's next turn writes, or tries to. */
  toSetOf({ id, secrets }: SecretsOfApply): readonly SecretToSet[] {
    return secrets.filter((secret) =>
      secret.filler === true ? !isSettled(secret) : this.#valuesByApply.get(id)?.hasValueFor(secret) === true,
    );
  }

  /** Whether something in it can be set only once the person enters its value again. */
  lacksValues(apply: SecretsOfApply): boolean {
    return this.#withoutValue(apply).length > 0;
  }

  #withoutValue(apply: SecretsOfApply): readonly SecretToSet[] {
    const toSet = this.toSetOf(apply);
    return apply.secrets.filter((secret) => secret.filler !== true && !toSet.includes(secret));
  }

  /** Why the secrets left of an apply aren't set, once their turn has come. */
  whyNotSet(apply: SecretsOfApply): string {
    const withoutValue = this.#withoutValue(apply);
    const cutOff = apply.secrets.filter((secret) => secret.filler === true && secret.problem === undefined);
    return [
      ...apply.secrets.flatMap((secret) =>
        secret.problem === undefined || withoutValue.includes(secret) ? [] : [problemInWords(secret, secret.problem)],
      ),
      ...(cutOff.length === 0
        ? []
        : [`${whatEnded(apply)} before Repotted could confirm the filler value of ${listed(cutOff)}.`]),
      ...(withoutValue.length === 0 ? [] : [valuesGoneInWords(apply, withoutValue)]),
    ].join(' ');
  }

  /** Said beside **Try again**, which a page that shows its review again doesn't have. */
  whatTryingAgainDoes(apply: SecretsOfApply): string {
    return this.toSetOf(apply).some(({ problem }) => problem?.kind === 'changed-since-review')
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
      if (this.#applies.value.some((apply) => apply.id === id)) {
        continue;
      }
      const saved = await readFile(fileOf(id), 'utf8')
        .then((text) => savedSecrets.parse(JSON.parse(text)))
        .catch(() => undefined);
      if (saved === undefined || saved.account !== this.#options.account || hasNothingLeft(saved)) {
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
    apply: Pick<SecretsOfApply, 'repository' | 'profileName' | 'position' | 'changes' | 'addedAt'>,
  ): Promise<void> {
    const taken = new SecretValues();
    taken.takeFrom(values, secrets);
    this.#valuesByApply.set(id, taken);
    const added: SecretsOfApply = {
      ...apply,
      id,
      account: this.#options.account,
      addedAt: secrets.some(({ getsFiller }) => getsFiller) ? apply.addedAt : undefined,
      secretsSet: 0,
      signInLost: false,
      waitsToTryAgain: false,
      secrets: secrets.map((secret) => ({
        name: secret.name,
        environment: secret.environment,
        reviewedSetAt: secret.state === 'set' ? secret.updated_at : undefined,
        mayBeWritten: false,
        filler: secret.getsFiller ? true : undefined,
      })),
    };
    this.#applies.value = [...this.#applies.value, added];
    await this.#keep(added);
  }

  /**
   * Writes each value held for the apply and each filler value, and leaves out of it what is then set. One that fails
   * keeps its value and why, and doesn't stop the others. Throws only GitHub's refusal of the sign-in. What it records
   * of the fillers is committed after `commitAfter`.
   */
  async write(id: string, commitAfter: Promise<unknown>): Promise<void> {
    await this.#change(id, (apply) => ({ ...apply, waitsToTryAgain: false }));
    const apply = this.of(id);
    if (apply === undefined) {
      return;
    }
    const toSet = this.toSetOf(apply);
    const values = this.#valuesByApply.get(id) ?? new SecretValues();
    this.#valuesByApply.set(id, values);
    // Held like a typed one from here on, so whatever stops those stops it too.
    for (const secret of toSet.filter(({ filler }) => filler === true)) {
      values.useFillerFor(secret, true);
    }
    let rateLimit: Problem | undefined;
    for (const secret of toSet) {
      if (!values.hasValueFor(secret)) {
        continue;
      }
      const problem = rateLimit ?? (await this.#set(apply, secret, commitAfter));
      if (problem !== undefined) {
        await this.#changeSecret(id, secret, (current) => ({ ...current, problem }));
        rateLimit = problem.kind === 'refused' && problem.isRateLimit === true ? problem : undefined;
      }
    }
  }

  async #set(
    applyOfSecret: SecretsOfApply,
    secret: SecretToSet,
    commitAfter: Promise<unknown>,
  ): Promise<Problem | undefined> {
    const { github } = this.#options;
    const { id } = applyOfSecret;
    const repo = parseRepo(applyOfSecret.repository);
    let asked = false;
    try {
      const publicKey = await readSecretsPublicKey(github, repo, secret);
      // Read last, so that little time is left for someone else to set it unseen before the write.
      const live = await this.#readSetAt(applyOfSecret, secret);
      if ('reason' in live) {
        return { kind: 'refused', reason: live.reason };
      }
      const { setAt } = live;
      if (secret.filler === true && setAt !== undefined) {
        this.#valuesByApply.get(id)?.forget(secret);
        return { kind: 'filler-kept-out' };
      }
      if (setAt !== secret.reviewedSetAt && !secret.mayBeWritten) {
        return { kind: 'changed-since-review', setAt };
      }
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
    if (secret.filler === true) {
      return this.#recordFiller(applyOfSecret, secret, commitAfter);
    }
    this.#options.assignments.fillers.forget(applyOfSecret.repository, secret, commitAfter);
    await this.#change(id, (apply) => ({
      ...apply,
      secretsSet: apply.secretsSet + 1,
      secrets: allBut(apply.secrets, secret),
    }));
    await this.#takeOutOfEarlierApplies(applyOfSecret, secret);
    return undefined;
  }

  async #readSetAt(
    { repository }: SecretsOfApply,
    secret: SecretPlace,
  ): Promise<{ readonly setAt: string | undefined } | { readonly reason: string }> {
    const live = await readSecrets(this.#options.github, parseRepo(repository), secret.environment);
    return live.available
      ? {
          setAt: live.secrets.find(({ name }) => variableOrSecretKey(name) === variableOrSecretKey(secret.name))
            ?.updated_at,
        }
      : { reason: live.reason };
  }

  /** Until the record is saved, the apply's file holds it, for the next visit to save. */
  async #recordFiller(
    applyOfSecret: SecretsOfApply,
    secret: SecretToSet,
    commitAfter: Promise<unknown>,
  ): Promise<Problem | undefined> {
    const { id, repository } = applyOfSecret;
    const setCounts = (apply: SecretsOfApply): Pick<SecretsOfApply, 'secretsSet' | 'fillersSet'> => ({
      secretsSet: apply.secretsSet + 1,
      fillersSet: (apply.fillersSet ?? 0) + 1,
    });
    const read = await this.#readSetAt(applyOfSecret, secret).catch((error: unknown) => {
      if (isSignedOut(error)) {
        throw error;
      }
      return { reason: reasonOf(error) };
    });
    let problem = 'reason' in read ? read.reason : "GitHub doesn't list it yet";
    if ('setAt' in read && read.setAt !== undefined) {
      const { name, environment } = secret;
      const filler: FillerSecret = { name, environment, setAt: read.setAt };
      const { isKept, saved } = this.#options.assignments.fillers.record(repository, filler, commitAfter);
      if (isKept) {
        this.#recorded.add(id);
        await this.#change(id, (apply) => ({
          ...apply,
          ...setCounts(apply),
          secrets: allBut(apply.secrets, secret),
          fillersToRecord: [...(apply.fillersToRecord ?? []), filler],
        }));
        this.#dropOnceRecorded(id, saved);
        return undefined;
      }
      problem = 'this browser refused to keep it';
    }
    await this.#change(id, (apply) => ({ ...apply, ...setCounts(apply) }));
    return { kind: 'filler-not-recorded', reason: problem };
  }

  #dropOnceRecorded(id: string, saved: Promise<boolean>): void {
    saved.then((isSaved) => (isSaved ? this.dropRecorded([id]) : undefined)).catch(() => undefined);
  }

  /** For when what was to be recorded is saved, or the person discarded it. */
  async dropRecorded(ids: readonly string[] = [...this.#recorded]): Promise<void> {
    await Promise.all(
      ids.map((id) => {
        this.#recorded.delete(id);
        return this.#change(id, (apply) => ({ ...apply, fillersToRecord: undefined }));
      }),
    );
  }

  /** For fillers that an earlier visit wrote and couldn't record. Asks GitHub nothing about them. */
  recordWrittenEarlier(): void {
    for (const { id, repository, fillersToRecord = [] } of this.#applies.peek()) {
      if (fillersToRecord.length > 0 && !this.#recorded.has(id)) {
        this.#recorded.add(id);
        const saves = fillersToRecord.map(
          (filler) => this.#options.assignments.fillers.record(repository, filler).saved,
        );
        this.#dropOnceRecorded(
          id,
          Promise.all(saves).then((saved) => saved.every((isSaved) => isSaved)),
        );
      }
    }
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

  /**
   * What GitHub was found to have instead of what was reviewed is then replaced, since the person was told of it, but
   * never by filler.
   */
  async tryAgain(id: string): Promise<void> {
    await this.#change(id, (apply) => ({
      ...apply,
      waitsToTryAgain: true,
      secrets: apply.secrets.map((secret) =>
        isSettled(secret)
          ? secret
          : {
              ...secret,
              problem: undefined,
              reviewedSetAt:
                secret.problem?.kind === 'changed-since-review' ? secret.problem.setAt : secret.reviewedSetAt,
            },
      ),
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
   * with the pages that had them, and writes no filler unasked.
   */
  async forgetAllValues(givenBack: readonly string[]): Promise<void> {
    const lost = this.applies.value
      .filter((apply) => this.toSetOf(apply).length > 0 || givenBack.includes(apply.id))
      .map(({ id }) => id);
    this.forgetValues([...this.#valuesByApply.keys()]);
    await Promise.all(lost.map((id) => this.#change(id, (apply) => ({ ...apply, signInLost: true }))));
  }

  /** Fillers that are written stay until they are recorded. */
  async remove(ids: readonly string[]): Promise<void> {
    this.forgetValues(ids);
    await Promise.all(
      ids.map((id) =>
        this.#applies.value.some((apply) => apply.id === id)
          ? this.#change(id, (apply) => ({ ...apply, secrets: [] }))
          : rm(fileOf(id), { force: true }),
      ),
    );
  }

  async #changeSecret(id: string, secret: SecretPlace, change: (secret: SecretToSet) => SecretToSet): Promise<void> {
    await this.#change(id, (apply) => ({
      ...apply,
      secrets: apply.secrets.map((other) => (secretPlaceKey(other) === secretPlaceKey(secret) ? change(other) : other)),
    }));
  }

  /** An apply that has left the queue meanwhile stays gone, and one with nothing left goes. */
  async #change(id: string, change: (apply: SecretsOfApply) => SecretsOfApply): Promise<void> {
    const apply = this.#applies.value.find((other) => other.id === id);
    if (apply === undefined) {
      return;
    }
    const changed = change(apply);
    if (changed.secrets.length === 0) {
      this.#valuesByApply.delete(id);
    }
    if (hasNothingLeft(changed)) {
      this.#applies.value = this.#applies.value.filter((other) => other !== apply);
      await rm(fileOf(id), { force: true });
      return;
    }
    this.#applies.value = this.#applies.value.map((other) => (other.id === id ? changed : other));
    await this.#keep(changed);
  }

  /** Keeps what the file's schema names and nothing else. */
  async #keep(apply: SecretsOfApply): Promise<void> {
    const file = JSON.stringify(savedSecrets.parse(apply));
    await mkdir(applyQueueFolder, { recursive: true });
    if (this.#applies.value.some(({ id }) => id === apply.id)) {
      await writeFile(fileOf(apply.id), file);
    }
  }
}
