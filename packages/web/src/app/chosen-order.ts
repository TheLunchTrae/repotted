/** Those the order names first, as it has them, then the rest as they came. */
export function inChosenOrder<Item>(
  items: readonly Item[],
  order: readonly string[],
  nameOf: (item: Item) => string,
): readonly Item[] {
  const place = (item: Item): number => {
    const index = order.indexOf(nameOf(item));
    return index === -1 ? order.length : index;
  };
  return items.toSorted((left, right) => place(left) - place(right));
}

/** `chosen` in their new order, with the names it leaves out, such as ones that weren't in view, at the places they had. */
export function reorderedAround(before: readonly string[], chosen: readonly string[]): readonly string[] {
  const next = [...chosen];
  const around = before.map((name) => (chosen.includes(name) ? (next.shift() ?? name) : name));
  return [...around, ...next];
}

/** With `moving` together, in the order they have, right after the first `itemsAbove` items. */
export function placedAfter<Item>(
  items: readonly Item[],
  moving: ReadonlySet<Item>,
  itemsAbove: number,
): readonly Item[] {
  const stays = (item: Item): boolean => !moving.has(item);
  return [
    ...items.slice(0, itemsAbove).filter(stays),
    ...items.filter((item) => moving.has(item)),
    ...items.slice(itemsAbove).filter(stays),
  ];
}

/** What dropping rows on a folder does: they go there, or they are in it already and are put in order. */
export type FolderDrop = 'move' | 'reorder';

/**
 * The whole of `order` once `dropping` land after the first `rowsAbove` of
 * those `shown`, or undefined when that leaves what shows as it is. What a
 * search or filter leaves out keeps its place among the others.
 */
export function orderAfterDrop<Item>({
  order,
  shown,
  dropping,
  rowsAbove,
}: {
  readonly order: readonly Item[];
  readonly shown: readonly Item[];
  readonly dropping: ReadonlySet<Item>;
  readonly rowsAbove: number;
}): readonly Item[] | undefined {
  if (placedAfter(shown, dropping, rowsAbove).every((item, index) => item === shown[index])) {
    return undefined;
  }
  const rowBelow = shown[rowsAbove];
  const lastRow = shown.at(-1);
  return placedAfter(
    order,
    dropping,
    rowBelow === undefined ? order.findIndex((item) => item === lastRow) + 1 : order.indexOf(rowBelow),
  );
}

interface Positioned {
  /** From 1, among those listed with it; without one it follows those that have one. */
  readonly position?: number | undefined;
}

export function byPosition(left: Positioned | undefined, right: Positioned | undefined): number {
  const [leftPosition, rightPosition] = [left?.position ?? Infinity, right?.position ?? Infinity];
  return leftPosition === rightPosition ? 0 : leftPosition - rightPosition;
}
