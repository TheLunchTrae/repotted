import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';
import { parse, stringify } from 'yaml';

import { type GitHub, GitHubError, responseError } from '../../src/github/client.js';
import { hexDigest } from '../../src/shared/bytes.js';
import {
  addToBatch,
  applyBatch,
  batchManifest,
  batchMemberFile,
  copyEditsEverywhere,
  createBatch,
  discardBatch,
  discardBatchMember,
  editEverywhere,
  isBatchPlan,
  leaveOut,
  parseBatchPlan,
  planBatch,
  readBatch,
} from '../../src/staging/batch.js';
import { createStagedApply, editStagedApply, resolveStagedApply } from '../../src/staging/staged.js';
import { answered, FakeFleet, FakeGitHub } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

// Runs once a staged apply is made, so a test can act as another program between a batch's read and its write.
const hook: { afterCreate: (() => Promise<void>) | undefined } = { afterCreate: undefined };

vi.mock(import('../../src/staging/staged.js'), async (original) => {
  const staged = await original();
  return {
    ...staged,
    createStagedApply: async (...args: Parameters<typeof staged.createStagedApply>) => {
      const result = await staged.createStagedApply(...args);
      await hook.afterCreate?.();
      return result;
    },
  };
});

const { write } = await temporaryFolder();

const profileText = 'repository: { has_wiki: false, has_issues: false }\n';

