import { computed, signal } from '@preact/signals';
import { tidiedProfileText } from '@repotted/core';
import { parse } from 'yaml';

import { readFile, writeFile } from '../../engine/files.js';
import { basename } from '../../engine/path.js';
import { messageOf } from '../failure.js';
import { withMembers } from '../with-members.js';
import { variablesLikeSecretsAmong, variablesSetIn } from './variables.js';

/** The engine's reason without its marks, and with the file by its name, since the editor shows it beside that profile. */
export function reasonOf(error: unknown, file: string): string {
  return messageOf(error)
    .replaceAll(file, basename(file))
    .replaceAll('✖ ', '')
    .replaceAll(/\s*→ at /gu, ', at ');
}

function variablesInValidYaml(text: string): ReturnType<typeof variablesSetIn> {
  try {
    return variablesSetIn(parse(text));
  } catch {
    return [];
  }
}

function withoutWhitespace(text: string): string {
  return text.replaceAll(/\s/gu, '');
}

export class ProfileRepair {
  readonly file: string;
  readonly text;
  readonly problem;
  readonly checking = signal(false);
  readonly saving = signal(false);
  readonly saveError = signal<string | undefined>(undefined);
  readonly #original;
  readonly #checkText: (text: string) => Promise<void>;
  readonly #valuesSaidNotToBeSecrets = signal<ReadonlySet<string>>(new Set());
  #check = 0;

  constructor(file: string, text: string, problem: string, checkText: (text: string) => Promise<void>) {
    this.file = file;
    this.#checkText = checkText;
    this.text = signal(text);
    this.#original = signal(text);
    this.problem = signal<string | undefined>(problem);
  }

  readonly dirty = computed(() => this.text.value !== this.#original.value);
  /** Leaves out what the file held already, which its text says even while it isn't valid YAML. */
  readonly variablesLikeSecrets = computed(() => {
    const held = withoutWhitespace(this.#original.value);
    return variablesLikeSecretsAmong(variablesInValidYaml(this.text.value), (value) =>
      this.#valuesSaidNotToBeSecrets.value.has(value),
    ).filter(({ value }) => !held.includes(withoutWhitespace(value)));
  });
  readonly canSave = computed(
    () =>
      this.dirty.value &&
      !this.checking.value &&
      this.problem.value === undefined &&
      this.variablesLikeSecrets.value.every(({ saidNotToBeSecret }) => saidNotToBeSecret) &&
      !this.saving.value,
  );

  /** Lasts for that value until the file is read again. */
  sayWhetherSecret(value: string, isSecret: boolean): void {
    this.#valuesSaidNotToBeSecrets.value = withMembers(this.#valuesSaidNotToBeSecrets.value, [value], !isSecret);
  }

  async type(text: string): Promise<void> {
    this.text.value = text;
    this.saveError.value = undefined;
    await this.check();
  }

  async check(): Promise<void> {
    const turn = (this.#check += 1);
    this.checking.value = true;
    try {
      await this.#checkText(this.text.value);
      if (turn === this.#check) {
        this.problem.value = undefined;
      }
    } catch (error) {
      if (turn === this.#check) {
        this.problem.value = reasonOf(error, this.file);
      }
    } finally {
      if (turn === this.#check) {
        this.checking.value = false;
      }
    }
  }

  async save(write: (work: () => Promise<void>) => Promise<void>): Promise<void> {
    if (!this.canSave.value) {
      return;
    }
    const text = this.text.value;
    this.saving.value = true;
    this.saveError.value = undefined;
    try {
      await write(async () => {
        await this.#checkText(text);
        if ((await readFile(this.file, 'utf8')) !== this.#original.value) {
          throw new Error('The profile changed elsewhere. Copy your corrections, then reload before editing again.');
        }
        const cleaned = tidiedProfileText(text);
        await writeFile(this.file, cleaned);
        this.#original.value = cleaned;
        if (this.text.value === text) {
          this.text.value = cleaned;
        }
      });
    } catch (error) {
      this.saveError.value = reasonOf(error, this.file);
    } finally {
      this.saving.value = false;
    }
    await this.check();
  }
}
