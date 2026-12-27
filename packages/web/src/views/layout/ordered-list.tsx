import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { useMediaQuery } from './phone.js';

export interface OrderedItem {
  readonly key: string;
  readonly name: string;
  readonly shown?: ComponentChildren;
  readonly missing?: boolean;
}

interface Props {
  readonly items: readonly OrderedItem[];
  /** While what shows is being saved. The buttons stay focusable, so the focus isn't lost. */
  readonly off?: boolean;
  readonly onChange: (keys: readonly string[]) => void;
  readonly onRemove?: (key: string) => void;
}

/** How many rows sit above the pointer, by their middles: the row being dragged would go right after them. */
function rowsAbovePointer(list: HTMLOListElement | null, pointerY: number): number {
  return [...(list?.children ?? [])].filter((row) => {
    const { top, height } = row.getBoundingClientRect();
    return top + height / 2 < pointerY;
  }).length;
}

export function OrderedList({ items, off = false, onChange, onRemove }: Props): JSX.Element {
  const list = useRef<HTMLOListElement>(null);
  const [moved, setMoved] = useState('');
  const canDrag = useMediaQuery('(hover: hover) and (pointer: fine)') && items.length > 1;
  const [draggedKey, setDraggedKey] = useState<string | undefined>(undefined);
  const [rowsAboveDrop, setRowsAboveDrop] = useState<number | undefined>(undefined);
  const rowFade = useRef(0);
  const draggedFrom = items.findIndex((item) => item.key === draggedKey);
  const place = (from: number, to: number): void => {
    setMoved(`${items[from]?.name ?? ''}, ${to + 1} of ${items.length}`);
    const keys = items.map((item) => item.key);
    keys.splice(to, 0, ...keys.splice(from, 1));
    onChange(keys);
  };
  const endDrag = (): void => {
    cancelAnimationFrame(rowFade.current);
    setDraggedKey(undefined);
    setRowsAboveDrop(undefined);
  };
  // On the whole page, so a drag that strays off the list still lands at the nearest place in it.
  useEffect(() => {
    if (draggedFrom === -1) {
      return undefined;
    }
    const showDropPlace = (event: DragEvent): void => {
      event.preventDefault();
      setRowsAboveDrop(rowsAbovePointer(list.current, event.clientY));
    };
    const drop = (event: DragEvent): void => {
      event.preventDefault();
      const above = rowsAbovePointer(list.current, event.clientY);
      const to = above > draggedFrom ? above - 1 : above;
      endDrag();
      if (!off && to !== draggedFrom) {
        place(draggedFrom, to);
      }
    };
    // Without dragenter, a drop right after the pointer reaches another element would be refused.
    document.addEventListener('dragenter', showDropPlace);
    document.addEventListener('dragover', showDropPlace);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('dragenter', showDropPlace);
      document.removeEventListener('dragover', showDropPlace);
      document.removeEventListener('drop', drop);
    };
  });
  const dropsBefore = (index: number): boolean =>
    draggedFrom !== -1 && rowsAboveDrop === index && index !== draggedFrom && index !== draggedFrom + 1;
  const rowClass = (index: number, missing: boolean): string =>
    [
      missing ? 'layer-missing' : '',
      canDrag && !off ? 'layer-draggable' : '',
      index === draggedFrom ? 'layer-dragged' : '',
      dropsBefore(index) ? 'layer-drop-before' : '',
      index === items.length - 1 && dropsBefore(items.length) ? 'layer-drop-after' : '',
    ]
      .filter((name) => name !== '')
      .join(' ');
  const move = (from: number, to: number): void => {
    if (off) {
      return;
    }
    place(from, to);
    // The button pressed is off once its item is first or last, and one that is off loses the focus.
    requestAnimationFrame(() => {
      const buttons = list.current?.children[to]?.querySelectorAll<HTMLButtonElement>('.move-item') ?? [];
      const [up, down] = buttons;
      const pressed = to < from ? up : down;
      (pressed?.disabled === true ? (pressed === up ? down : up) : pressed)?.focus();
    });
  };
  return (
    <>
      <ol class="layers" ref={list}>
        {items.map(({ key, name, shown, missing = false }, index) => (
          <li
            key={key}
            class={rowClass(index, missing)}
            draggable={canDrag && !off}
            onDragStart={(event) => {
              // A press that slips a little on a button is still a click.
              if (event.currentTarget.querySelector('button:active') !== null) {
                event.preventDefault();
                return;
              }
              if (event.dataTransfer !== null) {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', name);
              }
              // Once the browser has its picture of the row, which would otherwise show it already faded.
              rowFade.current = requestAnimationFrame(() => {
                setDraggedKey(key);
              });
            }}
            onDragEnd={endDrag}
          >
            {canDrag && <span class="layer-grip" aria-hidden="true" />}
            <span class="layer-name">{shown ?? name}</span>
            <button
              class="button button-quiet button-small move-item"
              type="button"
              aria-label={`Move ${name} up`}
              disabled={index === 0}
              aria-disabled={off ? 'true' : undefined}
              onClick={() => {
                move(index, index - 1);
              }}
            >
              ↑
            </button>
            <button
              class="button button-quiet button-small move-item"
              type="button"
              aria-label={`Move ${name} down`}
              disabled={index === items.length - 1}
              aria-disabled={off ? 'true' : undefined}
              onClick={() => {
                move(index, index + 1);
              }}
            >
              ↓
            </button>
            {onRemove !== undefined && (
              <button
                class="button button-quiet button-small"
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  onRemove(key);
                }}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ol>
      <span class="visually-hidden" role="status">
        {moved}
      </span>
    </>
  );
}
