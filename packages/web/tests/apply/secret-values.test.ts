import { expect, test } from 'vitest';

import { SecretValues } from '../../src/app/apply/secret-values.js';

const token = { name: 'NPM_TOKEN' };

test('a value is told apart by its name and its place in any case, and goes without its trailing line breaks', () => {
  const values = new SecretValues();
  values.type({ name: 'npm_token' }, 'first\n\nsecond\r\n\n');
  values.type({ name: 'NPM_TOKEN', environment: 'Production' }, 'other');

  expect(values.valueFor(token)).toBe('first\n\nsecond');
  expect(values.typedFor(token)).toBe('first\n\nsecond\r\n\n');
  expect(values.valueFor({ name: 'NPM_TOKEN', environment: 'production' })).toBe('other');

  values.type(token, '\n');
  expect(values.valueFor(token)).toBeUndefined();
  expect(values.isEmpty).toBe(false);
  values.type(token, '');
  values.forgetAllBut([token]);
  expect(values.isEmpty).toBe(true);
});

test('48 KB of UTF-8 fits, and one byte more says how much there is', () => {
  const values = new SecretValues();
  values.type(token, `${'é'.repeat(24 * 1024)}\n`);
  expect(values.problemWith(token)).toBeUndefined();

  values.type(token, `${'é'.repeat(24 * 1024)}x`);
  expect(values.problemWith(token)).toBe('GitHub takes up to 48 KB, and this is 48.1 KB. Shorten it to apply.');
});

test('moving values leaves the ones not named where they were, and none in two places', () => {
  const [page, queue] = [new SecretValues(), new SecretValues()];
  page.type(token, 'a');
  page.type({ name: 'OTHER' }, 'b');

  queue.takeFrom(page, [token]);
  expect([page.typedFor(token), page.typedFor({ name: 'OTHER' }), queue.typedFor(token)]).toEqual(['', 'b', 'a']);

  page.takeFrom(queue);
  expect([page.typedFor(token), queue.isEmpty]).toEqual(['a', true]);
});

test('nothing that copies or prints an object shows a value', () => {
  const values = new SecretValues();
  values.type(token, 'made-up');

  const copies = [
    JSON.stringify({ values }),
    JSON.stringify([values]),
    String(values),
    JSON.stringify(structuredClone(values)),
    JSON.stringify(Reflect.ownKeys(values)),
  ];
  expect(copies.join('\n')).not.toMatch(/made-up|NPM_TOKEN/u);
});
