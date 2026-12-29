import { expect, test } from 'vitest';

import { diffLines, foldUnchanged } from '../../src/app/profile-editor/line-diff.js';

function marked(before: string, after: string): string[] {
  const marks = { same: ' ', added: '+', removed: '-' };
  return diffLines(before.split(''), after.split('')).map((line) => `${marks[line.kind]}${line.text}`);
}

test('lines only one text has are removed or added, and the rest keep their order', () => {
  expect(marked('abcd', 'abcd')).toEqual([' a', ' b', ' c', ' d']);
  expect(marked('abcd', 'axcd')).toEqual([' a', '-b', '+x', ' c', ' d']);
  expect(marked('abc', 'bcd')).toEqual(['-a', ' b', ' c', '+d']);
  expect(marked('', 'ab')).toEqual(['+a', '+b']);
  expect(marked('ab', '')).toEqual(['-a', '-b']);
  expect(marked('abab', 'ab')).toEqual([' a', ' b', '-a', '-b']);
});

test('texts with too many lines to compare each keep what they share at the start and the end', () => {
  const lines = (prefix: string, count: number): string[] =>
    Array.from({ length: count }, (_, index) => `${prefix}${index}`);
  const counted = (before: readonly string[], after: readonly string[]): string[] =>
    diffLines(before, after).map(({ kind, text }) => `${kind} ${text}`);
  const shared = lines('shared', 3000);

  expect(counted([...shared, 'old', 'end'], [...shared, 'new', 'end']).slice(-3)).toEqual([
    'removed old',
    'added new',
    'same end',
  ]);
  expect(
    counted([...shared, ...shared], [...shared, ...shared, 'new']).filter((line) => !line.startsWith('same')),
  ).toEqual(['added new']);

  const replaced = counted(['start', ...lines('old', 3000), 'end'], ['start', ...lines('new', 3000), 'end']);
  expect(replaced).toEqual(['same start', ...lines('removed old', 3000), ...lines('added new', 3000), 'same end']);
});

test('unchanged lines away from a change are folded, and those beside it stay', () => {
  const before = 'abcdefghijklmnop'.split('');
  const after = 'abcdefghXjklmnop'.split('');

  const folded = foldUnchanged(diffLines(before, after), 2);

  expect(folded.map((line) => (line.kind === 'fold' ? `fold ${line.lines.join('')}` : line.text))).toEqual([
    'fold abcdef',
    'g',
    'h',
    'i',
    'X',
    'j',
    'k',
    'fold lmnop',
  ]);
  // A run of one line more than its context is shorter than the fold that would stand for it.
  expect(foldUnchanged(diffLines('abcX'.split(''), 'abcY'.split('')), 2).some((line) => line.kind === 'fold')).toBe(
    false,
  );
  expect(foldUnchanged(diffLines(['a'], ['a']))).toEqual([{ kind: 'same', text: 'a' }]);
});
