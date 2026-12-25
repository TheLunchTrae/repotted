const resultsKeptBesidesListedFiles = 500;

export function deepFrozen<Value>(value: Value): Value {
  // A YAML file can hold bytes, which can't be frozen.
  if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value) && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) {
      deepFrozen(inner);
    }
  }
  return value;
}

/**
 * The key holds everything a result depends on, so a result never goes out of
 * date. Callers share results, so they are frozen. What throws isn't kept.
 */
export class RecentResults<Result extends object> {
  readonly #results = new Map<string, Result>();
  #limit = resultsKeptBesidesListedFiles;

  /** Reading more files in turn than are kept would drop each one before it is read again. */
  makeRoomFor(files: number): void {
    this.#limit = Math.max(this.#limit, files + resultsKeptBesidesListedFiles);
  }

  get(key: string, make: () => Result): Result {
    const result = this.#results.get(key) ?? deepFrozen(make());
    this.#results.delete(key);
    this.#results.set(key, result);
    if (this.#results.size > this.#limit) {
      const [oldest = key] = this.#results.keys();
      this.#results.delete(oldest);
    }
    return result;
  }
}
