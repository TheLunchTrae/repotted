import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

const run = promisify(execFile);
const script = path.join(import.meta.dirname, 'check-text-casing.mjs');
const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-casing-')));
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

test('reports capitalized words in labels and messages unless they name something', async () => {
  const violations = await check({
    'packages/web/src/app/bypass.ts':
      "export const modes = [['always', 'Always'], ['pull_request', 'Pull requests only']] as const;\nexport const kinds = ['Branch', 'Tag'] as const;\n",
    'packages/web/src/views/view.tsx': [
      'export const View = ({ count, busy, name, first }: { count: number; busy: boolean; name: string; first: string }) => (',
      '  <section>',
      '    <h2>Profile</h2>',
      '    <button>Keep Mine</button>',
      '    <h2>New Profile</h2>',
      '    <a aria-label="Back to Rulesets">Back</a>',
      "    <button>{busy ? 'Saving Changes' : 'Save'}</button>",
      '    <p>{count} Profiles</p>',
      '    <button title={`Delete ${name} Forever`}>Delete</button>',
      '    <button>Compare</button>',
      '    <a>Repositories</a>',
      '    <p>Sign in with GitHub to reach the repositories you install the Repotted App on.</p>',
      '    <p>Open the Repositories page and choose Compare. Press Ctrl+K to edit the YAML.</p>',
      '    <p>Always and Pull requests only record each bypass.</p>',
      '    <p><strong>Imported.</strong> These settings apply once.</p>',
      "    <p>{`${first} has unsaved changes.`}{' '}Signing out discards them.</p>",
      '    <button>New {name}</button>',
      '    <h2>Preview a Branch</h2>',
      '  </section>',
      ');',
    ].join('\n'),
  });

  expect(violations).toEqual([
    'packages/web/src/views/view.tsx:4: "Mine" in "Keep Mine" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:5: "Profile" in "New Profile" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:6: "Rulesets" in "Back to Rulesets" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:7: "Changes" in "Saving Changes" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:8: "Profiles" in "Profiles" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:9: "Forever" in "Forever" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
    'packages/web/src/views/view.tsx:18: "Branch" in "Preview a Branch" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs',
  ]);
});
