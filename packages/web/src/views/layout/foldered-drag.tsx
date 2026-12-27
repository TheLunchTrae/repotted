import { computed, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren, JSX } from 'preact';
import { useMemo } from 'preact/hooks';

import type { FolderDrop } from '../../app/chosen-order.js';
import { rowsAbovePointer, useRowDrag, useRowsCanDrag } from './row-drag.js';
import { useComputedFrom } from './use-computed-from.js';

interface DropPlace {
  /** As `data-folder` has it. */
  readonly folder: string;
  /** For rows put in order in their folder; without it, they move into the folder. */
  readonly order?: {
    readonly rowsAbove: number;
    /** The row that shows where they go. */
    readonly beside: string | undefined;
    readonly side: 'before' | 'after';
  };
}

interface FolderedDragRules<Item> {
  readonly keyOf: (item: Item) => string;
  /** The row's own item, or every selected one when it is among them. */
  readonly draggedWith: (key: string) => readonly Item[];
  readonly dropOnFolder: (folder: string, dragged: readonly Item[]) => FolderDrop | undefined;
  readonly orderAfterDrop: (folder: string, dragged: readonly Item[], rowsAbove: number) => readonly Item[] | undefined;
  readonly onMove: (dragged: readonly Item[], folder: string) => void;
  readonly onReorder: (folder: string, order: readonly Item[]) => void;
}

export interface FolderedDrag {
  readonly draggedKeys: ReadonlySignal<ReadonlySet<string>>;
  readonly place: ReadonlySignal<DropPlace | undefined>;
  readonly start: (event: DragEvent, key: string, name: string) => void;
}

/**
 * Drags the rows of a list with folders, which `FolderedRow` draws, into
 * order and between the elements with a `data-folder`. The innermost one under
 * the pointer takes the drop. `rules` has to stay the same from one render to
 * the next. Undefined while no row can be dragged.
 */
export function useFolderedDrag<Item>(rules: FolderedDragRules<Item>, hasFolders: boolean): FolderedDrag | undefined {
  const canDrag = useRowsCanDrag() && hasFolders;
  const rowDrag = useRowDrag<DropPlace>({
    placeAt: (key, event) => {
      const section = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-folder]');
      const folder = section?.dataset['folder'];
      if (folder === undefined) {
        return undefined;
      }
      const dragged = rules.draggedWith(key);
      const drop = rules.dropOnFolder(folder, dragged);
      if (drop !== 'reorder') {
        return drop === 'move' ? { folder } : undefined;
      }
      const list = section?.querySelector(':scope > .rows, :scope > .folder-body > .rows');
      const rowsAbove = rowsAbovePointer(list, event.clientY);
      if (rules.orderAfterDrop(folder, dragged, rowsAbove) === undefined) {
        return undefined;
      }
      const rows = [...(list?.querySelectorAll<HTMLElement>(':scope > [data-row]') ?? [])];
      const rowBelow = rows[rowsAbove];
      return {
        folder,
        order: {
          rowsAbove,
          beside: (rowBelow ?? rows.at(-1))?.dataset['row'],
          side: rowBelow === undefined ? 'after' : 'before',
        },
      };
    },
    onDrop: (key, { folder, order }) => {
      const dragged = rules.draggedWith(key);
      if (order === undefined) {
        rules.onMove(dragged, folder);
        return;
      }
      const reordered = rules.orderAfterDrop(folder, dragged, order.rowsAbove);
      if (reordered !== undefined) {
        rules.onReorder(folder, reordered);
      }
    },
  });
  const drag = useMemo(
    () => ({
      draggedKeys: computed(() => {
        const key = rowDrag.draggedKey.value;
        return new Set(key === undefined ? [] : rules.draggedWith(key).map(rules.keyOf));
      }),
      place: rowDrag.place,
      start: rowDrag.start,
    }),
    [rules, rowDrag],
  );
  return canDrag ? drag : undefined;
}

/** Whether the folder takes the rows in where they are now, rather than putting its own in order. */
export function useTakesDrop(drag: FolderedDrag | undefined, folder: string): boolean {
  return useComputedFrom(() => {
    const place = drag?.place.value;
    return place?.folder === folder && place.order === undefined;
  }, [drag, folder]);
}

interface FolderedRowProps {
  readonly rowKey: string;
  readonly name: string;
  readonly drag: FolderedDrag | undefined;
  /** Others can still be dropped beside it. */
  readonly staysWhereItIs?: boolean;
  readonly dimmed?: boolean;
  /** Its checkbox and what opens it. */
  readonly children: ComponentChildren;
}

export function FolderedRow({
  rowKey,
  name,
  drag,
  staysWhereItIs = false,
  dimmed = false,
  children,
}: FolderedRowProps): JSX.Element {
  const canDrag = drag !== undefined && !staysWhereItIs;
  const dragged = useComputedFrom(() => drag?.draggedKeys.value.has(rowKey) === true, [drag, rowKey]);
  const dropLine = useComputedFrom(() => {
    const order = drag?.place.value?.order;
    return order?.beside === rowKey ? `row-drop-${order.side}` : undefined;
  }, [drag, rowKey]);
  return (
    <li
      class={[
        'selectable-row',
        dimmed ? 'selectable-row-hidden' : undefined,
        dragged ? 'row-dragged' : undefined,
        dropLine,
      ]
        .filter((className) => className !== undefined)
        .join(' ')}
      data-row={rowKey}
      draggable={canDrag}
      onDragStart={(event) => {
        // A press that slips a little on the checkbox is still a click.
        if (event.currentTarget.querySelector('.select-box:active') !== null) {
          event.preventDefault();
          return;
        }
        drag?.start(event, rowKey, name);
      }}
    >
      {canDrag && <span class="row-grip" aria-hidden="true" />}
      {children}
    </li>
  );
}
