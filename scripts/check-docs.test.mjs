import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

const run = promisify(execFile);
const script = path.join(import.meta.dirname, 'check-docs.mjs');
const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-docs-')));
await run('git', ['init', '--quiet'], { cwd: directory });

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function check(files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.join(directory, path.dirname(name)), { recursive: true });
    await writeFile(path.join(directory, name), text);
  }
  try {
    await run(execPath, [script], { cwd: directory });
    return [];
  } catch (error) {
    return error.stderr.trim().split('\n');
  }
}

test('reports links, code names, and failure notes that no longer match the repository', async () => {
  const violations = await check({
    '.gitignore': 'dist/\n',
    'packages/cli/src/auth/sign-in.ts': 'export function resolveToken() {}\nexport class FakeGitHub {}\n',
    'docs/developer/guide.md': [
      '# Guide',
      '',
      '## Plans and `apply`',
      '',
      '## Plans and `apply`',
      '',
      'See [plans](#plans-and-apply-1), [the user guide](../user/use.md#apply), and [sign-in](../../packages/cli/src/auth/).',
      'See [gone](missing.md) and [a heading](../user/use.md#no-such-heading).',
      '`resolveToken` in `auth/sign-in.ts` and `FakeGitHub` hold; `dist/repotted.js` is built.',
      '`packages/cli/dist/repotted.js` is a build product.',
      '`resolveTokens` in `auth.ts`, and `Account.refused`, moved.',
      '`packages/cli/src/auth/token.ts` is gone.',
      '| Signed in | 401 | **Failure:** the page keeps stale data. |',
      '| Signed in | 403 | **Failure:** the page loops ([#12](https://github.com/o/r/issues/12)). |',
      '',
      '```sh',
      'node `packages/none.mjs` [x](nowhere.md)',
      '```',
    ].join('\n'),
    'docs/user/use.md': [
      '# Use',
      '',
      '## Apply',
      '',
      'Profiles such as `examples/base.yaml` and `settings.has_wiki` read as written.',
      'The planner in `packages/core/src/plan/plan.ts` and [its source](../../packages/cli/src/auth/sign-in.ts).',
    ].join('\n'),
  });

  expect(violations).toEqual([
    'docs/developer/guide.md:8: link to missing.md: no such file',
    'docs/developer/guide.md:8: link to ../user/use.md#no-such-heading: no such heading',
    'docs/developer/guide.md:11: `resolveTokens`: not found in the code or config',
    'docs/developer/guide.md:11: `auth.ts`: no tracked file has this name',
    'docs/developer/guide.md:11: `Account.refused`: not found in the code or config',
    'docs/developer/guide.md:12: `packages/cli/src/auth/token.ts`: no such file or folder',
    'docs/developer/guide.md:13: a **Failure:** note links the issue that tracks it',
    'docs/user/use.md:6: link to ../../packages/cli/src/auth/sign-in.ts: the user guide describes behavior, not source',
    'docs/user/use.md:6: `packages/core/src/plan/plan.ts`: the user guide describes behavior, not source',
  ]);
});
