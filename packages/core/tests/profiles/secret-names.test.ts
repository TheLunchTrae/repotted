import { readFile, writeFile } from 'node:fs/promises';

import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

import { parseRepo } from '../../src/github/client.js';
import { createPlan } from '../../src/plan/plan.js';
import { parsePlan } from '../../src/plan/saved-plan.js';
import { readProfileForEditing } from '../../src/profiles/editing.js';
import { exportProfile, readProfileImport, withBundledInside } from '../../src/profiles/profile-export.js';
import {
  editOwnSettings,
  editProfile,
  resolveOwnSettings,
  resolveProfile,
  resolveProfilesTogether,
} from '../../src/profiles/profile.js';
import {
  createStagedApply,
  discardStagedApply,
  editStagedApply,
  planStagedApply,
  resolveStagedApply,
  saveStagedEdits,
} from '../../src/staging/staged.js';
import { FakeGitHub } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory: folder, write } = await temporaryFolder();
const pasted = 'made-up-value-0123';
const nameNeverValue = "A profile holds a secret's name, never its value";

function messageOf(work: Promise<unknown>): Promise<string> {
  return work.then(
    () => 'accepted',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

describe('secret names', () => {
  test('join by name in any case across profiles, and an environment replaces an earlier one whole', async () => {
    const base = await write(
      'join/base.yaml',
      [
        'secrets: [{ name: NPM_TOKEN }, { name: DEPLOY_KEY }, { name: LATER, draft: true }]',
        'environments: [{ name: production, secrets: [{ name: SIGNING_KEY }] }]',
        '',
      ].join('\n'),
    );
    const later = await write(
      'join/later.yaml',
      'secrets: [{ name: npm_token }, { name: EXTRA }]\nenvironments: [{ name: Production, secrets: [{ name: OTHER }] }]\n',
    );

    const together = await resolveProfilesTogether([base, later]);

    expect(together.profile).toEqual({
      secrets: [{ name: 'npm_token' }, { name: 'DEPLOY_KEY' }, { name: 'EXTRA' }],
      environments: [{ name: 'Production', secrets: [{ name: 'OTHER' }] }],
    });
    expect(together.sources.secrets).toEqual({ npm_token: later, DEPLOY_KEY: base, EXTRA: later });
    expect(together.drafts.secrets).toEqual([{ name: 'LATER', draft: true }]);
  });

  test('come with a reusable environment, exported and written into a profile too', async () => {
    await write(
      'reusable/production.yaml',
      'kind: environment\nenvironments: [{ name: production, secrets: [{ name: SIGNING_KEY }] }]\n',
    );
    const user = await write('reusable/app.yaml', 'references: { environments: [./production.yaml] }\n');
    const environments = [{ name: 'production', secrets: [{ name: 'SIGNING_KEY' }] }];

    expect((await resolveProfile(user)).profile.environments).toEqual(environments);
    const inside = await write('reusable/inside.yaml', withBundledInside(readProfileImport(await exportProfile(user))));
    expect((await resolveProfile(inside)).profile.environments).toEqual(environments);
  });

  test("are kept in a repository's own settings", async () => {
    const own = { file: `${folder}/own/app.yaml`, repository: 'lunch/app', profiles: [] };

    await editOwnSettings(own, [{ list: 'secrets', name: 'NPM_TOKEN', entry: { name: 'NPM_TOKEN' } }]);

    expect((await resolveOwnSettings(own)).profile.secrets).toEqual([{ name: 'NPM_TOKEN' }]);
  });

  test('that an apply sets alone are saved to its profile, and one it excludes leaves its plan', async () => {
    const profile = await write('staged/profile.yaml', 'secrets: [{ name: NPM_TOKEN }, { name: DEPLOY_KEY }]\n');
    const file = `${folder}/staged/apply.yaml`;
    await createStagedApply(file, 'lunch/app', [profile], [], { secrets: [{ name: 'EXTRA' }] });
    await editStagedApply(file, [{ exclude: 'secrets/npm_token', excluded: true }]);

    const { plan, exclusions } = await planStagedApply(new FakeGitHub(), file);

    expect(plan.secrets.map(({ name }) => name)).toEqual(['DEPLOY_KEY', 'EXTRA']);
    expect(exclusions).toEqual([]);
    await saveStagedEdits(file);
    expect((await resolveProfile(profile)).profile.secrets?.map(({ name }) => name)).toEqual([
      'NPM_TOKEN',
      'DEPLOY_KEY',
      'EXTRA',
    ]);
  });

  test('cannot be owned in full by a staged apply', async () => {
    const file = await write('owned.yaml', 'apply_to: lunch/app\nauthoritative: [secrets]\n');

    await expect(resolveStagedApply(file)).rejects.toThrow('Invalid option');
  });

  test.each([
    ['name: 1KEY', 'A secret name is letters, digits and underscores, and cannot start with a digit'],
    ['name: GITHUB_KEY', 'A secret name cannot start with GITHUB_, which GitHub keeps for itself'],
    ['name: KEY, absent: true', "A profile can't delete a secret, so its entry can't have absent"],
    ['name: KEY }, { name: key', 'Secret "key" appears more than once'],
  ])('are refused at the top level and in an environment when wrong: %s', async (entry, message) => {
    const top = await write('wrong/top.yaml', `secrets: [{ ${entry} }]\n`);
    const inside = await write('wrong/inside.yaml', `environments: [{ name: production, secrets: [{ ${entry} }] }]\n`);

    await expect(resolveProfile(top)).rejects.toThrow(message);
    await expect(resolveProfile(inside)).rejects.toThrow(message);
  });

  test('that are a token pasted in place of a name are refused without it', async () => {
    const token = ['ghp', 'a1'.repeat(18)].join('_');
    for (const text of [
      `secrets: [{ name: ${token} }]`,
      `secrets: [{ name: API_KEY${token.toUpperCase()} }]`,
      `environments: [{ name: production, secrets: [{ name: API_KEY_${token} }] }]`,
      `secrets: [{ name: ${token}, draft: true }]`,
      `environments: [{ name: production, draft: true, secrets: [{ name: ${token} }] }]`,
      `secrets: [{ name: ${token} }, { name: ${token} }]`,
      `secrets: [{ name: ${token}, draft: true }, { name: ${token}, draft: true }]`,
      `environments: [{ name: production, secrets: [{ name: ${token} }, { name: ${token} }] }]`,
    ]) {
      const message = await messageOf(resolveProfile(await write('token.yaml', text)));

      expect(message).toContain(`${nameNeverValue}, and this name looks like a GitHub token`);
      expect(message.toLowerCase()).not.toContain(token);
    }
  });
});

describe("a secret's value", () => {
  const withValue = `{ name: NPM_TOKEN, value: ${pasted} }`;

  test.each([
    ['a profile', `secrets: [${withValue}]`],
    ['a draft', `secrets: [{ name: NPM_TOKEN, value: ${pasted}, draft: true }]`],
    ['another field', `secrets: [{ name: NPM_TOKEN, valeu: ${pasted} }]`],
    ['an environment', `environments: [{ name: production, secrets: [${withValue}] }]`],
    ['a draft environment', `environments: [{ name: production, draft: true, secrets: [${withValue}] }]`],
    ['a reusable environment', `kind: environment\nenvironments: [{ name: production, secrets: [${withValue}] }]`],
    ["a repository's own settings", `kind: repository\napply_to: lunch/app\nsecrets: [${withValue}]`],
    ['an absent environment', `environments: [{ name: production, absent: true, secrets: [${withValue}] }]`],
    ['the list of drafts', `drafts: { secrets: [${withValue}] }`],
    ['an environment under drafts', `drafts: { environments: [{ name: production, secrets: [${withValue}] }] }`],
  ])('is refused in %s, without being repeated, and an edit leaves the file as it was', async (_, text) => {
    const file = await write('value.yaml', `${text}\n`);

    const messages = [
      await messageOf(resolveProfile(file)),
      await messageOf(editProfile(file, [{ path: ['repository', 'has_wiki'], value: false }])),
      ...((await readProfileForEditing(file)).problems ?? []).map(({ message }) => message),
    ];

    expect(messages.length).toBeGreaterThan(2);
    for (const message of messages) {
      expect(message).toContain(nameNeverValue);
      expect(message).not.toContain(pasted);
    }
    expect(await readFile(file, 'utf8')).toBe(`${text}\n`);
  });

  test.each([
    ['a map of values', `secrets: { NPM_TOKEN: ${pasted} }`],
    ['a list of values', `secrets: [${pasted}]`],
    ['a map in a draft environment', `environments: [{ name: a, draft: true, secrets: { NPM_TOKEN: ${pasted} } }]`],
    ['a list in a draft environment', `environments: [{ name: a, draft: true, secrets: [${pasted}] }]`],
  ])('is refused as %s, without being repeated', async (_, text) => {
    const message = await messageOf(resolveProfile(await write('shape.yaml', text)));

    expect(message).toContain('Invalid input');
    expect(message).not.toContain(pasted);
  });

  test('under a misspelled key of an environment leaves a one-off apply when it starts and when it is edited', async () => {
    const file = `${folder}/misspelled.yaml`;
    const environments = [{ name: 'production', wait_timer: 5, secret: [{ name: 'NPM_TOKEN', value: pasted }] }];

    await createStagedApply(file, 'lunch/app', [], ['labels'], { environments });

    const created = await readFile(file, 'utf8');
    expect(created).not.toContain(pasted);
    expect(parse(created)).toEqual({
      apply_to: 'lunch/app',
      authoritative: ['labels'],
      environments: [{ name: 'production', wait_timer: 5 }],
    });
    await writeFile(file, `${created}variables: [{ name: REGION, value: eu, secret: ${pasted} }]\n`);
    await editStagedApply(file, [{ path: ['repository', 'has_wiki'], value: false }]);
    expect(parse(await readFile(file, 'utf8'))).toEqual({
      apply_to: 'lunch/app',
      authoritative: ['labels'],
      environments: [{ name: 'production', wait_timer: 5 }],
      variables: [{ name: 'REGION', value: 'eu' }],
      repository: { has_wiki: false },
    });
  });

  test.each([
    ['the repository', { secrets: [{ name: 'NPM_TOKEN', value: pasted }] }],
    ['an environment', { environments: [{ name: 'production', secrets: [{ name: 'NPM_TOKEN', value: pasted }] }] }],
  ])('is refused in a one-off edit of %s, which leaves nothing behind', async (_, edits: Record<string, unknown>) => {
    const file = `${folder}/one-off.yaml`;

    const created = await messageOf(createStagedApply(file, 'lunch/app', [], [], edits));

    expect(created).toContain(nameNeverValue);
    expect(created).not.toContain(pasted);
    await expect(readFile(file)).rejects.toThrow('ENOENT');
    await createStagedApply(file, 'lunch/app', []);
    const before = await readFile(file, 'utf8');
    const edited = await messageOf(
      editStagedApply(
        file,
        Object.entries(edits).map(([list, value]) => ({ path: [list], value })),
      ),
    );
    expect(edited).toContain(nameNeverValue);
    expect(edited).not.toContain(pasted);
    expect(await readFile(file, 'utf8')).toBe(before);
    await discardStagedApply(file);
  });

  test('is refused in the profile a saved plan holds', async () => {
    const plan = await createPlan(new FakeGitHub(), parseRepo('lunch/app'), { secrets: [{ name: 'NPM_TOKEN' }] });

    expect(() => parsePlan({ ...plan, desired: { secrets: [{ name: 'NPM_TOKEN', value: pasted }] } })).toThrow(
      nameNeverValue,
    );
  });
});
