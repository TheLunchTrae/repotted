import { signal } from '@preact/signals';

export interface Confirmation {
  readonly message: string;
  readonly detail?: string;
  /** For what nobody asked for just now, which takes longer to notice and read. */
  readonly staysLonger?: boolean;
}

export interface UndoableConfirmation extends Confirmation {
  readonly undo: () => void;
  /** Called once it closes with its Undo unused, so whoever holds what Undo needs can let go of it. */
  readonly onClosed: () => void;
  /** Where the focus goes when it closes while holding the focus: the page's heading if this finds nothing. */
  readonly focusAfterwards: () => HTMLElement | null | undefined;
  /** Set where the control that was pressed goes away, which would otherwise lose the focus. */
  readonly takesFocus: boolean;
  /** Without Undo the work is lost, so it doesn't close by itself. */
  readonly isOnlyWayBack?: boolean;
}

export type Shown<Kind extends Confirmation> = Kind & { readonly id: number };

const shortStay = 5000;
const longStay = 15_000;

class Countdown {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #remaining: number;
  #started = 0;
  readonly #onEnd: () => void;

  constructor(duration: number, onEnd: () => void) {
    this.#remaining = duration;
    this.#onEnd = onEnd;
  }

  run(): void {
    if (this.#timer !== undefined) {
      return;
    }
    this.#started = Date.now();
    this.#timer = setTimeout(this.#onEnd, this.#remaining);
  }

  stop(): void {
    if (this.#timer === undefined) {
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#remaining = Math.max(0, this.#remaining - (Date.now() - this.#started));
  }
}

/**
 * A replacement gets its own interval; a previous timer cannot dismiss it.
 * Only another plain confirmation replaces one, so none takes away an Undo:
 * those stay beside it until they run out or whoever offered them withdraws them.
 */
export class Notifications {
  readonly current = signal<Shown<Confirmation> | undefined>(undefined);
  readonly undoable = signal<readonly Shown<UndoableConfirmation>[]>([]);
  readonly #countdowns = new Map<number, Countdown>();
  readonly #paused = new Set<string>();
  #disposed = false;
  #sequence = 0;

  show(confirmation: Confirmation): void {
    if (this.#disposed) {
      return;
    }
    this.#forgetCurrent();
    const id = this.#countDown(confirmation.staysLonger === true ? longStay : shortStay, () => {
      this.#forgetCurrent();
    });
    this.current.value = { ...confirmation, id };
  }

  /** Gives back what withdraws it, for when something else has made its Undo impossible. */
  offerUndo(confirmation: UndoableConfirmation): () => void {
    if (this.#disposed) {
      return () => undefined;
    }
    const id =
      confirmation.isOnlyWayBack === true
        ? this.#nextId()
        : this.#countDown(longStay, () => {
            this.dismissUndoable(id);
          });
    this.undoable.value = [...this.undoable.value, { ...confirmation, id }];
    return () => {
      this.#withdraw(id);
    };
  }

  pause(reason: string): void {
    this.#paused.add(reason);
    for (const countdown of this.#countdowns.values()) {
      countdown.stop();
    }
  }

  resume(reason: string): void {
    this.#paused.delete(reason);
    if (this.#paused.size === 0) {
      for (const countdown of this.#countdowns.values()) {
        countdown.run();
      }
    }
  }

  dismiss(): void {
    this.#forgetCurrent();
    this.#forgetPointerOnceEmpty();
    this.resume('focus');
  }

  undo(id: number): void {
    this.#withdraw(id)?.undo();
  }

  dismissUndoable(id: number): void {
    this.#withdraw(id)?.onClosed();
  }

  dispose(): void {
    this.#disposed = true;
    for (const countdown of this.#countdowns.values()) {
      countdown.stop();
    }
    this.#countdowns.clear();
    this.current.value = undefined;
    this.undoable.value = [];
  }

  #countDown(duration: number, onEnd: () => void): number {
    const id = this.#nextId();
    const countdown = new Countdown(duration, onEnd);
    this.#countdowns.set(id, countdown);
    if (this.#paused.size === 0) {
      countdown.run();
    }
    return id;
  }

  #nextId(): number {
    this.#sequence += 1;
    return this.#sequence;
  }

  #end(id: number): void {
    this.#countdowns.get(id)?.stop();
    this.#countdowns.delete(id);
  }

  #forgetCurrent(): void {
    if (this.current.value !== undefined) {
      this.#end(this.current.value.id);
      this.current.value = undefined;
    }
  }

  #withdraw(id: number): UndoableConfirmation | undefined {
    const withdrawn = this.undoable.value.find((confirmation) => confirmation.id === id);
    if (withdrawn !== undefined) {
      this.#end(id);
      this.undoable.value = this.undoable.value.filter((confirmation) => confirmation !== withdrawn);
      this.#forgetPointerOnceEmpty();
    }
    return withdrawn;
  }

  /** What closes under the pointer sends no event for the pointer leaving it. */
  #forgetPointerOnceEmpty(): void {
    if (this.current.value === undefined && this.undoable.value.length === 0) {
      this.resume('hover');
    }
  }
}
