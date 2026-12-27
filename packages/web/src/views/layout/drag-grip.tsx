import type { JSX } from 'preact';

import type { RowDrag } from './row-drag.js';

export type GripDrag = Pick<RowDrag<unknown>, 'byWholeRow' | 'startByGrip'>;

interface Props {
  readonly class: string;
  readonly drag: GripDrag;
  readonly rowKey: string;
  /** Shown beside the finger. */
  readonly label: string;
  readonly off?: boolean;
}

/** The dots at the start of what can be dragged. The arrows do the same for a screen reader. */
export function DragGrip({ class: className, drag, rowKey, label, off = false }: Props): JSX.Element {
  return (
    <span
      class={`drag-grip ${className}`}
      aria-hidden="true"
      onTouchStart={(event) => {
        // Or holding it still would select text or open a menu before the drag.
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        if (!off && !(drag.byWholeRow && event.pointerType === 'mouse')) {
          drag.startByGrip(event, event.currentTarget, rowKey, label);
        }
      }}
    />
  );
}
