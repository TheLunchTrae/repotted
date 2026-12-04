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
  // Committed, then deleted from the working tree.
  await mkdir(path.join(directory, 'packages/web/src/views'), { recursive: true });
  await writeFile(path.join(directory, 'packages/web/src/views/old.tsx'), 'export const Old = () => <p>Old</p>;\n');
  await run('git', ['add', 'packages/web/src/views/old.tsx'], { cwd: directory });
  await rm(path.join(directory, 'packages/web/src/views/old.tsx'));

  const violations = await check({
    'packages/web/src/app/bypass.ts':
      "export const modes = [['always', 'Always'], ['pull_request', 'Pull requests only']] as const;\nexport const kinds = ['Branch', 'Tag'] as const;\n",
    'packages/web/src/app/messages.ts': [
      "import type { Mode } from 'Shared Mode Types';",
      "export type Kind = 'Pull Request' | 'Branch';",
      "export const signedOut = 'Signed Out Now.';",
      "export const missing = (text: string) => text === 'Not Found' || text.includes('Bad Gateway');",
      "export const headers = { 'Content-Type': 'text/plain', Accept: 'Any Type' };",
      'export const cookie = (name: string) => `${name}=1; Path=/; Secure; HttpOnly; SameSite=Lax`;',
      "const done = 'Two changes stay written.';",
      'export const partly = `${done} This is what is left.`;',
      'export const plans = (count: number) => `${count} Plans left`;',
      "export const security = 'GitHub Advanced Security is on. More Security follows.';",
      "export const yaml = `rulesets:\n  - name: 'Main: Block Deletion'\n`;",
      "export const reached = 'The Worker answered; CodeQL ran.';",
      'export const review = (count: number) => `${count} Rulesets need a review.`;',
      'export const isPage = (name: string, title: string) => title === `${name} Settings Page`;',
    ].join('\n'),
    'packages/web/src/views/view.tsx': [
      'export const View = ({ count, busy, name, first, failure }: { count: number; busy: boolean; name: string; first: string; failure: string }) => (',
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
      '    <Menu items={[{ label: \'Pull Requests Only\' }]} heading="Save Changes" className="Wide Card" />',
      "    <button>{'Delete Forever ' + name}</button>",
      '    <p>{failure} Reload the page to try once more.</p>',
      "    <p>{'Then choose Compare for ' + name}</p>",
      '    <p>Pick a Branch or a Tag, then choose Compare.</p>',
      '    <p>{count} Profiles use this ruleset.</p>',
      '    <p>Copy your Tag to each Branch. Open the Repositories page.</p>',
      '    <button>Reset all</button>',
      '    <p>To start over, use the Reset all option in the menu.</p>',
      '    <p>{busy && <span className="spinner" />} Waiting for GitHub.</p>',
      '    <p>{busy ? <span className="spinner" /> : undefined} Loading the plan.</p>',
      '    <p>{busy ? <span className="spinner" /> : false} Reading the rulesets.</p>',
      '    <p>{busy ? <span className="spinner" /> : null} Saving the profile.</p>',
      '  </section>',
      ');',
    ].join('\n'),
    // Each component names its prop as the other's const.
    'packages/web/src/views/aliases.tsx': [
      'export const A = ({ label }: { label: string }) => {',
      '  const text = label;',
      '  return <p>{text} Choose a profile.</p>;',
      '};',
      'export const B = ({ text }: { text: string }) => {',
      '  const label = text;',
      '  return <p>{label}</p>;',
      '};',
      "const notice = 'Saved.';",
      'export const C = ({ notice }: { notice: string }) => <p>{notice} Next step.</p>;',
      'const first = second;',
      'const second = first;',
      'export const D = () => <p>{first} Then wait.</p>;',
    ].join('\n'),
  });

  const message =
    'is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs';
  expect(violations).toEqual([
    `packages/web/src/app/messages.ts:3: "Out" in "Signed Out Now." ${message}`,
    `packages/web/src/app/messages.ts:3: "Now" in "Signed Out Now." ${message}`,
    `packages/web/src/app/messages.ts:5: "Type" in "Any Type" ${message}`,
    `packages/web/src/app/messages.ts:9: "Plans" in "Plans left" ${message}`,
    `packages/web/src/app/messages.ts:10: "Security" in "GitHub Advanced Security is on. More Security follows." ${message}`,
    `packages/web/src/app/messages.ts:15: "Rulesets" in "Rulesets need a review." ${message}`,
    `packages/web/src/views/aliases.tsx:3: "Choose" in "Choose a profile." ${message}`,
    `packages/web/src/views/aliases.tsx:10: "Next" in "Next step." ${message}`,
    `packages/web/src/views/aliases.tsx:13: "Then" in "Then wait." ${message}`,
    `packages/web/src/views/view.tsx:4: "Mine" in "Keep Mine" ${message}`,
    `packages/web/src/views/view.tsx:5: "Profile" in "New Profile" ${message}`,
    `packages/web/src/views/view.tsx:6: "Rulesets" in "Back to Rulesets" ${message}`,
    `packages/web/src/views/view.tsx:7: "Changes" in "Saving Changes" ${message}`,
    `packages/web/src/views/view.tsx:8: "Profiles" in "Profiles" ${message}`,
    `packages/web/src/views/view.tsx:9: "Forever" in "Forever" ${message}`,
    `packages/web/src/views/view.tsx:18: "Branch" in "Preview a Branch" ${message}`,
    `packages/web/src/views/view.tsx:19: "Requests" in "Pull Requests Only" ${message}`,
    `packages/web/src/views/view.tsx:19: "Only" in "Pull Requests Only" ${message}`,
    `packages/web/src/views/view.tsx:19: "Changes" in "Save Changes" ${message}`,
    `packages/web/src/views/view.tsx:20: "Forever" in "Delete Forever" ${message}`,
    `packages/web/src/views/view.tsx:21: "Reload" in "Reload the page to try once more." ${message}`,
    `packages/web/src/views/view.tsx:23: "Branch" in "Pick a Branch or a Tag, then choose Compare." ${message}`,
    `packages/web/src/views/view.tsx:23: "Tag" in "Pick a Branch or a Tag, then choose Compare." ${message}`,
    `packages/web/src/views/view.tsx:24: "Profiles" in "Profiles use this ruleset." ${message}`,
    `packages/web/src/views/view.tsx:25: "Tag" in "Copy your Tag to each Branch. Open the Repositories page." ${message}`,
    `packages/web/src/views/view.tsx:25: "Branch" in "Copy your Tag to each Branch. Open the Repositories page." ${message}`,
  ]);
});
