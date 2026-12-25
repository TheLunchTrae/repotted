import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

// Oxlint's own launcher, run by this Node, so the test doesn't depend on the
// shell shim in node_modules/.bin, which Windows can't spawn directly.
const oxlint = path.join(import.meta.dirname, '../node_modules/oxlint/bin/oxlint');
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
  // Oxlint exits 1 when it reports a problem; its output is still the result.
  const { stdout } = await promisify(execFile)(execPath, [oxlint, '--format', 'unix', ...Object.keys(files)], {
    cwd: directory,
  }).catch((error) => {
    if (error.code !== 1) {
      throw error;
    }
    return error;
  });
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
        'export const meta = [import.meta.url, process.env.GITHUB_TOKEN];',
        "export const has = ['VITEST' in process.env, Object.hasOwn(process.env, 'NODE_ENV')];",
      ].join('\n'),
    },
  );

  expect(problems).toEqual([
    'packages/core/src/runner.ts:2 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST.',
    'packages/core/src/runner.ts:2 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading NODE_ENV.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST_POOL_ID.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST_WORKER_ID.',
    'packages/core/src/runner.ts:3 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST.',
    'packages/core/src/runner.ts:5 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading VITEST.',
    'packages/core/src/runner.ts:5 no-test-runner-branch Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading NODE_ENV.',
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
      'packages/web/src/views/packages/row/row.tsx': "export { probe } from '../../probe/probe.js';\n",
    },
  );

  expect(problems).toEqual([
    'packages/web/src/app/imports.ts:1 source-imports Import another package by its package name, so its index decides what it offers, instead of ../../../core/src/plan.js.',
    'packages/web/src/app/imports.ts:2 source-imports Name ./local.ts by its .js name, as the rest of the bundled source does. Only files that Node runs directly, such as build.ts, use .ts.',
    'packages/web/src/app/imports.ts:5 source-imports Name ./view.tsx by its .js name, as the rest of the bundled source does. Only files that Node runs directly, such as build.ts, use .ts.',
    'packages/web/src/app/imports.ts:6 source-imports Import another package by its package name, so its index decides what it offers, instead of ../../../cli/src/main.js.',
  ]);
});

test('reports mutable module bindings with advice that fits this repository', async () => {
  const problems = await lint(
    { 'standards/no-module-mutable-binding': 'error' },
    {
      'packages/core/src/bindings.ts': [
        'let count = 0;',
        'export var total = 0;',
        'export const next = () => {',
        '  let step = 1;',
        '  step += count + total;',
        '  return step;',
        '};',
      ].join('\n'),
    },
  );

  const message =
    'no-module-mutable-binding Module-scope mutable binding is ambient shared state. Keep the value on the object that owns it, or pass it in.';
  expect(problems).toEqual([
    `packages/core/src/bindings.ts:1 ${message}`,
    `packages/core/src/bindings.ts:2 ${message}`,
  ]);
});
