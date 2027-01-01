import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';

import { checkedFolder } from './support/checked-folder.mjs';

const { directory, git, check } = await checkedFolder('check-text-casing.mjs');

test('reports capitalized words in labels and messages unless they name something', async () => {
  // Committed, then deleted from the working tree.
  await mkdir(path.join(directory, 'packages/web/src/views'), { recursive: true });
  await writeFile(path.join(directory, 'packages/web/src/views/old.tsx'), 'export const Old = () => <p>Old</p>;\n');
  await git('add', 'packages/web/src/views/old.tsx');
  await rm(path.join(directory, 'packages/web/src/views/old.tsx'));

  const violations = await check({
    'packages/web/src/app/bypass.ts':
      "export const modes = [['always', 'Always'], ['pull_request', 'Pull requests only']] as const;\nexport const kinds = ['Branch', 'Tag'] as const;\n",
    'packages/web/src/app/messages.ts': [
      "export const signedOut = 'Signed Out Now.';",
      "export const headers = { 'Content-Type': 'text/plain', Accept: 'Any Type' };",
      'export const cookie = (name: string) => `${name}=1; Path=/; Secure; HttpOnly; SameSite=Lax`;',
      "const done = 'Two changes stay written.';",
      'export const partly = `${done} This is what is left.`;',
      'export const plans = (count: number) => `${count} Plans left`;',
      "export const security = 'GitHub Advanced Security is on. More Security follows.';",
      "export const yaml = `rulesets:\n  - name: 'Main: Block Deletion'\n`;",
      "export const reached = 'The Worker answered; CodeQL ran.';",
      'export const review = (count: number) => `${count} Rulesets need a review.`;',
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
      '    <Menu items={[{ label: \'Pull Requests Only\' }]} heading="Save Changes" />',
      "    <button>{'Delete Forever ' + name}</button>",
      '    <p>{failure} Reload the page to try once more.</p>',
      "    <p>{'Then choose Compare for ' + name}</p>",
      '    <p>Pick a Branch or a Tag, then choose Compare.</p>',
      '    <p>{count} Profiles use this ruleset.</p>',
      '    <p>Copy your Tag to each Branch. Open the Repositories page.</p>',
      '    <button>Reset all</button>',
      '    <p>To start over, use the Reset all option in the menu.</p>',
      '  </section>',
      ');',
    ].join('\n'),
  });

  const message =
    'is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs';
  expect(violations).toEqual([
    `packages/web/src/app/messages.ts:1: "Out" in "Signed Out Now." ${message}`,
    `packages/web/src/app/messages.ts:1: "Now" in "Signed Out Now." ${message}`,
    `packages/web/src/app/messages.ts:2: "Type" in "Any Type" ${message}`,
    `packages/web/src/app/messages.ts:6: "Plans" in "Plans left" ${message}`,
    `packages/web/src/app/messages.ts:7: "Security" in "GitHub Advanced Security is on. More Security follows." ${message}`,
    `packages/web/src/app/messages.ts:12: "Rulesets" in "Rulesets need a review." ${message}`,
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

test("reads the guide's Markdown, where code and bold words keep their own form", async () => {
  const violations = await check({
    'packages/docs/en-US/page.md': [
      '---',
      'title: Two Words',
      'summary: >-',
      '  What a Profile holds.',
      '---',
      '',
      '## Reusable Rulesets',
      '',
      'Click **Review',
      'apply**, or run `repotted Plan.` Then read [the Diff](plan.md).',
      '',
      '- **Saved first.** Each Ruleset is saved.',
      '',
      '| Setting | What it does |',
      '| --- | --- |',
      '| `Name` | Names a Tag |',
      '',
      '```yaml',
      'name: Two Words In Code',
      '```',
    ].join('\n'),
  });

  const inGuide = violations.filter((violation) => violation.startsWith('packages/docs/'));
  expect(inGuide.map((violation) => violation.replace(/ is capitalized.*$/u, ''))).toEqual([
    'packages/docs/en-US/page.md:2: "Words" in "Two Words"',
    'packages/docs/en-US/page.md:4: "Profile" in "What a Profile holds."',
    'packages/docs/en-US/page.md:7: "Rulesets" in "Reusable Rulesets"',
    'packages/docs/en-US/page.md:9: "Diff" in "Click control, or run code. Then read the Diff."',
    'packages/docs/en-US/page.md:12: "Ruleset" in "Saved first. Each Ruleset is saved."',
    'packages/docs/en-US/page.md:16: "Tag" in "Names a Tag"',
  ]);
});
