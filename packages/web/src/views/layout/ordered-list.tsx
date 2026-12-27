import type { ComponentChildren, JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

import { DragGrip } from './drag-grip.js';
import { rowsAbovePointer, useRowDrag } from './row-drag.js';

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

export function OrderedList({ items, off = false, onChange, onRemove }: Props): JSX.Element {
  const list = useRef<HTMLOListElement>(null);
  const [moved, setMoved] = useState('');
  const canDrag = items.length > 1;
  const indexOf = (key: string | undefined): number => items.findIndex((item) => item.key === key);
  const place = (from: number, to: number): void => {
    setMoved(`${items[from]?.name ?? ''}, ${to + 1} of ${items.length}`);
    const keys = items.map((item) => item.key);
    keys.splice(to, 0, ...keys.splice(from, 1));
    onChange(keys);
  };
  const drag = useRowDrag({
    // Off the list, it still goes to the nearest place in it.
    placeAt: (key, { clientY }) =>
      indexOf(key) === -1 ? undefined : rowsAbovePointer(list.current?.children ?? [], clientY),
    onDrop: (key, rowsAbove) => {
      const from = indexOf(key);
      const to = rowsAbove > from ? rowsAbove - 1 : rowsAbove;
      if (!off && to !== from) {
        place(from, to);
      }
    },
  });
  const draggedFrom = indexOf(drag.draggedKey.value);
  const rowsAboveDrop = drag.place.value;
  const dropsBefore = (index: number): boolean =>
    draggedFrom !== -1 && rowsAboveDrop === index && index !== draggedFrom && index !== draggedFrom + 1;
  const rowClass = (index: number, missing: boolean): string =>
    [
      missing ? 'layer-missing' : '',
      canDrag && drag.byWholeRow && !off ? 'layer-draggable' : '',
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
            draggable={canDrag && drag.byWholeRow && !off}
            onDragStart={(event) => {
              // A press that slips a little on a button is still a click.
              if (event.currentTarget.querySelector('button:active') !== null) {
                event.preventDefault();
                return;
              }
              drag.start(event, key, name);
            }}
          >
            {canDrag && <DragGrip class="layer-grip" drag={drag} rowKey={key} label={name} off={off} />}
            <span class="layer-name">{shown ?? name}</span>
            <span class="layer-buttons">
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
            </span>
          </li>
        ))}
      </ol>
      <span class="visually-hidden" role="status">
        {moved}
      </span>
    </>
  );
}
