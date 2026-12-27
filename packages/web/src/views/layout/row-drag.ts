import { type ReadonlySignal, signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import { useMediaQuery } from './phone.js';

interface RowDragRules<Place> {
  /** Undefined where the row can't go. */
  readonly placeAt: (key: string, event: DragEvent) => Place | undefined;
  readonly onDrop: (key: string, place: Place) => void;
}

export interface RowDrag<Place> {
  readonly draggedKey: ReadonlySignal<string | undefined>;
  /** Where the row would go if it were let go now. */
  readonly place: ReadonlySignal<Place | undefined>;
  readonly start: (event: DragEvent, key: string, name: string) => void;
}

/** A touch screen scrolls with the same gesture, so rows drag with a mouse or trackpad alone. */
export function useRowsCanDrag(): boolean {
  return useMediaQuery('(hover: hover) and (pointer: fine)');
}

/** How many rows sit above the pointer, by their middles: a row dropped there goes right after them. */
export function rowsAbovePointer(list: Element | null | undefined, pointerY: number): number {
  return [...(list?.children ?? [])].filter((row) => {
    const { top, height } = row.getBoundingClientRect();
    return top + height / 2 < pointerY;
  }).length;
}

function rowDrag<Place>(rules: RefObject<RowDragRules<Place>>): RowDrag<Place> & { readonly end: () => void } {
  const draggedKey = signal<string | undefined>(undefined);
  const place = signal<Place | undefined>(undefined);
  let listening = new AbortController();
  const end = (): void => {
    listening.abort();
    draggedKey.value = undefined;
    place.value = undefined;
  };
  const start = (event: DragEvent, key: string, name: string): void => {
    end();
    if (event.dataTransfer !== null) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', name);
    }
    // Takes the drag everywhere, even where the row can't go: Chromium answers a drop by the event before the last,
    // so it would refuse one made right after the pointer comes in from such a place.
    const showPlace = (over: DragEvent): void => {
      over.preventDefault();
      place.value = rules.current.placeAt(key, over);
    };
    const drop = (dropped: DragEvent): void => {
      dropped.preventDefault();
      const landed = rules.current.placeAt(key, dropped);
      end();
      if (landed !== undefined) {
        rules.current.onDrop(key, landed);
      }
    };
    listening = new AbortController();
    const { signal: stopped } = listening;
    // Once the browser has its picture of the row, which would otherwise show it already faded.
    requestAnimationFrame(() => {
      if (!stopped.aborted) {
        draggedKey.value = key;
      }
    });
    document.addEventListener('dragenter', showPlace, { signal: stopped });
    document.addEventListener('dragover', showPlace, { signal: stopped });
    document.addEventListener('drop', drop, { signal: stopped });
    document.addEventListener('dragend', end, { signal: stopped });
    // A row that a sync takes off the page while it is dragged gets no dragend, so the first move with no button pressed ends it.
    document.addEventListener(
      'pointermove',
      (moved) => {
        if (moved.buttons === 0) {
          end();
        }
      },
      { signal: stopped },
    );
  };
  return { draggedKey, place, start, end };
}

export function useRowDrag<Place>(rules: RowDragRules<Place>): RowDrag<Place> {
  const latestRules = useRef(rules);
  latestRules.current = rules;
  const drag = useMemo(() => rowDrag(latestRules), []);
  useEffect(() => drag.end, [drag]);
  return drag;
}
