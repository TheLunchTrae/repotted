import type { JSX } from 'preact';

import type { RowDrag } from './row-drag.js';

export type GripDrag = Pick<RowDrag<unknown>, 'byWholeRow' | 'startByGrip'>;

interface Props {
  readonly class: string;
  readonly drag: GripDrag;
  readonly rowKey: string;
  /** Shown beside the finger. */
  readonly label: string;
  /** Keeps its place while the row can't be dragged. */
  readonly off?: boolean;
}

/** The dots at the start of what can be dragged. The arrows do the same for a screen reader. */
export function DragGrip({ class: className, drag, rowKey, label, off = false }: Props): JSX.Element {
  const dragsFromHere = !off && !drag.byWholeRow;
  return (
    <span
      class={['drag-grip', className, off ? 'drag-grip-off' : undefined].filter(Boolean).join(' ')}
      aria-hidden="true"
      onTouchStart={(event) => {
        // Or holding it still would select text or open a menu before the drag.
        if (dragsFromHere) {
          event.preventDefault();
        }
      }}
      onPointerDown={(event) => {
        if (dragsFromHere) {
          // Closes an open menu, which the click that `onTouchStart` holds back would have done.
          event.currentTarget.click();
          drag.startByGrip(event, event.currentTarget, rowKey, label);
        }
      }}
    />
  );
}
