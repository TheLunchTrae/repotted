import { expect, test } from 'vitest';

import { rulesetsThatBlockSyncs } from '../../src/app/profiles/rulesets-that-block-syncs.js';

function covers(pattern: string, branch: string): boolean {
  const ruleset = {
    name: 'Main',
    conditions: { ref_name: { include: [pattern], exclude: [] } },
    rules: [{ type: 'pull_request' }],
  };
  return rulesetsThatBlockSyncs({ rulesets: [ruleset] }, branch).length > 0;
}

test.each([
  ['refs/heads/main', 'main'],
  ['refs/heads/m*n', 'main'],
  ['refs/heads/m*n', 'mn'],
  ['refs/heads/ma?n', 'main'],
  ['refs/heads/*', 'main'],
  ['refs/heads/**/*', 'main'],
  ['refs/heads/**/*', 'team/web/main'],
  ['refs/heads/**/main', 'main'],
  ['refs/heads/**/main', 'team/web/main'],
  ['**/main', 'main'],
  ['refs/heads/team/**', 'team/main'],
  ['refs/heads/[main]', '[main]'],
  ['refs/heads/v1.0+x', 'v1.0+x'],
])('%s covers the branch %s', (pattern, branch) => {
  expect(covers(pattern, branch)).toBe(true);
});

test.each([
  ['main', 'main'],
  ['refs/heads/main', 'main2'],
  ['refs/heads/ma?n', 'man'],
  ['refs/heads/team?main', 'team/main'],
  ['refs/heads/*', 'team/main'],
  ['refs/heads/**', 'team/main'],
  ['refs/heads/**/main', 'team/domain'],
  ['refs/heads/[main]', 'm'],
  ['refs/heads/v1.0', 'v1x0'],
])('%s does not cover the branch %s', (pattern, branch) => {
  expect(covers(pattern, branch)).toBe(false);
});

test('a pattern with many stars is matched without delay', () => {
  const started = performance.now();
  expect(covers(`refs/heads/${'*a'.repeat(500)}b`, 'a'.repeat(250))).toBe(false);
  expect(performance.now() - started).toBeLessThan(1000);
});
