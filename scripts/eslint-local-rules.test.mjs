import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

const oxlint = path.join(import.meta.dirname, '../node_modules/.bin/oxlint');
const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-rules-')));

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function lint(rules, files) {
  const config = {
    jsPlugins: [{ name: 'standards', specifier: path.join(import.meta.dirname, 'eslint-local-rules.mjs') }],
    rules,
  };
  await writeFile(path.join(directory, '.oxlintrc.json'), JSON.stringify(config));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.join(directory, path.dirname(name)), { recursive: true });
    await writeFile(path.join(directory, name), text);
  }
  const { stdout } = await promisify(execFile)(oxlint, ['--format', 'unix', ...Object.keys(files)], {
    cwd: directory,
  }).catch((error) => error);
  return stdout
    .split('\n')
    .filter((line) => line.includes('[Error/standards('))
    .map((line) => line.replace(/^([^:]+:\d+):\d+: (.*) \[Error\/standards\(([\w-]+)\)\]$/u, '$1 $3 $2'));
}

test('reports test runner variables however shipped code reads them', async () => {
  const problems = await lint(
    { 'standards/no-test-runner-branch': 'error' },
    {
      'packages/core/src/runner.ts': [
        'const environment = process.env;',
        'const { VITEST } = process.env;',
        "export const reads = [process.env.NODE_ENV, process.env['VITEST_POOL_ID'], environment.VITEST_WORKER_ID, VITEST];",
        'export const meta = [import.meta.vitest, import.meta.env, import.meta.url, process.env.GITHUB_TOKEN];',
      ].join('\n'),
    },
  );

  expect(problems).toEqual([
    'packages/core/src/runner.ts:2 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading NODE_ENV.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST_POOL_ID.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST_WORKER_ID.',
    'packages/core/src/runner.ts:4 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading import.meta.vitest.',
    'packages/core/src/runner.ts:4 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading import.meta.env.',
  ]);
});

test('reports source imports by a .ts name or into another package', async () => {
  const problems = await lint(
    { 'standards/source-imports': 'error' },
    {
      'packages/web/src/app/imports.ts': [
        "import { plan } from '../../../core/src/plan.js';",
        "import { local } from './local.ts';",
        "import { shared } from '../shared/shared.js';",
        "import { core } from '@repotted/core';",
        "export { view } from './view.tsx';",
        "export const later = () => import('../../../cli/src/main.js');",
        'export const all = [plan, local, shared, core];',
      ].join('\n'),
    },
  );

  expect(problems).toEqual([
    'packages/web/src/app/imports.ts:1 source-imports Import another package by its package name, so its index decides what it offers, instead of ../../../core/src/plan.js.',
    'packages/web/src/app/imports.ts:2 source-imports Name ./local.ts by its .js name, as the rest of the bundled source does. Only files that Node runs directly, such as build.ts, use .ts.',
    'packages/web/src/app/imports.ts:5 source-imports Name ./view.tsx by its .js name, as the rest of the bundled source does. Only files that Node runs directly, such as build.ts, use .ts.',
    'packages/web/src/app/imports.ts:6 source-imports Import another package by its package name, so its index decides what it offers, instead of ../../../cli/src/main.js.',
  ]);
});