async function freshFolderWithProfile(text = profileText): Promise<{ root: string; profile: string; folder: string }> {
  const profile = await write(path.join(randomUUID(), 'profile.yaml'), text);
  const root = path.dirname(profile);
  return { root, profile, folder: path.join(root, 'batch') };
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

function batchPlanParsedFromItsJson(document: unknown): ReturnType<typeof parseBatchPlan> {
  const data: unknown = JSON.parse(JSON.stringify(document));
  expect(isBatchPlan(data)).toBe(true);
  return parseBatchPlan(data);
}

function fleet(...names: string[]): { github: FakeFleet; fakes: FakeGitHub[] } {
  const fakes = names.map((name) => new FakeGitHub({}, name));
  return { github: new FakeFleet(fakes), fakes };
}

describe('starting a batch', () => {
  test('starts a staged apply for each repository from one profile, listed in a manifest', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    const batch = await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    expect(batch.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(batch).toEqual({
      folder,
      id: batch.id,
      profiles: [profile],
      members: [
        {
          repository: 'lunch/app',
          file: path.join(folder, 'lunch', 'app.yaml'),
          left_out: false,
          joined: false,
          profiles: null,
        },
        {
          repository: 'lunch/web',
          file: path.join(folder, 'lunch', 'web.yaml'),
          left_out: false,
          joined: false,
          profiles: null,
        },
      ],
    });
    // The manifest stores paths relative to the batch, so the folder can move as a whole.
    expect(parse(await readFile(path.join(folder, batchManifest), 'utf8'))).toEqual({
      id: batch.id,
      profiles: ['../profile.yaml'],
      members: [
        { repository: 'lunch/app', file: 'lunch/app.yaml' },
        { repository: 'lunch/web', file: 'lunch/web.yaml' },
      ],
    });
    expect(await readBatch(folder)).toEqual(batch);
    expect((await resolveStagedApply(path.join(folder, 'lunch', 'web.yaml'))).profiles).toEqual([profile]);
  });

  test('refuses a repository that already has a staged apply, and leaves nothing behind', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const existing = path.join(folder, 'lunch', 'web.yaml');
    await mkdir(path.dirname(existing), { recursive: true });
    await createStagedApply(existing, 'lunch/web', []);

    await expect(
      createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] }),
    ).rejects.toThrow(/lunch\/web already has a staged apply .*--join/u);
    expect(await exists(path.join(folder, 'lunch', 'app.yaml'))).toBe(false);
    expect(await exists(path.join(folder, batchManifest))).toBe(false);
    expect(await exists(existing)).toBe(true);
    // A folder the start made is removed again; the one with the staged apply in it stays.
    const fresh = path.join(root, 'fresh', 'batch');
    await expect(
      createBatch(fresh, { repositories: ['lunch/app'], profiles: [path.join(root, 'none.yaml')] }),
    ).rejects.toThrow();
    expect(await exists(path.join(root, 'fresh'))).toBe(false);
    // A folder that was there before the start stays, even when the start fails.
    const kept = path.join(root, 'kept');
    await mkdir(kept);
    await expect(
      createBatch(kept, { repositories: ['lunch/app', 'lunch/app'], profiles: [profile] }),
    ).rejects.toThrow();
    expect(await exists(kept)).toBe(true);
  });

  test('a start or an addition that fails removes every folder it made, and no other', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const invalid = await write(path.join(path.basename(root), 'invalid.yaml'), 'repository: { has_wiki: nope }\n');
    const stagedFolder = path.join(root, 'staged');
    const repositories = [
      { repository: 'lunch/app', profiles: [profile] },
      { repository: 'dinner/web', profiles: [invalid] },
    ];

    await expect(createBatch(folder, { repositories })).rejects.toThrow('invalid.yaml');
    await expect(createBatch(folder, { repositories, stagedFolder })).rejects.toThrow('invalid.yaml');
    expect((await readdir(root)).toSorted()).toEqual(['invalid.yaml', 'profile.yaml']);

    await createBatch(folder, { repositories: ['lunch/api'], profiles: [profile] });
    await mkdir(path.join(folder, 'dinner'));
    await expect(addToBatch(folder, { repositories, stagedFolder })).rejects.toThrow('invalid.yaml');
    await expect(addToBatch(folder, { repositories })).rejects.toThrow('invalid.yaml');
    expect((await readdir(root)).toSorted()).toEqual(['batch', 'invalid.yaml', 'profile.yaml']);
    expect((await readdir(folder)).toSorted()).toEqual([batchManifest, 'dinner', 'lunch']);
  });

  test('ending staged applies in a folder outside the batch removes the owner folders left empty there', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const stagedFolder = path.join(root, 'staged');
    const repositories = ['lunch/app', 'lunch/web', 'dinner/api'];
    await createBatch(folder, { repositories, profiles: [profile], stagedFolder });

    await discardBatchMember(folder, 'lunch/app');
    await discardBatchMember(folder, 'dinner/api');
    expect(await readdir(stagedFolder)).toEqual(['lunch']);

    await discardBatch(folder);
    expect(await readdir(stagedFolder)).toEqual([]);
  });

  test('keeps one staged apply for a repository however its name is written', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    const existing = path.join(folder, 'lunch', 'web.yaml');
    await mkdir(path.dirname(existing), { recursive: true });
    await createStagedApply(existing, 'lunch/web', []);
    await expect(createBatch(folder, { repositories: ['Lunch/Web'], profiles: [profile] })).rejects.toThrow(
      /already has a staged apply/u,
    );
    const batch = await createBatch(folder, { repositories: ['Lunch/App'], profiles: [profile] });
    expect(batch.members[0]).toMatchObject({ repository: 'Lunch/App', file: path.join(folder, 'lunch', 'app.yaml') });
  });

  test('joins a staged apply in progress as it is, which discarding the batch leaves', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const existing = path.join(root, 'staged', 'lunch', 'web.yaml');
    await mkdir(path.dirname(existing), { recursive: true });
    await createStagedApply(existing, 'lunch/web', []);

    const batch = await createBatch(folder, {
      repositories: ['lunch/app'],
      join: [existing],
      profiles: [profile],
      stagedFolder: path.join(root, 'staged'),
    });
    expect(batch.members).toEqual([
      { repository: 'lunch/web', file: existing, left_out: false, joined: true, profiles: null },
      {
        repository: 'lunch/app',
        file: path.join(root, 'staged', 'lunch', 'app.yaml'),
        left_out: false,
        joined: false,
        profiles: null,
      },
    ]);
    expect(parse(await readFile(path.join(folder, batchManifest), 'utf8'))).toMatchObject({
      members: [{ file: '../staged/lunch/web.yaml', joined: true }, { file: '../staged/lunch/app.yaml' }],
    });

    expect(await discardBatch(folder)).toEqual([]);
    expect(await exists(existing)).toBe(true);
    expect(await exists(path.join(root, 'staged', 'lunch', 'app.yaml'))).toBe(false);
    expect(await exists(folder)).toBe(false);
  });

  test('refuses a repository twice, a second batch in one folder, and a batch of none', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await expect(
      createBatch(folder, { repositories: ['lunch/app', 'Lunch/App'], profiles: [profile] }),
    ).rejects.toThrow(/already in the batch/u);
    await expect(createBatch(folder, { profiles: [profile] })).rejects.toThrow(/at least one repository/u);
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    await expect(createBatch(folder, { repositories: ['lunch/web'], profiles: [profile] })).rejects.toThrow(
      /already holds a batch/u,
    );
    await expect(addToBatch(folder, { repositories: ['lunch/app'] })).rejects.toThrow(/already in the batch/u);
  });

  test('starts a repository from profiles of its own, which its plan names as what the batch gives it', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const node = path.join(root, 'node.yaml');
    await writeFile(node, 'repository: { has_projects: false }\n');

    const batch = await createBatch(folder, {
      repositories: ['lunch/app', { repository: 'lunch/web', profiles: [profile, node] }],
      profiles: [profile],
    });

    expect(batch.members.map((member) => member.profiles)).toEqual([null, [profile, node]]);
    expect(parse(await readFile(path.join(folder, batchManifest), 'utf8'))).toMatchObject({
      profiles: ['../profile.yaml'],
      members: [
        { repository: 'lunch/app', file: 'lunch/app.yaml' },
        { repository: 'lunch/web', file: 'lunch/web.yaml', profiles: ['../profile.yaml', '../node.yaml'] },
      ],
    });
    expect(await readBatch(folder)).toEqual(batch);
    const web = await resolveStagedApply(path.join(folder, 'lunch', 'web.yaml'));
    expect(web.profiles).toEqual([profile, node]);
    expect(web.profile.repository).toEqual({ has_wiki: false, has_issues: false, has_projects: false });

    const planned = await planBatch(
      new FakeFleet([new FakeGitHub({}, 'lunch/app'), new FakeGitHub({}, 'lunch/web')]),
      folder,
    );
    expect(planned.plans.map((member) => member.batch_profiles)).toEqual([[profile], [profile, node]]);
  });

  test('reads a manifest that names one profile as a list of one', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    const started = await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    await writeFile(
      path.join(folder, batchManifest),
      `id: ${started.id}\nprofile: ../profile.yaml\nmembers:\n  - repository: lunch/app\n    file: lunch/app.yaml\n`,
    );

    expect(await readBatch(folder)).toEqual(started);
    const added = await addToBatch(folder, { repositories: ['lunch/web'] });
    expect(added.profiles).toEqual([profile]);
    expect(parse(await readFile(path.join(folder, batchManifest), 'utf8'))).toMatchObject({
      profiles: ['../profile.yaml'],
    });
  });

  test('reads a manifest whose profile is null as starting each repository as it is', async () => {
    const { folder } = await freshFolderWithProfile();
    const started = await createBatch(folder, { repositories: ['lunch/app'] });
    await writeFile(
      path.join(folder, batchManifest),
      `id: ${started.id}\nprofile: null\nmembers:\n  - repository: lunch/app\n    file: lunch/app.yaml\n`,
    );

    expect((await readBatch(folder)).profiles).toEqual([]);
  });

  test('refuses a manifest that names a file by a network path, and takes one on a drive', async () => {
    const { folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'] });
    const manifest = path.join(folder, batchManifest);
    const member = 'repository: lunch/app, file:';
    for (const text of [
      `profiles: [//files/team/app.yaml]\nmembers: []`,
      `profile: //files/team/app.yaml\nmembers: []`,
      `members: [{ ${member} //files/team/app.yaml }]`,
      `members: [{ ${member} app.yaml, profiles: [//files/team/app.yaml] }]`,
    ]) {
      await writeFile(manifest, `id: one\n${text}\n`);
      await expect(readBatch(folder)).rejects.toThrow('"//files/team/app.yaml" is not a path from this file\'s folder');
    }

    await writeFile(manifest, `id: one\nmembers: [{ ${member} "app\\n.yaml" }]\n`);
    await expect(readBatch(folder)).rejects.toThrow(String.raw`"app\n.yaml" holds a control or invisible character`);

    await writeFile(
      manifest,
      `id: one\nprofiles: ['D:\\team\\app.yaml']\nmembers: [{ ${member} 'D:/staged/app.yaml' }]\n`,
    );
    expect((await readBatch(folder)).members).toHaveLength(1);
  });

  test('refuses a manifest that names both profile and profiles', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    const started = await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    await writeFile(
      path.join(folder, batchManifest),
      `id: ${started.id}\nprofile: ../profile.yaml\nprofiles: [../profile.yaml]\nmembers:\n  - repository: lunch/app\n    file: lunch/app.yaml\n`,
    );

    await expect(readBatch(folder)).rejects.toThrow(/profiles or profile, not both/u);
  });

  test('refuses to start from profiles that do not apply together, and writes nothing', async () => {
    const { root, folder } = await freshFolderWithProfile();
    const personal = path.join(root, 'personal.yaml');
    const team = path.join(root, 'team.yaml');
    await writeFile(personal, 'owner_type: user\nrepository: { has_wiki: false }\n');
    await writeFile(team, 'owner_type: organization\nrepository: { has_issues: false }\n');
    const existing = path.join(root, 'existing.yaml');
    await createStagedApply(existing, 'lunch/app', []);

    await expect(createBatch(folder, { join: [existing], profiles: [personal, team] })).rejects.toThrow(
      /applied with it, is for/u,
    );
    expect(await exists(folder)).toBe(false);
  });

  test('adds members from the batch profile, and takes one out with its staged apply', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const added = await addToBatch(folder, { repositories: ['lunch/web'] });
    expect(added.members.map((member) => member.repository)).toEqual(['lunch/app', 'lunch/web']);
    const web = await batchMemberFile(folder, 'LUNCH/web');
    expect((await resolveStagedApply(web)).profiles).toEqual([profile]);

    const left = await discardBatchMember(folder, 'lunch/web');
    expect(left).toMatchObject({ file: web, kept: false });
    expect(left.batch?.members.map((member) => member.repository)).toEqual(['lunch/app']);
    expect(await exists(web)).toBe(false);
    expect(await discardBatchMember(folder, 'lunch/app')).toMatchObject({ kept: false, batch: null });
    expect(await exists(folder)).toBe(false);
  });

  test('takes a joined member out and keeps its staged apply', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const existing = path.join(root, 'web.yaml');
    await createStagedApply(existing, 'lunch/web', []);
    await createBatch(folder, { repositories: ['lunch/app'], join: [existing], profiles: [profile] });
    expect(await discardBatchMember(folder, 'lunch/web')).toMatchObject({ file: existing, kept: true });
    expect(await exists(existing)).toBe(true);
  });

  test.each([
    'not: [a staged apply',
    'apply_to: lunch/web\nrepository: { has_wiki: broken }\n',
    'repository: { has_wiki: false }\n',
    'apply_to: lunch/other\n',
  ])('ends a batch while keeping and reporting an unverified member file: %s', async (damaged) => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web', 'lunch/api'], profiles: [profile] });
    const app = await batchMemberFile(folder, 'lunch/app');
    const web = await batchMemberFile(folder, 'lunch/web');
    const api = await batchMemberFile(folder, 'lunch/api');
    await writeFile(web, damaged);
    await leaveOut(folder, ['lunch/web'], true);
    // Discard checks the staged file itself, without needing its profile to resolve.
    await rm(profile);

    expect(await discardBatch(folder)).toEqual([
      { repository: 'lunch/web', file: web, message: expect.stringContaining('leaves it as it is') as unknown },
    ]);
    expect(await readFile(web, 'utf8')).toBe(damaged);
    expect(await exists(app)).toBe(false);
    expect(await exists(api)).toBe(false);
    expect(await exists(path.join(folder, batchManifest))).toBe(false);

    // A kept file does not keep the batch alive or prevent a fresh batch of other repositories.
    await createBatch(folder, { repositories: ['lunch/app'] });
    expect((await readBatch(folder)).members.map((member) => member.repository)).toEqual(['lunch/app']);
    await expect(
      createBatch(path.join(folder, 'other'), { repositories: ['lunch/web'], stagedFolder: folder }),
    ).rejects.toThrow(/already has a staged apply/u);
    expect(await readFile(web, 'utf8')).toBe(damaged);
  });

  test('ends a batch whose manifest points at an unrelated file, without deleting that file', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'] });
    const manifest = path.join(folder, batchManifest);
    const text = await readFile(manifest, 'utf8');
    await writeFile(manifest, text.replace('lunch/app.yaml', '../profile.yaml'));

    expect(await discardBatch(folder)).toEqual([
      { repository: 'lunch/app', file: profile, message: expect.stringContaining('leaves it as it is') as unknown },
    ]);
    expect(await readFile(profile, 'utf8')).toBe(profileText);
    expect(await exists(manifest)).toBe(false);
  });

  test('ends a batch with a missing member file without reporting a file kept', async () => {
    const { folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'] });
    await rm(await batchMemberFile(folder, 'lunch/app'));

    expect(await discardBatch(folder)).toEqual([]);
    expect(await exists(path.join(folder, batchManifest))).toBe(false);
  });

  test.each([false, true])(
    'keeps a file also listed by another member that must keep it (joined: %s)',
    async (joined) => {
      const { folder } = await freshFolderWithProfile();
      const batch = await createBatch(folder, { repositories: ['lunch/app'] });
      const file = await batchMemberFile(folder, 'lunch/app');
      const original = await readFile(file, 'utf8');
      const manifest = path.join(folder, batchManifest);
      await writeFile(
        manifest,
        stringify({
          id: batch.id,
          members: [
            { repository: 'lunch/app', file: 'lunch/app.yaml' },
            { repository: 'lunch/web', file: 'lunch/app.yaml', joined },
          ],
        }),
      );

      expect(await discardBatch(folder)).toEqual(
        joined
          ? []
          : [{ repository: 'lunch/web', file, message: expect.stringContaining('leaves it as it is') as unknown }],
      );
      expect(await readFile(file, 'utf8')).toBe(original);
      expect(await exists(manifest)).toBe(false);
    },
  );

  test('taking a member out refuses a file that is not the staged apply the manifest says', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const app = await batchMemberFile(folder, 'lunch/app');
    const web = await batchMemberFile(folder, 'lunch/web');
    await writeFile(web, 'apply_to: lunch/other\n');

    await expect(discardBatchMember(folder, 'lunch/web')).rejects.toThrow(/leaves it as it is/u);
    expect(await exists(app)).toBe(true);
    expect(await exists(web)).toBe(true);
    expect((await readBatch(folder)).members).toHaveLength(2);
  });
});

