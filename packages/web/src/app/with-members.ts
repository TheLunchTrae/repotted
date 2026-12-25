export function withMembers<Item>(
  set: ReadonlySet<Item>,
  items: readonly Item[],
  included: boolean,
): ReadonlySet<Item> {
  return new Set(included ? [...set, ...items] : [...set].filter((item) => !items.includes(item)));
}
