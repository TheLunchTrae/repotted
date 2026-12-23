import type { ComponentChildren, JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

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
  const move = (from: number, to: number): void => {
    if (off) {
      return;
    }
    setMoved(`${items[from]?.name ?? ''}, ${to + 1} of ${items.length}`);
    const keys = items.map((item) => item.key);
    keys.splice(to, 0, ...keys.splice(from, 1));
    onChange(keys);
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
        {items.map(({ key, name, shown, missing }, index) => (
          <li key={key} class={missing === true ? 'layer-missing' : undefined}>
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
