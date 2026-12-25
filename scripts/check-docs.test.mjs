import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';

import { checkedFolder } from './support/checked-folder.mjs';

const { directory, git, check } = await checkedFolder('check-docs.mjs');

test('reports links and code names that no longer match the repository', async () => {
  // Committed, then deleted from the working tree.
  await mkdir(path.join(directory, 'docs/developer'), { recursive: true });
  await writeFile(path.join(directory, 'docs/developer/old.md'), '# Old\n');
  await git('add', 'docs/developer/old.md');
  await rm(path.join(directory, 'docs/developer/old.md'));

  const violations = await check({
    '.gitignore': 'dist/\n',
    'packages/cli/src/auth/sign-in.ts': 'export function resolveToken() {}\nexport class FakeGitHub {}\n',
    'docs/developer/guide.md': [
      '# Guide',
      '',
      '## Plans and `apply`',
      '',
      'See [plans](#plans-and-apply), [the user guide](../user/use.md#apply), and [sign-in](../../packages/cli/src/auth/).',
      'See [gone](missing.md) and [a heading](../user/use.md#no-such-heading).',
      '`resolveToken` in `auth/sign-in.ts` and `FakeGitHub` hold; `dist/repotted.js` is built.',
      '`packages/cli/dist/repotted.js` is a build product.',
      '`resolveTokens` in `auth.ts`, and `Account.refused`, moved.',
      '`packages/cli/src/auth/token.ts` is gone.',
      '',
      '```sh',
      'node `packages/none.mjs` [x](nowhere.md)',
      '```',
      '',
      '~~~sh',
      '`notInCode` [x](nowhere.md)',
      '~~~',
      '',
      'See [old](old.md).',
      '',
      "Pages read [`ReadableStream`](https://developer.mozilla.org/docs/Web/API/ReadableStream); `branchProtectionRules` is GitHub's.",
      '',
      'See [`resolveTokens`](../../packages/cli/src/auth/sign-in.ts).',
    ].join('\n'),
    'docs/user/use.md': [
      '# Use',
      '',
      '## Apply',
      '',
      'Profiles such as `examples/base.yaml` and `settings.has_wiki` read as written.',
      'The planner in `packages/core/src/plan/plan.ts` and [its source](../../packages/cli/src/auth/sign-in.ts).',
      '',
      '## `_headers`',
      '',
      'See [headers](#_headers).',
    ].join('\n'),
  });

  expect(violations).toEqual([
    'docs/developer/guide.md:6: link to missing.md: no such file',
    'docs/developer/guide.md:6: link to ../user/use.md#no-such-heading: no such heading',
    'docs/developer/guide.md:9: `resolveTokens`: not found in the code or config; link it to its documentation if it names an outside API',
    'docs/developer/guide.md:9: `auth.ts`: no tracked file has this name',
    'docs/developer/guide.md:9: `Account.refused`: not found in the code or config; link it to its documentation if it names an outside API',
    'docs/developer/guide.md:10: `packages/cli/src/auth/token.ts`: no such file or folder',
    'docs/developer/guide.md:20: link to old.md: no such file',
    'docs/developer/guide.md:22: `branchProtectionRules`: not found in the code or config; link it to its documentation if it names an outside API',
    'docs/developer/guide.md:24: `resolveTokens`: not found in the code or config; link it to its documentation if it names an outside API',
    'docs/user/use.md:6: link to ../../packages/cli/src/auth/sign-in.ts: the user guide describes behavior, not source',
    'docs/user/use.md:6: `packages/core/src/plan/plan.ts`: the user guide describes behavior, not source',
  ]);
});

test('checks the code names on every line of a paragraph that wraps a code span', async () => {
  const violations = await check({
    'docs/developer/guide.md': [
      'Run `repotted plan',
      '--json`, which calls `resolveTokens` in `auth.ts`. A stray ` stays in',
      'its paragraph.',
      '',
      'Then `resolveToken` and `resolveTokens` run.',
    ].join('\n'),
    'docs/user/use.md': '# Use\n',
  });

  expect(violations).toEqual([
    'docs/developer/guide.md:2: `resolveTokens`: not found in the code or config; link it to its documentation if it names an outside API',
    'docs/developer/guide.md:2: `auth.ts`: no tracked file has this name',
    'docs/developer/guide.md:5: `resolveTokens`: not found in the code or config; link it to its documentation if it names an outside API',
  ]);
});
