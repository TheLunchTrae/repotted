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
