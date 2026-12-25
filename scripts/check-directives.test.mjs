import { expect, test } from 'vitest';

import { checkedFolder } from './support/checked-folder.mjs';

const { check } = await checkedFolder('check-directives.mjs');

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
