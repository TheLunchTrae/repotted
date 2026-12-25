import { expect, test, vi } from 'vitest';

import { RecentResults } from '../../src/shared/recent-results.js';

test('drops the result used longest ago once more than 500 are kept, or 500 more than the files listed', () => {
  const results = new RecentResults<{ readonly key: string }>();
  const make = vi.fn((key: string) => ({ key }));
  const read = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      results.get(String(index), () => make(String(index)));
    }
  };
  read(0, 500);
  read(0, 1);
  read(500, 501);
  read(0, 1);
  expect(make).toHaveBeenCalledTimes(501);
  read(1, 2);
  expect(make).toHaveBeenCalledTimes(502);

  results.makeRoomFor(1000);
  read(0, 1500);
  make.mockClear();
  read(0, 1500);
  expect(make).not.toHaveBeenCalled();
});

test('freezes what it keeps, and keeps nothing that throws', () => {
  const results = new RecentResults<{ list: { name: string }[]; bytes?: Uint8Array }>();
  expect(() =>
    results.get('key', () => {
      throw new Error('Not valid');
    }),
  ).toThrow('Not valid');
  const kept = results.get('key', () => ({ list: [{ name: 'a' }], bytes: Uint8Array.of(1) }));
  expect(Object.isFrozen(kept.list[0])).toBe(true);
  expect(results.get('key', () => ({ list: [] }))).toBe(kept);
});
