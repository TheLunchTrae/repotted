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

test('passes conventional titles of up to 72 characters', async () => {
  for (const title of [
    'fix(web): keep a live false value when a write names another setting too',
    'feat!: drop the `plan --json` flag',
    'docs: `plan` output keeps its order',
    'fix: 2fa prompts wait for the code',
    'chore: .gitignore the artifacts folder',
    'chore(deps-dev): @types/node 26',
    'docs: link the GitHub API reference',
  ]) {
    expect(await check(title), title).toEqual([]);
  }
});

test('reports each way a title breaks the format', async () => {
  const type =
    '- start with a Conventional Commits type such as fix: or docs(scope): (build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test), with a scope of lowercase letters, digits, and hyphens';
  expect(await check('Update the docs.')).toEqual([type, '- drop the punctuation that ends it']);
  expect(await check('feat: Stage an import behind a sync that is already running in the folder')).toEqual([
    '- start the description after the type in lowercase',
    '- shorten it to 72 characters or fewer; it has 73',
  ]);
  expect(await check('fix: keep the plan?')).toEqual(['- drop the punctuation that ends it']);
  for (const title of ['fixes: the ruleset diff', 'WIP fix: keep x', 'fix(Web): keep x', 'fix(core,web): keep x']) {
    expect(await check(title), title).toEqual([type]);
  }
});
