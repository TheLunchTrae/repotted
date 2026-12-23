import { computed, signal } from '@preact/signals';

import { messageOf } from '../failure.js';

export interface ChangingFolder {
  readonly path: string;
  readonly is: 'Creating' | 'Renaming' | 'Reordering' | 'Deleting';
}

/** A move, a delete or a change of folders that the config repository gets while the user goes on with other things. */
export interface BackgroundChange {
  readonly id: number;
  /** As its commit is named. */
  readonly name: string;
  /** The files that leave their place, which can't be edited meanwhile. */
  readonly files: ReadonlySet<string>;
  readonly filesAre: 'Moving' | 'Deleting';
  /** The folder this is about, if any, by path in the profiles folder. */
  readonly folder?: ChangingFolder | undefined;
  readonly status: 'waiting' | 'writing' | 'failed';
  readonly problem?: string;
}

interface Requested {
  /**
   * Calls `startsWriting` right before it writes, with the files that leave
   * their place, which may be others than when it was asked for. Answers why
   * it couldn't, having changed nothing.
   */
  readonly make: (startsWriting: (files: ReadonlySet<string>) => void) => Promise<string | undefined>;
  readonly onMade: () => void;
}

export class BackgroundChanges {
  readonly list = signal<readonly BackgroundChange[]>([]);
  readonly underWay = computed(() => this.list.value.filter((change) => change.status !== 'failed'));
  readonly #requested = new Map<number, Requested>();
  #lastId = 0;

  changeTo(file: string): BackgroundChange | undefined {
    return this.underWay.value.find((change) => change.files.has(file));
  }

  changeToFolder(path: string): ChangingFolder | undefined {
    return this.underWay.value.find(({ folder }) => folder?.path === path)?.folder;
  }

  start(change: Pick<BackgroundChange, 'name' | 'files' | 'filesAre' | 'folder'>, requested: Requested): Promise<void> {
    this.#lastId += 1;
    const id = this.#lastId;
    this.#requested.set(id, requested);
    this.list.value = [...this.list.value, { ...change, id, status: 'waiting' }];
    return this.#make(id);
  }

  async tryAgain(id: number): Promise<void> {
    if (this.list.value.find((change) => change.id === id)?.status === 'failed') {
      this.#update(id, { status: 'waiting' });
      await this.#make(id);
    }
  }

  dismiss(id: number): void {
    this.#requested.delete(id);
    this.list.value = this.list.value.filter((change) => change.id !== id);
  }

  /** The profiles are kept elsewhere now, where trying again would change other files. */
  dismissFailed(): void {
    for (const { id } of this.list.value.filter((change) => change.status === 'failed')) {
      this.dismiss(id);
    }
  }

  async #make(id: number): Promise<void> {
    const requested = this.#requested.get(id);
    if (requested === undefined) {
      return;
    }
    const problem = await requested
      .make((files) => {
        this.#update(id, { status: 'writing', files });
      })
      .catch(messageOf);
    if (problem === undefined) {
      this.dismiss(id);
      requested.onMade();
    } else {
      this.#update(id, { status: 'failed', problem });
    }
  }

  #update(
    id: number,
    change: Pick<BackgroundChange, 'status' | 'problem'> & Partial<Pick<BackgroundChange, 'files'>>,
  ): void {
    this.list.value = this.list.value.map((item) => {
      if (item.id !== id) {
        return item;
      }
      const { problem: _before, ...others } = item;
      return { ...others, ...change };
    });
  }
}