describe('editing a batch', () => {
  test('excludes a value from every member whose profile sets it, and includes it again', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web', 'lunch/api'], profiles: [profile] });
    const api = await batchMemberFile(folder, 'lunch/api');
    // An edit of the value in one member keeps that member as it is.
    await editStagedApply(api, [{ path: ['repository', 'has_wiki'], value: true }]);

    const excluded = await editEverywhere(folder, 'repository.has_wiki', true);
    expect(excluded.changed).toEqual(['lunch/app', 'lunch/web']);
    expect(excluded.refused.map((item) => item.repository)).toEqual(['lunch/api']);
    expect(excluded.refused[0]?.message).toMatch(/both excluded and edited/u);
    expect((await resolveStagedApply(await batchMemberFile(folder, 'lunch/web'))).exclude).toEqual([
      'repository.has_wiki',
    ]);

    const included = await editEverywhere(folder, 'repository.has_wiki', false);
    expect(included).toMatchObject({ changed: ['lunch/app', 'lunch/web'], refused: [] });
    await expect(editEverywhere(folder, 'repository.has_projects', true)).rejects.toThrow(/sets what it names/u);
    await expect(editEverywhere(folder, 'nothing', true)).rejects.toThrow(
      /Cannot exclude nothing: it names no section/u,
    );
    await expect(editEverywhere(folder, 'nothing', false)).rejects.toThrow(
      /Cannot include nothing: it names no section/u,
    );
    await expect(editEverywhere(folder, 'repository.has_wiki', false)).rejects.toThrow(/No repository .* excludes/u);
  });

  test('copies one set of one-off edits into every member, replacing what each had and keeping its own exclusions', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const app = await batchMemberFile(folder, 'lunch/app');
    const web = await batchMemberFile(folder, 'lunch/web');
    await editStagedApply(app, [{ path: ['merge', 'allow_rebase_merge'], value: false }]);
    await editStagedApply(web, [{ exclude: 'repository.has_issues', excluded: true }]);
    const edits = path.join(root, 'edits.yaml');
    await createStagedApply(edits, 'lunch/app', []);
    await editStagedApply(edits, [
      { path: ['repository', 'has_wiki'], value: true },
      { list: 'labels', name: 'triage', entry: { name: 'triage', color: 'ededed' } },
    ]);

    expect(await copyEditsEverywhere(folder, edits)).toMatchObject({
      changed: ['lunch/app', 'lunch/web'],
      refused: [],
    });

    const copied = await resolveStagedApply(app);
    expect(copied.repository).toBe('lunch/app');
    expect(copied.profile.merge).toBeUndefined();
    expect(copied.profile.repository).toEqual({ has_wiki: true, has_issues: false });
    expect(copied.profile.labels).toEqual([{ name: 'triage', color: 'ededed' }]);
    const kept = await resolveStagedApply(web);
    expect(kept.exclude).toEqual(['repository.has_issues']);
    expect(kept.profile.repository).toEqual({ has_wiki: true });
  });

  test('a member that refuses the copied edits keeps its own and is named', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const web = await batchMemberFile(folder, 'lunch/web');
    await editStagedApply(web, [{ exclude: 'repository.has_wiki', excluded: true }]);
    const edits = path.join(root, 'edits.yaml');
    await createStagedApply(edits, 'lunch/app', []);
    await editStagedApply(edits, [{ path: ['repository', 'has_wiki'], value: true }]);

    const result = await copyEditsEverywhere(folder, edits);

    expect(result.changed).toEqual(['lunch/app']);
    expect(result.refused.map((item) => item.repository)).toEqual(['lunch/web']);
    expect(result.refused[0]?.message).toMatch(/both excluded and edited/u);
    expect((await resolveStagedApply(web)).profile.repository).toEqual({ has_issues: false });
  });

  test('says so when every member already excludes a value', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    await editEverywhere(folder, 'repository.has_wiki', true);
    await expect(editEverywhere(folder, 'repository.has_wiki', true)).rejects.toThrow(/already excludes/u);
  });

  test('says so when the only member whose profile sets a value already excludes it', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const other = await write(path.join(path.basename(root), 'other.yaml'), 'merge: { allow_rebase_merge: false }\n');
    await createBatch(folder, {
      repositories: ['lunch/app', { repository: 'lunch/web', profiles: [other] }],
      profiles: [profile],
    });
    expect((await editEverywhere(folder, 'repository.has_wiki', true)).changed).toEqual(['lunch/app']);

    await expect(editEverywhere(folder, 'repository.has_wiki', true)).rejects.toThrow(
      'Every repository in the batch that can exclude repository.has_wiki already excludes it',
    );
  });

  test('excludes an entry from every member that fully owns its section, so none deletes it', async () => {
    const { root, profile, folder } = await freshFolderWithProfile('labels: [{ name: bug, color: "111111" }]\n');
    const other = await write(path.join(path.basename(root), 'other.yaml'), 'labels: [{ name: docs }]\n');
    const label = (id: number, name: string) => ({ id, name, color: 'abcdef', description: null, default: false });
    const names = ['lunch/app', 'lunch/web', 'lunch/api'];
    const github = new FakeFleet(
      names.map((name) => new FakeGitHub({ labels: [label(1, 'bug'), label(2, 'legacy'), label(3, 'docs')] }, name)),
    );
    await createBatch(folder, {
      repositories: ['lunch/app', ...names.slice(1).map((repository) => ({ repository, profiles: [other] }))],
      profiles: [profile],
    });
    for (const owner of ['lunch/app', 'lunch/web']) {
      await editStagedApply(await batchMemberFile(folder, owner), [{ authoritative: ['labels'] }]);
    }
    const planned = async (): Promise<string[][]> =>
      (await planBatch(github, folder)).plans.map((plan) =>
        plan.changes.map((change) => `${change.action} ${change.target}`),
      );
    expect(await planned()).toEqual([
      ['delete legacy', 'delete docs', 'update bug'],
      ['delete bug', 'delete legacy'],
      [],
    ]);

    expect(await editEverywhere(folder, 'labels/legacy', true)).toMatchObject({
      changed: ['lunch/app', 'lunch/web'],
      refused: [],
    });
    expect(await editEverywhere(folder, 'labels/BUG', true)).toMatchObject({
      changed: ['lunch/app', 'lunch/web'],
      refused: [],
    });
    expect(await planned()).toEqual([['delete docs'], [], []]);

    expect((await editEverywhere(folder, 'labels/bug', false)).changed).toEqual(['lunch/app', 'lunch/web']);
    expect(await planned()).toEqual([['delete docs', 'update bug'], ['delete bug'], []]);
  });

  test('excludes a renamed label everywhere by its old name', async () => {
    const { profile, folder } = await freshFolderWithProfile(
      'labels: [{ name: defect, color: "111111", renamed_from: [bug] }]\n',
    );
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });

    expect((await editEverywhere(folder, 'labels/Bug', true)).changed).toEqual(['lunch/app', 'lunch/web']);
    expect((await resolveStagedApply(await batchMemberFile(folder, 'lunch/app'))).profile.labels).toEqual([]);
    await expect(editEverywhere(folder, 'labels/bug', true)).rejects.toThrow(/already excludes/u);
  });

  test('leaves members out and puts them back, and plans only those in', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    expect((await leaveOut(folder, ['lunch/web'], true)).members[1]).toMatchObject({ left_out: true });
    await expect(leaveOut(folder, ['lunch/none'], true)).rejects.toThrow(/not in the batch/u);

    const { github } = fleet('lunch/app', 'lunch/web');
    const planned = await planBatch(github, folder);
    expect(planned.plans.map((member) => member.repository)).toEqual(['lunch/app']);
    expect(planned.left_out).toEqual([{ repository: 'lunch/web', file: path.join(folder, 'lunch', 'web.yaml') }]);

    await leaveOut(folder, ['lunch/web'], false);
    expect((await planBatch(github, folder)).plans).toHaveLength(2);
  });
});

