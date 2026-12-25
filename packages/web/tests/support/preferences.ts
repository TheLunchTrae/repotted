import { signal } from '@preact/signals';

import type { BrowserPreferences } from '../../src/app/preferences/preferences.js';
import type { Change } from '../../src/app/preferences/shared-preferences.js';

/** The browser's own preferences. While `refuses` is set, a write is turned down as full or blocked storage does. */
export function memory(
  start: Readonly<Record<string, unknown>> = {},
): BrowserPreferences & { readonly kept: Record<string, unknown>; refuses: boolean } {
  const kept = { ...start };
  return {
    kept,
    refuses: false,
    read: (key) => kept[key],
    write(key, value) {
      if (!this.refuses) {
        kept[key] = value;
      }
      return !this.refuses;
    },
  };
}

/** Preferences that computed values follow, as they follow the shared ones. */
export function store(start: Readonly<Record<string, unknown>> = {}) {
  const values = signal<Readonly<Record<string, unknown>>>(start);
  return {
    get kept() {
      return values.value;
    },
    read: (key: string) => values.value[key],
    readSaved: (key: string) => values.value[key],
    update: (key: string, change: Change) => {
      const value = change(values.value[key]);
      const others = Object.entries(values.value).filter(([other]) => other !== key);
      values.value = Object.fromEntries(value === undefined ? others : [...others, [key, value]]);
    },
    save(key: string, change: Change) {
      this.update(key, change);
      return Promise.resolve(true);
    },
  };
}
