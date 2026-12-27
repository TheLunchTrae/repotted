import type { ReadonlySignal } from '@preact/signals';
import type { ComponentChildren, JSX } from 'preact';

import { orderAfterDrop } from '../../app/chosen-order.js';
import { type FolderedDrag, useTakesDrop } from './foldered-drag.js';
import { rowsAbovePointer, useRowDrag, useRowsCanDrag } from './row-drag.js';
import { useComputedFrom } from './use-computed-from.js';

interface FolderPlace {
  readonly order: readonly string[];
  /** The folder that shows where it goes. */
  readonly beside: string;
  readonly side: 'before' | 'after';
}

export interface FolderOrderDrag {
  readonly draggedKey: ReadonlySignal<string | undefined>;
  readonly place: ReadonlySignal<FolderPlace | undefined>;
  readonly start: (event: DragEvent, folder: string, name: string) => void;
}

interface FolderOrderRules {
  /** The folder and those it is put in order with, as listed, with any that a search or filter leaves out. */
  readonly orderAround: (folder: string) => readonly string[];
  readonly onReorder: (folder: string, order: readonly string[]) => void;
}

function sectionsBeside(folder: string): readonly HTMLElement[] {
  const section = [...document.querySelectorAll<HTMLElement>('section.folder')].find(
    (found) => found.dataset['folder'] === folder,
  );
  return [...(section?.parentElement?.querySelectorAll<HTMLElement>(':scope > section.folder') ?? [])];
}

/** Drags the folders that `FolderSection` draws into order among those in the same place. Undefined while none can be dragged. */
export function useFolderOrderDrag({ orderAround, onReorder }: FolderOrderRules): FolderOrderDrag | undefined {
  const canDrag = useRowsCanDrag();
  const drag = useRowDrag<FolderPlace>({
    placeAt: (folder, event) => {
      const sections = sectionsBeside(folder);
      const under = document.elementFromPoint(event.clientX, event.clientY);
      if (under === null || sections[0]?.parentElement?.contains(under) !== true) {
        return undefined;
      }
      const shown = sections.map((section) => section.dataset['folder'] ?? '');
      const foldersAbove = rowsAbovePointer(sections, event.clientY);
      const order = orderAfterDrop({
        order: orderAround(folder),
        shown,
        dropping: new Set([folder]),
        rowsAbove: foldersAbove,
      });
      const below = shown[foldersAbove];
      const beside = below ?? shown.at(-1);
      return order === undefined || beside === undefined
        ? undefined
        : { order, beside, side: below === undefined ? 'after' : 'before' };
    },
    onDrop: (folder, { order }) => {
      onReorder(folder, order);
    },
  });
  return canDrag ? drag : undefined;
}

interface FolderSectionProps {
  /** Tells it apart from the page's other folders. */
  readonly folder: string;
  readonly label: string;
  readonly rowDrag: FolderedDrag | undefined;
  readonly folderDrag: FolderOrderDrag | undefined;
  readonly children: ComponentChildren;
}

export function FolderSection({ folder, label, rowDrag, folderDrag, children }: FolderSectionProps): JSX.Element {
  const takesDrop = useTakesDrop(rowDrag, folder);
  const dragged = useComputedFrom(() => folderDrag?.draggedKey.value === folder, [folderDrag, folder]);
  const dropLine = useComputedFrom(() => {
    const place = folderDrag?.place.value;
    return place?.beside === folder ? `folder-drop-${place.side}` : undefined;
  }, [folderDrag, folder]);
  return (
    <section
      class={['folder', takesDrop ? 'folder-drop' : undefined, dragged ? 'folder-dragged' : undefined, dropLine]
        .filter((className) => className !== undefined)
        .join(' ')}
      aria-label={label}
      data-folder={folder}
    >
      {children}
    </section>
  );
}

interface FolderHeadingProps {
  readonly folder: string;
  readonly name: string;
  /** Undefined for a folder that stays where it is. */
  readonly drag: FolderOrderDrag | undefined;
  readonly children: ComponentChildren;
}

export function FolderHeading({ folder, name, drag, children }: FolderHeadingProps): JSX.Element {
  return (
    <div
      class="folder-heading"
      draggable={drag !== undefined}
      onDragStart={(event) => {
        // A press that slips a little on another of its buttons is still a click, and an open menu stays where it is.
        if (
          event.currentTarget.querySelector(':is(button:not(.folder-toggle), summary):active, details[open]') !== null
        ) {
          event.preventDefault();
          return;
        }
        drag?.start(event, folder, name);
      }}
    >
      {drag !== undefined && <span class="folder-grip" aria-hidden="true" />}
      {children}
    </div>
  );
}