describe('planning a batch', () => {
  test('given an earlier plan, reads GitHub only for members whose profiles or staged apply changed since', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const other = path.join(root, 'other.yaml');
    await writeFile(other, 'labels: [{ name: bug }]\n');
    const { members } = await createBatch(folder, {
      repositories: ['lunch/app', { repository: 'lunch/web', profiles: [other] }],
      profiles: [profile],
    });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const readSinceAsked = (): string[] =>
      fakes
        .filter((fake) => fake.calls.splice(0).some((call) => call.path.startsWith('/repos/')))
        .map((fake) => fake.fullName);
    const first = await planBatch(github, folder);
    expect(readSinceAsked()).toEqual(['lunch/app', 'lunch/web']);

    expect(await planBatch(github, folder, first)).toEqual(first);
    expect(readSinceAsked()).toEqual([]);

    // A draft writes nothing, but the plan names it.
    await writeFile(other, 'labels: [{ name: bug }]\ndrafts: { repository: { has_wiki: true } }\n');
    const second = await planBatch(github, folder, first);
    expect(readSinceAsked()).toEqual(['lunch/web']);
    expect(second.plans[1]?.skipped).toHaveLength(1);

    await editStagedApply(members[0]?.file ?? '', [{ exclude: 'repository.has_wiki', excluded: true }]);
    expect((await planBatch(github, folder, second)).plans[0]?.staged.exclude).toEqual(['repository.has_wiki']);
    expect(readSinceAsked()).toEqual(['lunch/app']);

    await planBatch(github, folder);
    expect(readSinceAsked()).toEqual(['lunch/app', 'lunch/web']);
  });

  test('given an earlier plan, plans again once access or what other files say changes it', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const other = path.join(root, 'other.yaml');
    const { members } = await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const file = members[0]?.file ?? '';
    const { github, fakes } = fleet('lunch/app');
    const [app] = fakes;
    if (app === undefined) {
      throw new Error('No fake for lunch/app');
    }
    app.state.labels = ['old', 'older'].map((name, id) => ({
      id,
      name,
      color: '000000',
      description: null,
      default: false,
    }));

    const admin = app.state.viewer;
    app.state.viewer = { ...admin, admin: false };
    const locked = await planBatch(github, folder);
    expect(locked.plans[0]?.locks).toHaveLength(1);
    app.state.viewer = admin;
    const unlocked = await planBatch(github, folder, locked);
    expect(unlocked.plans[0]?.locks).toEqual([]);

    await writeFile(profile, 'labels: [{ name: bug }]\n');
    app.fail(/labels/u, responseError(403, { message: 'Resource not accessible by integration' }), 1);
    const refused = await planBatch(github, folder, unlocked);
    expect(refused.plans[0]?.warnings).toMatchObject([{ section: 'labels', cause: 'refused' }]);
    expect((await planBatch(github, folder, refused)).plans[0]?.changes).toHaveLength(1);

    await writeFile(profile, 'labels: [{ name: new, renamed_from: [old] }]\n');
    await editStagedApply(file, [{ authoritative: ['labels'] }, { exclude: 'labels/new', excluded: true }]);
    const renamedFromOld = await planBatch(github, folder);
    await writeFile(profile, 'labels: [{ name: new, renamed_from: [older] }]\n');
    expect(await planBatch(github, folder, renamedFromOld)).toEqual(await planBatch(github, folder));
    expect(await planBatch(github, folder)).not.toEqual(renamedFromOld);

    await writeFile(other, 'labels: [{ name: old }, { name: older }]\n');
    await writeFile(profile, 'labels: [{ name: bug }]\n');
    await editStagedApply(file, [{ exclude: 'labels/new', excluded: false }, { assignedProfiles: [profile, other] }]);
    const suppliedBoth = await planBatch(github, folder);
    await writeFile(other, 'labels: [{ name: older }]\n');
    expect(await planBatch(github, folder, suppliedBoth)).toEqual(await planBatch(github, folder));
    expect(await planBatch(github, folder)).not.toEqual(suppliedBoth);
  });

  test('given an earlier plan, plans again once a profile sets another value that a later one overrides', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    const later = path.join(root, 'later.yaml');
    await writeFile(later, 'labels: [{ name: bug, color: ff0000 }]\n');
    await writeFile(profile, 'labels: [{ name: bug, color: 00ff00 }]\n');
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile, later] });
    const { github } = fleet('lunch/app');
    const earlier = await planBatch(github, folder);

    await writeFile(profile, 'labels: [{ name: bug, color: 0000ff }]\n');

    expect((await planBatch(github, folder, earlier)).plans[0]?.overridden).toMatchObject([
      { key: 'labels/bug', value: { color: '0000ff' } },
    ]);
  });

  test('plans each member with its access and locks, and reports one it cannot plan on its own', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/gone', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const web = fakes[1];
    if (web === undefined) {
      throw new Error('No fake for lunch/web');
    }
    web.state.viewer = { admin: false, maintain: false, push: true, triage: true, pull: true };

    const planned = await planBatch(github, folder);
    expect(planned).toMatchObject({
      batch: folder,
      id: (await readBatch(folder)).id,
      profiles: [profile],
      left_out: [],
    });
    expect(planned.plans.map((member) => member.repository)).toEqual(['lunch/app', 'lunch/web']);
    expect(planned.plans[0]).toMatchObject({
      file: path.join(folder, 'lunch', 'app.yaml'),
      locks: [],
      staged: { repository: 'lunch/app', profiles: [profile], exclude: [] },
      batch_profiles: [profile],
      exclusions: [
        { change: 0, field: 'has_issues', key: 'repository.has_issues', edited: false },
        { change: 0, field: 'has_wiki', key: 'repository.has_wiki', edited: false },
      ],
    });
    expect(planned.plans[0]?.changes).toHaveLength(1);
    expect(planned.plans[1]?.locks).toHaveLength(1);
    expect(planned.failures).toMatchObject([
      {
        repository: 'lunch/gone',
        file: path.join(folder, 'lunch', 'gone.yaml'),
        error: { kind: 'error', status: 404 },
      },
    ]);
    expect(planned.failures[0]?.error.message).toContain('Not Found');
    // Planning only reads.
    expect(fakes.flatMap((fake) => fake.writes)).toEqual([]);
  });

  test('reports a member whose owner is the other kind as an owner mismatch', async () => {
    const { profile, folder } = await freshFolderWithProfile(`owner_type: organization\n${profileText}`);
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const web = fakes[1];
    if (web === undefined) {
      throw new Error('No fake for lunch/web');
    }
    web.state.ownerType = 'User';

    const planned = await planBatch(github, folder);

    expect(planned.plans.map((member) => member.repository)).toEqual(['lunch/app']);
    expect(planned.failures).toMatchObject([
      { repository: 'lunch/web', error: { kind: 'owner_mismatch', status: null } },
    ]);
  });

  test('reports a staged apply that no longer resolves as a failure of its member', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    await writeFile(await batchMemberFile(folder, 'lunch/web'), 'apply_to: lunch/other\n');
    const { github } = fleet('lunch/app', 'lunch/web');
    const planned = await planBatch(github, folder);
    expect(planned.plans.map((member) => member.repository)).toEqual(['lunch/app']);
    expect(planned.failures[0]).toMatchObject({ repository: 'lunch/web', error: { kind: 'error', status: null } });
    expect(planned.failures[0]?.error.message).toMatch(/applies to lunch\/other, not lunch\/web/u);
  });
});

