import { computed, type ReadonlySignal, signal } from '@preact/signals';

import { repositoryFoldersKey } from '../preferences/preference-changes.js';
import { joinedParts, partsOf } from './assigned-variables.js';
import type { Repositories } from './repositories.js';
import { isSameList } from './saved-assignments.js';

/** Shows what is saved now until it is edited, so what someone else saves meanwhile is never saved over unseen. */
class EditableSetting<Value> {
  readonly #saved: ReadonlySignal<Value>;
  readonly #isSame: (left: Value, right: Value) => boolean;
  readonly #edited = signal<{ readonly value: Value } | undefined>(undefined);

  constructor(saved: () => Value, isSame: (left: Value, right: Value) => boolean) {
    this.#saved = computed(saved);
    this.#isSame = isSame;
  }

  get value(): Value {
    return this.#edited.value === undefined ? this.#saved.value : this.#edited.value.value;
  }

  set value(value: Value) {
    this.#edited.value = this.#isSame(value, this.#saved.value) ? undefined : { value };
  }

  /** Undefined unless it was edited. */
  get edited(): Value | undefined {
    return this.#edited.value?.value;
  }
}

export class FolderSettings {
  readonly layers: EditableSetting<readonly string[]>;
  readonly variables: EditableSetting<readonly string[]>;
  readonly applyOnMove: EditableSetting<boolean>;
  readonly saving = signal<'save' | 'save-and-apply' | undefined>(undefined);
  readonly error = signal<string | undefined>(undefined);

  readonly #name: string;
  readonly #repositories: Repositories;
  readonly #closed = signal(false);

  constructor(name: string, repositories: Repositories) {
    this.#name = name;
    this.#repositories = repositories;
    const saved = computed(() => partsOf(repositories.folder(name)?.profiles ?? [], repositories.isVariable));
    this.layers = new EditableSetting(() => saved.value.profiles, isSameList);
    this.variables = new EditableSetting(() => saved.value.variables, isSameList);
    this.applyOnMove = new EditableSetting(() => repositories.folder(name)?.applyProfilesOnMove ?? false, Object.is);
  }

  readonly count = computed(() => this.#repositories.folder(this.#name)?.repositories.length ?? 0);
  /** Saved here, and not yet in the repository that keeps the settings. */
  readonly onItsWay = computed(() => this.#repositories.preferences.hasPending(repositoryFoldersKey));
  /** The one list both are saved as. */
  readonly #assigned = computed(() =>
    joinedParts(this.#repositories.folder(this.#name)?.profiles ?? [], {
      profiles: this.layers.value,
      variables: this.variables.value,
    }),
  );
  readonly edited = computed(() => {
    const current = this.#repositories.folder(this.#name);
    return (
      this.applyOnMove.value !== (current?.applyProfilesOnMove ?? false) ||
      !isSameList(this.#assigned.value, current?.profiles ?? [])
    );
  });
  readonly dirty = computed(() => this.onItsWay.value || this.edited.value);
  readonly canSave = computed(() => !this.#closed.value && this.saving.value === undefined && this.dirty.value);
  readonly #hasSomethingToApply = computed(() => this.count.value > 0 && this.#assigned.value.length > 0);
  readonly canSaveAndApply = computed(() => this.canSave.value && this.#hasSomethingToApply.value);
  readonly canApply = computed(
    () =>
      !this.#closed.value && this.saving.value === undefined && !this.dirty.value && this.#hasSomethingToApply.value,
  );

  async save(andApply: boolean): Promise<boolean> {
    if (!(andApply ? this.canSaveAndApply.value : this.canSave.value)) {
      return false;
    }
    this.saving.value = andApply ? 'save-and-apply' : 'save';
    this.error.value = undefined;
    try {
      const saving = this.#repositories.setFolderProfiles(this.#name, {
        profiles: this.layers.edited,
        variables: this.variables.edited,
        applyProfilesOnMove: this.applyOnMove.edited,
      });
      const saved = await (andApply ? saving : this.#repositories.preferences.wasKept(repositoryFoldersKey, saving));
      if (this.#closed.value) {
        return false;
      }
      if (!saved) {
        this.error.value =
          this.#repositories.preferences.error.value ?? "Couldn't save your folder settings. Try again.";
        return false;
      }
      if (this.#repositories.folder(this.#name) === undefined) {
        this.error.value = 'This folder no longer exists.';
        return false;
      }
      if (andApply && this.dirty.value) {
        this.error.value = 'Folder settings changed while saving. Save the displayed settings again before applying.';
        return false;
      }
      return andApply ? this.#review() : true;
    } finally {
      this.saving.value = undefined;
    }
  }

  apply(): boolean {
    return this.canApply.value && this.#review();
  }

  /** So one that moved is no change to save, and none is saved back under its old path. */
  follow(pathNow: (path: string) => string | undefined): void {
    for (const part of [this.layers, this.variables]) {
      if (part.edited !== undefined) {
        part.value = part.edited.map(pathNow).filter((path) => path !== undefined);
      }
    }
  }

  close(): void {
    this.#closed.value = true;
  }

  #review(): boolean {
    this.error.value = this.#repositories.reviewFolderProfiles(this.#name);
    return this.error.value === undefined;
  }
}
