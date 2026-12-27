import { type ReadonlySignal, signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import { dragByGrip, type PointerSpot } from './grip-drag.js';
import { useMediaQuery } from './phone.js';

interface RowDragRules<Place> {
  /** Undefined where the row can't go. */
  readonly placeAt: (key: string, pointer: PointerSpot) => Place | undefined;
  readonly onDrop: (key: string, place: Place) => void;
}

export interface RowDrag<Place> {
  readonly draggedKey: ReadonlySignal<string | undefined>;
  /** Where the row would go if it were let go now. */
  readonly place: ReadonlySignal<Place | undefined>;
  /** A touch screen scrolls, taps and long-presses with a finger on the row, so there only the grip drags it. */
  readonly byWholeRow: boolean;
  readonly start: (event: DragEvent, key: string, name: string) => void;
  readonly startByGrip: (pressed: PointerEvent, grip: Element, key: string, label: string) => void;
}

/** How many rows sit above the pointer, by their middles: a row dropped there goes right after them. */
export function rowsAbovePointer(rows: Iterable<Element>, pointerY: number): number {
  return [...rows].filter((row) => {
    const { top, height } = row.getBoundingClientRect();
    return top + height / 2 < pointerY;
  }).length;
}

type RowDragParts<Place> = Omit<RowDrag<Place>, 'byWholeRow'> & { readonly end: () => void };

function rowDrag<Place>(rules: RefObject<RowDragRules<Place>>): RowDragParts<Place> {
  const draggedKey = signal<string | undefined>(undefined);
  const place = signal<Place | undefined>(undefined);
  let listening = new AbortController();
  const end = (): void => {
    listening.abort();
    draggedKey.value = undefined;
    place.value = undefined;
  };
  const listenAnew = (): AbortSignal => {
    end();
    listening = new AbortController();
    return listening.signal;
  };
  const dropAt = (key: string, pointer: PointerSpot): void => {
    const landed = rules.current.placeAt(key, pointer);
    end();
    if (landed !== undefined) {
      rules.current.onDrop(key, landed);
    }
  };
  const start = (event: DragEvent, key: string, name: string): void => {
    const stopped = listenAnew();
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
      dropAt(key, dropped);
    };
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
  const startByGrip = (pressed: PointerEvent, grip: Element, key: string, label: string): void => {
    if (!pressed.isPrimary || pressed.button !== 0) {
      return;
    }
    dragByGrip(
      pressed,
      grip,
      label,
      {
        onStart: () => {
          draggedKey.value = key;
        },
        onMove: (pointer) => {
          place.value = rules.current.placeAt(key, pointer);
        },
        onDrop: (pointer) => {
          dropAt(key, pointer);
        },
        onCancel: end,
      },
      listenAnew(),
    );
  };
  return { draggedKey, place, start, startByGrip, end };
}

export function useRowDrag<Place>(rules: RowDragRules<Place>): RowDrag<Place> {
  const latestRules = useRef(rules);
  latestRules.current = rules;
  const byWholeRow = useMediaQuery('(hover: hover) and (pointer: fine)');
  const drag = useMemo(() => rowDrag(latestRules), []);
  useEffect(() => drag.end, [drag]);
  return useMemo(() => ({ ...drag, byWholeRow }), [drag, byWholeRow]);
}