test('plans at most four members at once', async () => {
  const { profile, folder } = await freshFolderWithProfile();
  const names = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `lunch/${name}`);
  await createBatch(folder, { repositories: names, profiles: [profile] });
  const { github } = fleet(...names);
  const reading = new Set<string>();
  const fourWereReading = Promise.withResolvers<undefined>();
  let most = 0;
  // Holds every request until four members have one open, and a moment longer so that a fifth could join them.
  const held: GitHub = {
    async request(method, requestPath, body) {
      const repository = /^\/repos\/([^/]+\/[^/?]+)/u.exec(requestPath)?.[1] ?? '';
      reading.add(repository);
      most = Math.max(most, reading.size);
      if (reading.size === 4) {
        setTimeout(() => {
          fourWereReading.resolve(undefined);
        }, 20);
      }
      await fourWereReading.promise;
      reading.delete(repository);
      return github.request(method, requestPath, body);
    },
  };
  const planned = await planBatch(held, folder);
  expect(planned.plans.map((member) => member.repository)).toEqual(names);
  expect(most).toBe(4);
});

describe('applying a batch', () => {
  test('applies each member in order, ends its staged apply, and ends the batch with the last', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    const seen: string[] = [];

    const results = await applyBatch(github, reviewed, { onResult: (result) => seen.push(result.repository) });
    expect(results).toMatchObject([
      { repository: 'lunch/app', status: 'applied', ended: true },
      { repository: 'lunch/web', status: 'applied', ended: true },
    ]);
    expect(seen).toEqual(['lunch/app', 'lunch/web']);
    expect(fakes.map((fake) => fake.writes)).toEqual([
      [{ method: 'PATCH', path: '/repos/lunch/app', body: { has_wiki: false, has_issues: false } }],
      [{ method: 'PATCH', path: '/repos/lunch/web', body: { has_wiki: false, has_issues: false } }],
    ]);
    expect(await exists(folder)).toBe(false);
    expect(await readFile(profile, 'utf8')).toBe(profileText);
  });

  test('goes on past a member that fails, and keeps the members that did not finish', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web', 'lunch/api'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web', 'lunch/api');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    const [app, web] = fakes;
    if (app === undefined || web === undefined) {
      throw new Error('No fakes');
    }
    // lunch/app changes after the review; lunch/web refuses the write.
    app.state.repository['has_wiki'] = true;
    app.state.repository['has_issues'] = false;
    web.fail('PATCH /repos/lunch/web', answered(403, 'Resource not accessible by integration'));

    const results = await applyBatch(github, reviewed);
    expect(results).toMatchObject([
      { repository: 'lunch/app', status: 'stale', ended: false },
      {
        repository: 'lunch/web',
        status: 'apply_failed',
        applied: [],
        reason: 'Needs Administration write',
        ended: false,
      },
      { repository: 'lunch/api', status: 'applied', ended: true },
    ]);
    expect(app.writes).toEqual([]);
    expect((await readBatch(folder)).members.map((member) => member.repository)).toEqual(['lunch/app', 'lunch/web']);
    expect(await exists(path.join(folder, 'lunch', 'api.yaml'))).toBe(false);
  });

  test("writes nothing for a member whose file is not its repository's staged apply, and keeps the file", async () => {
    const { root, folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const planned = await planBatch(github, folder);
    const notes = path.join(root, 'notes.yaml');
    await writeFile(notes, 'notes: kept\n');
    const manifest = path.join(folder, batchManifest);
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('lunch/app.yaml', '../notes.yaml'));
    const digest = await hexDigest('SHA-256', await readFile(notes));
    const reviewed = batchPlanParsedFromItsJson({
      ...planned,
      plans: planned.plans.map((member) =>
        member.repository === 'lunch/app' ? { ...member, file: notes, digest } : member,
      ),
    });

    expect(await applyBatch(github, reviewed)).toMatchObject([
      {
        repository: 'lunch/app',
        status: 'failed',
        error: { message: expect.stringContaining('is not a staged apply') as unknown },
      },
      { repository: 'lunch/web', status: 'applied', ended: true },
    ]);
    expect(fakes[0]?.writes).toEqual([]);
    expect(await readFile(notes, 'utf8')).toBe('notes: kept\n');
  });

  test('writes nothing for a member planned from another file than its own', async () => {
    const { root, folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const other = path.join(root, 'other.yaml');
    await createStagedApply(other, 'lunch/app', [profile]);
    const { github, fakes } = fleet('lunch/app');
    const planned = await planBatch(github, folder);

    for (const source of [{ staged: other }, { profile }, undefined]) {
      const plans = planned.plans.map((member) => ({ ...member, source }));
      expect(await applyBatch(github, batchPlanParsedFromItsJson({ ...planned, plans }))).toMatchObject([
        { status: 'failed', ended: false, error: { message: expect.stringContaining('was not made from') as unknown } },
      ]);
    }
    expect(fakes[0]?.writes).toEqual([]);
    expect((await readBatch(folder)).members).toHaveLength(1);
  });

  test('stops after a failure when asked, and applies only the members named', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web', 'lunch/api'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web', 'lunch/api');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    fakes[0]?.fail('PATCH /repos/lunch/app', new GitHubError(500, 'Server error'));

    const stopped = await applyBatch(github, reviewed, { stopOnFailure: true });
    expect(stopped.map((result) => result.status)).toEqual(['apply_failed', 'stopped', 'stopped']);
    // Only the write that failed was tried.
    expect(fakes.map((fake) => fake.writes.length)).toEqual([1, 0, 0]);

    const one = await applyBatch(github, reviewed, { only: ['LUNCH/web'] });
    expect(one).toMatchObject([{ repository: 'lunch/web', status: 'applied', ended: true }]);
    await expect(applyBatch(github, reviewed, { only: ['lunch/none'] })).rejects.toThrow(/no plan for lunch\/none/u);
  });

  test('skips a locked member, one left out since the review, and ends one already in line', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web', 'lunch/api'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web', 'lunch/api');
    const [app, web, api] = fakes;
    if (app === undefined || web === undefined || api === undefined) {
      throw new Error('No fakes');
    }
    app.state.viewer = { admin: false, maintain: false, push: true, triage: true, pull: true };
    api.state.repository['has_wiki'] = false;
    api.state.repository['has_issues'] = false;
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    await leaveOut(folder, ['lunch/web'], true);

    const results = await applyBatch(github, reviewed);
    expect(results).toMatchObject([
      { repository: 'lunch/app', status: 'locked', ended: false },
      { repository: 'lunch/web', status: 'left_out', ended: false },
      { repository: 'lunch/api', status: 'in_line', ended: true },
    ]);
    expect(fakes.flatMap((fake) => fake.writes)).toEqual([]);
    expect((await readBatch(folder)).members.map((member) => member.repository)).toEqual(['lunch/app', 'lunch/web']);
  });

  test('applies no plan reviewed before an edit to its staged apply, and keeps the edit', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    const file = await batchMemberFile(folder, 'lunch/app');
    await editStagedApply(file, [{ exclude: 'repository.has_wiki', excluded: true }]);

    const results = await applyBatch(github, reviewed);
    expect(results).toMatchObject([{ repository: 'lunch/app', status: 'changed', ended: false }]);
    expect(fakes[0]?.writes).toEqual([]);
    expect(await exists(file)).toBe(true);
    expect((await readBatch(folder)).members).toHaveLength(1);
  });

  test('plans again a member reviewed as in line, and keeps it when the repository changed since', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app');
    const [app] = fakes;
    if (app === undefined) {
      throw new Error('No fake');
    }
    app.state.repository['has_wiki'] = false;
    app.state.repository['has_issues'] = false;
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    expect(reviewed.plans[0]?.plan.changes).toEqual([]);
    app.state.repository['has_wiki'] = true;

    expect(await applyBatch(github, reviewed)).toMatchObject([{ status: 'stale', ended: false }]);
    expect(app.writes).toEqual([]);
    expect(await exists(await batchMemberFile(folder, 'lunch/app'))).toBe(true);
  });

  test('applies nothing once the batch ended, or a member left it, or the folder holds a new batch', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    await discardBatchMember(folder, 'lunch/web');
    expect(await applyBatch(github, reviewed, { only: ['lunch/web'] })).toMatchObject([{ status: 'left_out' }]);

    await discardBatch(folder);
    expect(await applyBatch(github, reviewed)).toMatchObject([{ status: 'left_out' }, { status: 'left_out' }]);
    // A batch started again in the folder, from the same profile, is still another batch.
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    expect(await applyBatch(github, reviewed)).toMatchObject([{ status: 'left_out' }, { status: 'left_out' }]);
    expect(fakes.flatMap((fake) => fake.writes)).toEqual([]);
    expect((await readBatch(folder)).members).toHaveLength(2);
  });

  test('fails one member, and keeps the results so far, when the manifest breaks partway', async () => {
    const { folder, profile } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] });
    const { github, fakes } = fleet('lunch/app', 'lunch/web');
    const reviewed = batchPlanParsedFromItsJson(await planBatch(github, folder));
    const manifest = path.join(folder, batchManifest);

    // Written at once, so the next member reads the broken manifest.
    const results = await applyBatch(github, reviewed, { onResult: () => writeFileSync(manifest, 'id: [\n') });
    expect(results).toMatchObject([
      { repository: 'lunch/app', status: 'applied', ended: true },
      { repository: 'lunch/web', status: 'failed', error: { kind: 'error' } },
    ]);
    expect(fakes[1]?.writes).toEqual([]);
  });
});

