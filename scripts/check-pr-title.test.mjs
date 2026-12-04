import { execFile } from 'node:child_process';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const script = path.join(import.meta.dirname, 'check-pr-title.mjs');

async function check(title) {
  try {
    await promisify(execFile)(execPath, [script, title]);
    return [];
  } catch (error) {
    return error.stderr.trim().split('\n').slice(1);
  }
}

test('passes a conventional title of 72 characters', async () => {
  expect(await check('fix(web): keep a live false value when a write names another setting too')).toEqual([]);
  expect(await check('feat!: drop the `plan --json` flag')).toEqual([]);
});

test('reports each way a title breaks the format', async () => {
  expect(await check('Update the docs.')).toEqual([
    '- start with a Conventional Commits type such as fix: or docs(scope): (build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test)',
    '- drop the punctuation that ends it',
  ]);
  expect(await check('feat: Stage an import behind a sync that is already running in the folder')).toEqual([
    '- start the description after the type in lowercase',
    '- shorten it to 72 characters or fewer; it has 73',
  ]);
  expect(await check('fixes: the ruleset diff')).toHaveLength(1);
});
