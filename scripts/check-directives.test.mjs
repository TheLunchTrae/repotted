import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

const run = promisify(execFile);
const script = path.join(import.meta.dirname, 'check-directives.mjs');
// A real path: on macOS the temp folder is a symlink, and the child's cwd() is the real path it names files relative to.
const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-directives-')));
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

test('reports malformed directives in comments and nothing in code or JSX text', async () => {
  const violations = await check({
    'cases.ts': [
      '// eslint-disable-next-line no-console -- a reason',
      '// oxlint-disable-next-line no-console',
      '// eslint-disable-next-line no-console',
      '/* eslint-disable */',
      "export const text = ['// eslint-disable-line', `${String(1)} /* eslint-disable */`, /\\/\\/ eslint-disable-line/u];",
      '/**',
      ' * @returns {string} // eslint-disable-line',
      ' */',
      'export const last = 1; // eslint-disable-line',
    ].join('\n'),
    'view.tsx': [
      'export const view = (',
      '  <p>',
      '    <b>/* eslint-disable */</b>',
      '    {/* eslint-disable */}',
      '  </p>',
      ');',
    ].join('\n'),
  });

  expect(violations).toEqual([
    'cases.ts:2: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>',
    'cases.ts:3: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>',
    'cases.ts:4: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>',
    'cases.ts:9: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>',
    'view.tsx:4: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>',
  ]);
});

test('leaves files that git ignores unchecked', async () => {
  const violations = await check({
    '.gitignore': '.scratch/\n',
    '.scratch/probe.mjs': '/* eslint-disable */\n',
    'cases.ts': 'export const checked = 1;\n',
    'view.tsx': 'export const view = <p />;\n',
  });

  expect(violations).toEqual([]);
});
