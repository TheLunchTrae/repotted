export interface DiffLine {
  readonly kind: 'same' | 'added' | 'removed';
  readonly text: string;
}

export interface DiffFold {
  readonly kind: 'fold';
  readonly lines: readonly string[];
}

const mostLinePairsCompared = 4_000_000;

function linesOf(kind: DiffLine['kind'], texts: readonly string[]): DiffLine[] {
  return texts.map((text) => ({ kind, text }));
}

function sharedStartLength(before: readonly string[], after: readonly string[]): number {
  const firstDifference = before.findIndex((line, index) => line !== after[index]);
  return firstDifference === -1 ? before.length : firstDifference;
}

/** A longest-common-subsequence diff. */
function diffByComparingEveryLine(before: readonly string[], after: readonly string[]): DiffLine[] {
  // common[i][j] is how many lines the texts share from line i of before and line j of after on.
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const row = common[i];
      const next = common[i + 1];
      if (row !== undefined && next !== undefined) {
        row[j] = before[i] === after[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const old = before[i];
    const now = after[j];
    if (old !== undefined && old === now) {
      lines.push({ kind: 'same', text: old });
      i += 1;
      j += 1;
    } else if (old !== undefined && (now === undefined || (common[i + 1]?.[j] ?? 0) >= (common[i]?.[j + 1] ?? 0))) {
      lines.push({ kind: 'removed', text: old });
      i += 1;
    } else if (now !== undefined) {
      lines.push({ kind: 'added', text: now });
      j += 1;
    }
  }
  return lines;
}

/**
 * Each removed line is ahead of the added lines that replace it. In texts with too many lines to compare every one
 * with every other, what lies between the first and the last change is one block when it is still too long.
 */
export function diffLines(before: readonly string[], after: readonly string[]): DiffLine[] {
  if (before.length * after.length <= mostLinePairsCompared) {
    return diffByComparingEveryLine(before, after);
  }
  const start = sharedStartLength(before, after);
  const [restBefore, restAfter] = [before.slice(start), after.slice(start)];
  const end = sharedStartLength(restBefore.toReversed(), restAfter.toReversed());
  const removed = restBefore.slice(0, restBefore.length - end);
  const added = restAfter.slice(0, restAfter.length - end);
  return [
    ...linesOf('same', before.slice(0, start)),
    ...(removed.length * added.length <= mostLinePairsCompared
      ? diffByComparingEveryLine(removed, added)
      : [...linesOf('removed', removed), ...linesOf('added', added)]),
    ...linesOf('same', restBefore.slice(removed.length)),
  ];
}

export function foldUnchanged(lines: readonly DiffLine[], contextLinesBesideChange = 3): (DiffLine | DiffFold)[] {
  const folded: (DiffLine | DiffFold)[] = [];
  let start = 0;
  while (start < lines.length) {
    let end = start;
    while (end < lines.length && lines[end]?.kind === 'same') {
      end += 1;
    }
    const foldStart = start === 0 ? start : start + contextLinesBesideChange;
    const foldEnd = end === lines.length ? end : end - contextLinesBesideChange;
    if (foldEnd - foldStart > 1) {
      folded.push(...lines.slice(start, foldStart), {
        kind: 'fold',
        lines: lines.slice(foldStart, foldEnd).map((line) => line.text),
      });
      folded.push(...lines.slice(foldEnd, end));
    } else {
      folded.push(...lines.slice(start, end));
    }
    const changed = lines[end];
    if (changed !== undefined) {
      folded.push(changed);
    }
    start = end + 1;
  }
  return folded;
}