describe('a batch changed by another program', () => {
  afterEach(() => {
    hook.afterCreate = undefined;
  });

  test('a start whose manifest cannot be written removes the staged applies it made', async () => {
    const { profile, folder } = await freshFolderWithProfile();
    const manifest = path.join(folder, batchManifest);
    hook.afterCreate = async () => {
      await writeFile(manifest, 'made elsewhere\n', { flag: 'w' });
    };

    await expect(
      createBatch(folder, { repositories: ['lunch/app', 'lunch/web'], profiles: [profile] }),
    ).rejects.toThrow(`Cannot start a batch in ${folder}`);
    expect(await exists(path.join(folder, 'lunch', 'app.yaml'))).toBe(false);
    expect(await exists(path.join(folder, 'lunch', 'web.yaml'))).toBe(false);
    // The other program's manifest stays.
    expect(await readFile(manifest, 'utf8')).toBe('made elsewhere\n');
  });

  test('an addition that another program made first removes the staged apply it made', async () => {
    const { root, profile, folder } = await freshFolderWithProfile();
    await createBatch(folder, { repositories: ['lunch/app'], profiles: [profile] });
    const elsewhere = path.join(root, 'web.yaml');
    await createStagedApply(elsewhere, 'lunch/web', [profile]);
    hook.afterCreate = async () => {
      hook.afterCreate = undefined;
      await addToBatch(folder, { join: [elsewhere] });
    };

    await expect(addToBatch(folder, { repositories: ['lunch/web'] })).rejects.toThrow(
      'lunch/web is already in the batch',
    );
    expect(await exists(path.join(folder, 'lunch', 'web.yaml'))).toBe(false);
    expect((await readBatch(folder)).members).toMatchObject([
      { repository: 'lunch/app', joined: false },
      { repository: 'lunch/web', file: elsewhere, joined: true },
    ]);
    expect(await exists(elsewhere)).toBe(true);
  });
});
