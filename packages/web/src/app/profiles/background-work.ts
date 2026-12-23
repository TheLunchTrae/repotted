import { computed, type Signal, signal } from '@preact/signals';

import { messageOf } from '../failure.js';

interface Progress {
  readonly status: 'waiting' | 'under-way' | 'failed';
  readonly problem?: string;
}

/** What goes on behind the pages, with why it failed until it is tried again or dismissed. */
export type BackgroundWorkItem<Details> = Details & { readonly id: number; readonly progress: Progress };

interface Requested<Details> {
  /** Calls `begins` once its turn comes, with what is now known better than when it was asked for. Answers why it couldn't. */
  readonly make: (begins: (details?: Partial<Details>) => void) => Promise<string | undefined>;
  readonly onMade: () => void;
  readonly onStop?: () => void;
}

export class BackgroundWork<Details> {
  readonly list: Signal<readonly BackgroundWorkItem<Details>[]> = signal([]);
  readonly underWay = computed(() => this.list.value.filter((item) => item.progress.status !== 'failed'));
  readonly #requested = new Map<number, Requested<Details>>();
  #lastId = 0;

  start(details: Details, requested: Requested<Details>): Promise<void> {
    this.#lastId += 1;
    const id = this.#lastId;
    this.#requested.set(id, requested);
    this.list.value = [...this.list.value, { ...details, id, progress: { status: 'waiting' } }];
    return this.#make(id);
  }

  async tryAgain(id: number): Promise<void> {
    if (this.list.value.find((item) => item.id === id)?.progress.status === 'failed') {
      this.#update(id, { status: 'waiting' });
      await this.#make(id);
    }
  }

  dismiss(id: number): void {
    this.#requested.get(id)?.onStop?.();
    this.#requested.delete(id);
    this.list.value = this.list.value.filter((item) => item.id !== id);
  }

  stopAll(): void {
    for (const { id } of this.list.value) {
      this.dismiss(id);
    }
  }

  dismissFailed(): void {
    for (const { id } of this.list.value.filter((item) => item.progress.status === 'failed')) {
      this.dismiss(id);
    }
  }

  async #make(id: number): Promise<void> {
    const requested = this.#requested.get(id);
    if (requested === undefined) {
      return;
    }
    const problem = await requested
      .make((details) => {
        this.#update(id, { status: 'under-way' }, details);
      })
      .catch(messageOf);
    if (!this.#requested.has(id)) {
      return;
    }
    if (problem === undefined) {
      this.#requested.delete(id);
      this.list.value = this.list.value.filter((item) => item.id !== id);
      requested.onMade();
    } else {
      this.#update(id, { status: 'failed', problem });
    }
  }

  #update(id: number, progress: Progress, details?: Partial<Details>): void {
    this.list.value = this.list.value.map((item) => (item.id === id ? { ...item, ...details, progress } : item));
  }
}
