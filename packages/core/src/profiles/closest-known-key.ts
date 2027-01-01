function withoutCaseOrSeparators(key: string): string {
  return key.toLowerCase().replaceAll(/[-_ ]/gu, '');
}

/** How many letters to add, remove, replace or swap with the next one to get from one to the other. */
function editDistance(from: string, to: string): number {
  let twoRowsUp: readonly number[] = [];
  let rowAbove: readonly number[] = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let row = 1; row <= from.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= to.length; column += 1) {
      const isSwapped = from[row - 1] === to[column - 2] && from[row - 2] === to[column - 1];
      current.push(
        Math.min(
          (rowAbove[column] ?? 0) + 1,
          (current[column - 1] ?? 0) + 1,
          (rowAbove[column - 1] ?? 0) + (from[row - 1] === to[column - 1] ? 0 : 1),
          isSwapped ? (twoRowsUp[column - 2] ?? Infinity) + 1 : Infinity,
        ),
      );
    }
    twoRowsUp = rowAbove;
    rowAbove = current;
  }
  return rowAbove.at(-1) ?? 0;
}

const longestKeyToCompare = 100;

export function closestKnownKey(key: string, known: readonly string[]): string | undefined {
  if (key.length > longestKeyToCompare) {
    return undefined;
  }
  const written = withoutCaseOrSeparators(key);
  const [closest] = known
    .map((name) => ({ name, distance: editDistance(written, withoutCaseOrSeparators(name)) }))
    .filter(({ distance }) => distance <= Math.max(1, Math.floor(written.length / 3)))
    .sort((one, other) => one.distance - other.distance);
  return closest?.name;
}
