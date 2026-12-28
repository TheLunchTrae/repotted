import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { GitHubError, responseError } from '../../src/github/client.js';
import { listProfiles } from '../../src/profiles/profile.js';
import {
  commitProfileChanges,
  type CompanionFile,
  keepOnNextSync,
  profilesChangedSinceSync,
  syncFolder,
  syncStateFile,
} from '../../src/profiles/sync.js';
import { FakeGitRepository } from '../support/fake-git.js';

const folders: string[] = [];

async function folder(): Promise<string> {
  const made = await mkdtemp(path.join(tmpdir(), 'repotted-sync-'));
  folders.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(folders.splice(0).map((made) => rm(made, { recursive: true, force: true })));
});

async function text(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

async function profileTextsByPath(directory: string): Promise<Record<string, string>> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files: Record<string, string> = {};
  for (const entry of entries.filter((item) => item.isFile() && !item.name.startsWith('.'))) {
    const file = path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    files[file] = (await text(path.join(directory, file))) ?? '';
  }
  return files;
}

const base = 'repository:\n  has_wiki: false\n';
const app = 'merge:\n  allow_squash_merge: true\n';
const overOneMegabyte = `${base}#${'x'.repeat(1024 * 1024)}\n`;

/** As a sync from before files had a largest size left it. */
async function holdOnBothSides(github: FakeGitRepository, local: string, file: string, content: string): Promise<void> {
  github.write({ [file]: content });
  await writeFile(path.join(local, file), content);
}

describe('syncFolder', () => {
  test('pulls only the profiles, from the folder it names, into a folder that lists them', async () => {
    const github = new FakeGitRepository();
    github.write({
      'profiles/base.yaml': base,
      'profiles/app.yml': app,
      'profiles/team/web.yaml': 'labels: [{ name: bug }]\n',
      'profiles/README.md': '# Profiles\n',
      'profiles/.hidden.yaml': base,
      'other.yaml': base,
      '.github/workflows/plan.yml': 'on: push\n',
    });
    github.write({ 'profiles/link.yaml': 'base.yaml' }, { mode: '120000' });
    const local = await folder();

    const result = await syncFolder(github, local, { repository: 'lunch/config', path: '/profiles/' });

    expect(result).toMatchObject({
      repository: 'lunch/config',
      path: 'profiles',
      branch: 'main',
      pushed: [],
      conflicts: [],
    });
    expect(await profileTextsByPath(local)).toEqual({
      'base.yaml': base,
      'app.yml': app,
      'team/web.yaml': 'labels: [{ name: bug }]\n',
    });
    expect((await listProfiles(local)).map((listing) => [listing.folder, listing.name, listing.problem])).toEqual([
      ['', 'app', null],
      ['', 'base', null],
      ['team', 'web', null],
    ]);
    // Later syncs need no repository: the folder remembers it.
    expect(await syncFolder(github, local)).toMatchObject({ pulled: [], pushed: [] });
  });

  test('commits every local change in one commit and pulls what changed on GitHub', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app, 'old.yaml': base, 'gone.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });

    await writeFile(path.join(local, 'base.yaml'), 'repository:\n  has_wiki: true\n');
    await writeFile(path.join(local, 'new.yaml'), app);
    await rm(path.join(local, 'old.yaml'));
    github.write({ 'app.yaml': `${app}# edited on GitHub\n`, 'gone.yaml': null, 'added.yaml': base });
    const before = github.log().length;

    const result = await syncFolder(github, local);

    expect(result.pulled).toEqual(['added.yaml', 'app.yaml', 'gone.yaml']);
    expect(result.pushed).toEqual(['base.yaml', 'new.yaml', 'old.yaml']);
    expect(github.log().length).toBe(before + 1);
    expect(github.log()[0]).toBe('Update profile: base; create profile: new; delete profile: old');
    const expected = {
      'base.yaml': 'repository:\n  has_wiki: true\n',
      'app.yaml': `${app}# edited on GitHub\n`,
      'new.yaml': app,
      'added.yaml': base,
    };
    expect(github.files()).toEqual(expected);
    expect(await profileTextsByPath(local)).toEqual(expected);
    expect(result.commit).toBe(github.refs.get('main') ?? null);
  });

  test("keeps a file whose secrets aren't only names from GitHub, says why without it, and sends the others", async () => {
    const pasted = 'made-up-value-0123';
    const held = {
      'absent.yaml': `environments: [{ name: qa, absent: true, secrets: [{ name: KEY, value: ${pasted} }] }]\n`,
      'base.yaml': `secrets: [{ name: KEY, value: ${pasted} }]\n`,
      'drafts.yaml': `drafts: { secrets: [{ name: KEY, value: ${pasted} }] }\n`,
      'environment.yaml': `environments: [{ draft: later, secrets: [{ name: KEY, valeu: ${pasted} }] }]\n`,
      'map.yaml': `environments: { qa: { secrets: { KEY: ${pasted} } } }\n`,
    };
    const sent = {
      'app.yaml': app,
      'names.yaml': 'secrets: [{ name: KEY }]\nenvironments: [{ name: qa, draft: true, secrets: [{ name: KEY }] }]\n',
      'unfinished.yaml': 'environments: wrong\ndrafts: { made_up: 1 }\nsecrets: [{ name: KEY, draft: true }]\n',
      'broken.yaml': 'repository: [\n',
    };
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    for (const [file, content] of Object.entries({ ...held, ...sent })) {
      await writeFile(path.join(local, file), content);
    }

    const result = await syncFolder(github, local);

    expect(result.pushed).toEqual(Object.keys(sent).sort());
    expect(result.refused.map(({ file }) => file)).toEqual(Object.keys(held));
    for (const { file, reason } of result.refused) {
      expect(reason).toContain(`${file} wasn't sent to GitHub because of its secrets: `);
      expect(reason).not.toContain(pasted);
    }
    expect(github.files()).toEqual({ 'base.yaml': base, ...sent });
    expect(await profileTextsByPath(local)).toEqual({ ...held, ...sent });
    expect((await profilesChangedSinceSync(local)).map(({ file }) => file)).toEqual(Object.keys(held));

    await writeFile(path.join(local, 'base.yaml'), 'secrets: [{ name: KEY }]\n');
    expect(await syncFolder(github, local)).toMatchObject({ pushed: ['base.yaml'] });
  });

  test('keeps a refused file that something here needs when GitHub deletes it, sync after sync', async () => {
    const value = 'secrets: [{ name: KEY, value: made-up }]\n';
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': value });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await keepOnNextSync(local, ['base.yaml']);
    github.write({ 'base.yaml': null, 'app.yaml': app });

    for (const _ of [1, 2]) {
      expect(await syncFolder(github, local)).toMatchObject({ refused: [{ file: 'base.yaml' }] });
      expect(await text(path.join(local, 'base.yaml'))).toBe(value);
    }
  });

  test('leaves a file over 1 MB on GitHub alone on both sides, says why, and syncs the others', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    github.write({ 'base.yaml': overOneMegabyte, 'new.yaml': overOneMegabyte, 'app.yaml': `${app}# edited\n` });
    const onGitHub = github.files();

    for (const pulled of [['app.yaml'], []]) {
      expect(await syncFolder(github, local)).toMatchObject({
        pulled,
        pushed: [],
        conflicts: [],
        refused: ['base.yaml', 'new.yaml'].map((file) => ({
          file,
          reason: `${file} wasn't brought from GitHub because it is larger than 1 MB, the most a profile file can hold`,
        })),
      });
      expect(await profileTextsByPath(local)).toEqual({ 'base.yaml': base, 'app.yaml': `${app}# edited\n` });
      expect(github.files()).toEqual(onGitHub);
    }

    github.write({ 'base.yaml': `${base}# short again\n`, 'new.yaml': null });
    expect(await syncFolder(github, local)).toMatchObject({ pulled: ['base.yaml'], refused: [] });
  });

  test('a change here to a file that grew over 1 MB on GitHub is a conflict, joined with nothing', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    github.write({ 'base.yaml': overOneMegabyte });
    await writeFile(path.join(local, 'base.yaml'), `${base}${app}`);

    expect(await syncFolder(github, local, { joinsChanges: true })).toMatchObject({ conflicts: ['base.yaml'] });
    expect(await syncFolder(github, local, { prefer: 'remote' })).toMatchObject({
      pulled: [],
      refused: [{ file: 'base.yaml' }],
    });
    expect(await text(path.join(local, 'base.yaml'))).toBe(`${base}${app}`);
    expect(github.files()).toEqual({ 'base.yaml': overOneMegabyte });
  });

  test('keeps a file over 1 MB from GitHub and leaves the version there', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'base.yaml'), overOneMegabyte);
    await writeFile(path.join(local, 'app.yaml'), app);

    expect(await syncFolder(github, local)).toMatchObject({
      pushed: ['app.yaml'],
      refused: [
        {
          file: 'base.yaml',
          reason: "base.yaml wasn't sent to GitHub because it is larger than 1 MB, the most a profile file can hold",
        },
      ],
    });
    expect(github.files()).toEqual({ 'base.yaml': base, 'app.yaml': app });
    expect(await text(path.join(local, 'base.yaml'))).toBe(overOneMegabyte);
    await expect(
      commitProfileChanges(github, local, { files: new Map([['new.yaml', overOneMegabyte]]) }),
    ).rejects.toThrow('the most a profile file can hold. Nothing was committed.');
  });

  test('a file over 1 MB that both sides hold already stays there when it is renamed', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'large.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await holdOnBothSides(github, local, 'large.yaml', overOneMegabyte);

    expect(await syncFolder(github, local)).toMatchObject({ pulled: [], pushed: [], refused: [] });
    await rename(path.join(local, 'large.yaml'), path.join(local, 'renamed.yaml'));
    expect(await syncFolder(github, local)).toMatchObject({ pushed: ['large.yaml', 'renamed.yaml'], refused: [] });
    expect(github.files()).toEqual({ 'base.yaml': base, 'renamed.yaml': overOneMegabyte });

    github.write({ 'renamed.yaml': null, 'again.yaml': overOneMegabyte });
    expect(await syncFolder(github, local)).toMatchObject({ pulled: ['again.yaml', 'renamed.yaml'], refused: [] });
    expect(await text(path.join(local, 'again.yaml'))).toBe(overOneMegabyte);
  });

  test('leaves a file changed on both sides alone until a side is preferred', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'base.yaml'), '# mine\n');
    await writeFile(path.join(local, 'app.yaml'), '# also mine\n');
    github.write({ 'base.yaml': '# theirs\n' });

    const first = await syncFolder(github, local);
    const second = await syncFolder(github, local);

    // app.yaml changed only here, so it still goes up.
    expect(first).toMatchObject({ conflicts: ['base.yaml'], pushed: ['app.yaml'] });
    expect(second).toMatchObject({ conflicts: ['base.yaml'], pushed: [], pulled: [] });
    expect(await text(path.join(local, 'base.yaml'))).toBe('# mine\n');
    expect(github.files()['base.yaml']).toBe('# theirs\n');

    const kept = await syncFolder(github, local, { prefer: 'local' });
    expect(kept).toMatchObject({ conflicts: [], pushed: ['base.yaml'] });
    expect(github.files()['base.yaml']).toBe('# mine\n');

    await writeFile(path.join(local, 'base.yaml'), '# mine again\n');
    github.write({ 'base.yaml': '# theirs again\n' });
    const taken = await syncFolder(github, local, { prefer: 'remote' });
    expect(taken).toMatchObject({ conflicts: [], pulled: ['base.yaml'] });
    expect(await text(path.join(local, 'base.yaml'))).toBe('# theirs again\n');
  });

  test('a first sync into a folder that has profiles treats a file on both sides as a conflict', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'remote.yaml': app });
    const local = await folder();
    await writeFile(path.join(local, 'base.yaml'), '# local\n');
    await writeFile(path.join(local, 'local.yaml'), app);

    const result = await syncFolder(github, local, { repository: 'lunch/config' });

    expect(result).toMatchObject({ conflicts: ['base.yaml'], pulled: ['remote.yaml'], pushed: ['local.yaml'] });
    expect(await text(path.join(local, 'base.yaml'))).toBe('# local\n');
  });

  test('builds on a commit that lands first instead of losing it', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'base.yaml'), '# mine\n');
    github.beforeRefUpdate = () => github.write({ 'app.yaml': '# landed first\n' });

    const result = await syncFolder(github, local);

    expect(result).toMatchObject({ pushed: ['base.yaml'], pulled: ['app.yaml'], conflicts: [] });
    expect(github.files()).toEqual({ 'base.yaml': '# mine\n', 'app.yaml': '# landed first\n' });
    expect(await profileTextsByPath(local)).toEqual(github.files());
  });

  test('commits a profile moved to another name or folder as a rename or a move', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });

    await rename(path.join(local, 'app.yaml'), path.join(local, 'web.yaml'));
    await mkdir(path.join(local, 'shared'));
    await rename(path.join(local, 'base.yaml'), path.join(local, 'shared', 'base.yaml'));
    await syncFolder(github, local);

    expect(github.log()[0]).toBe('Rename profile: app to web; move profile: base to shared/base');
  });

  test('commits a profile moved with its references rewritten as a move, and only while they lead to the same files', async () => {
    const referencing = (reference: string, wiki = false): string =>
      `# Web\nreferences:\n  rulesets:\n    - ${reference}\nrepository:\n  has_wiki: ${String(wiki)}\n`;
    const github = new FakeGitRepository();
    github.write({
      'teams/web.yaml': referencing('../rulesets/main.yaml'),
      'teams/ios.yaml': referencing('../rulesets/main.yaml', true),
      'rulesets/main.yaml': '# Main\n',
    });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });

    await rm(path.join(local, 'teams', 'web.yaml'));
    await writeFile(path.join(local, 'web.yaml'), referencing('rulesets/main.yaml'));
    await syncFolder(github, local);
    expect(github.log()[0]).toBe('Move profile: teams/web to web');

    await rm(path.join(local, 'teams', 'ios.yaml'));
    await writeFile(path.join(local, 'ios.yaml'), referencing('rulesets/other.yaml', true));
    await syncFolder(github, local);
    expect(github.log()[0]).toBe('Create profile: ios; delete profile: teams/ios');
  });

  test('reads a deleted profile only for a message that may name it as moved', async () => {
    const github = new FakeGitRepository();
    github.write({ 'a.yaml': base, 'b.yaml': app, 'teams/c.yaml': 'references:\n  rulesets: [../main.yaml]\n' });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    let blobsRead = 0;
    github.beforeBlobRead = () => {
      blobsRead += 1;
    };

    await rm(path.join(local, 'a.yaml'));
    await writeFile(path.join(local, 'plain.yaml'), '# plain\n');
    await syncFolder(github, local);
    await rm(path.join(local, 'teams', 'c.yaml'));
    await writeFile(path.join(local, 'c.yaml'), 'references:\n  rulesets: [main.yaml]\n');
    await syncFolder(github, local, { message: 'Tidy up' });
    await rename(path.join(local, 'c.yaml'), path.join(local, 'renamed.yaml'));
    await syncFolder(github, local);
    expect(blobsRead).toBe(0);

    await rm(path.join(local, 'b.yaml'));
    await writeFile(path.join(local, 'd.yaml'), 'references:\n  rulesets: [other.yaml]\n');
    await syncFolder(github, local);
    expect(blobsRead).toBe(1);
    expect(github.log().slice(0, 4)).toEqual([
      'Delete profile: b; create profile: d',
      'Rename profile: c to renamed',
      'Tidy up',
      'Delete profile: a; create profile: plain',
    ]);
  });

  test('a moved profile that GitHub fails to give is still committed, as a delete and a create', async () => {
    const github = new FakeGitRepository();
    github.write({ 'teams/web.yaml': 'references:\n  rulesets: [../main.yaml]\n' });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await rm(path.join(local, 'teams', 'web.yaml'));
    await writeFile(path.join(local, 'web.yaml'), 'references:\n  rulesets: [main.yaml]\n');
    github.beforeBlobRead = () => {
      throw responseError(502, { message: 'Server Error' });
    };

    await syncFolder(github, local);

    expect(github.log()[0]).toBe('Delete profile: teams/web; create profile: web');
    expect(github.files()).toEqual({ 'web.yaml': 'references:\n  rulesets: [main.yaml]\n' });
  });

  test('starts an empty repository with the folder it is given', async () => {
    const github = new FakeGitRepository();
    const local = await folder();
    await writeFile(path.join(local, 'base.yaml'), base);
    await writeFile(path.join(local, 'app.yaml'), app);

    const result = await syncFolder(github, local, { repository: 'lunch/config', path: 'profiles' });

    expect(result).toMatchObject({ pushed: ['app.yaml', 'base.yaml'], conflicts: [] });
    expect(github.files()).toEqual({ 'profiles/app.yaml': app, 'profiles/base.yaml': base });
    expect(github.log()).toEqual(['Create profile: base', 'Create profile: app']);
    expect(await syncFolder(github, local)).toMatchObject({ pushed: [], pulled: [] });
  });

  test('never syncs links, hidden files or what is outside the folder', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    const outside = await folder();
    await writeFile(path.join(outside, 'secret.yaml'), 'token: x\n');
    await symlink(path.join(outside, 'secret.yaml'), path.join(local, 'linked.yaml'));
    await mkdir(path.join(local, '.git'));
    await writeFile(path.join(local, '.git', 'config.yaml'), base);
    await writeFile(path.join(local, 'notes.txt'), 'hi\n');
    await writeFile(path.join(local, 'control\u0085character.yaml'), base);
    await writeFile(path.join(local, 'invisible\u200Bcharacter.yaml'), base);

    await syncFolder(github, local, { repository: 'lunch/config' });

    expect(Object.keys(github.files())).toEqual(['base.yaml']);
  });

  test('leaves a file whose name no longer syncs where it is, here and on GitHub', async () => {
    const github = new FakeGitRepository();
    const named = 'invisible\u200Bcharacter.yaml';
    github.write({ 'base.yaml': base, [named]: base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, named), base);
    // As an earlier version recorded it, which did sync the name.
    const recordFile = path.join(local, syncStateFile);
    const record = await readFile(recordFile, 'utf8');
    await writeFile(recordFile, record.replace(/"base\.yaml": ("\w+")/u, `$&, "${named}": $1`));

    expect(await profilesChangedSinceSync(local)).toEqual([]);
    expect(await syncFolder(github, local)).toMatchObject({ pulled: [], pushed: [] });
    expect(Object.keys(github.files())).toEqual(['base.yaml', named]);
    expect(await text(path.join(local, named))).toBe(base);
  });

  test('keeps a folder to one repository and refuses names that clash on macOS and Windows', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });

    expect(await syncFolder(github, local, { repository: 'LUNCH/Config' })).toMatchObject({ pulled: [] });
    await expect(syncFolder(github, local, { repository: 'lunch/other' })).rejects.toThrow('syncs with lunch/config');
    await expect(syncFolder(github, local, { path: 'profiles' })).rejects.toThrow('syncs with lunch/config');
    await expect(syncFolder(github, await folder())).rejects.toThrow('does not sync with a repository yet');
    await expect(syncFolder(github, await folder(), { repository: 'lunch/config', path: '../x' })).rejects.toThrow(
      'Expected a folder in the repository',
    );

    github.write({ 'Base.yaml': base });
    await expect(syncFolder(github, local)).rejects.toThrow('differ only in case');
    expect(JSON.parse((await text(path.join(local, syncStateFile))) ?? '{}')).toMatchObject({
      repository: 'lunch/config',
    });
  });

  test('says what to change when GitHub refuses the commit or the repository', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'base.yaml'), '# mine\n');

    const docs = { documentation_url: 'https://docs.github.com/rest' };
    github.refuseWrites = responseError(422, {
      message: 'Repository rule violations found\n\nChanges must be made through a pull request.\n\n',
      ...docs,
    });
    const refusedByRuleset = syncFolder(github, local);
    await expect(refusedByRuleset).rejects.toThrow(
      'GitHub refused the commit to main in lunch/config: Repository rule violations found.',
    );
    await expect(refusedByRuleset).rejects.toThrow('needs a bypass for you or the Repotted App');
    github.refuseWrites = responseError(403, { message: 'Resource not accessible by integration', ...docs });
    await expect(syncFolder(github, local)).rejects.toThrow('Contents permission, read and write');
    const rateLimit = responseError(403, { message: 'API rate limit exceeded for user ID 7.' });
    github.refuseWrites = rateLimit;
    await expect(syncFolder(github, local)).rejects.toBe(rateLimit);
    github.refuseWrites = undefined;
    await expect(syncFolder(github, await folder(), { repository: 'lunch/missing' })).rejects.toThrow(
      'Repotted App must be installed on it',
    );
    // Nothing was lost: the edit is still here to sync once GitHub allows it.
    expect(await text(path.join(local, 'base.yaml'))).toBe('# mine\n');
    expect((await syncFolder(github, local)).pushed).toEqual(['base.yaml']);
  });

  test('keeps an edit made here while the sync runs, as a conflict', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    github.write({ 'base.yaml': '# theirs\n' });
    // A save lands between the sync reading the folder and writing GitHub's version.
    github.beforeBlobRead = () => writeFileSync(path.join(local, 'base.yaml'), '# saved meanwhile\n');

    const result = await syncFolder(github, local);

    expect(result).toMatchObject({ conflicts: ['base.yaml'], pulled: [] });
    expect(await text(path.join(local, 'base.yaml'))).toBe('# saved meanwhile\n');
    expect(github.files()['base.yaml']).toBe('# theirs\n');
  });

  test('joins a file changed on both sides when asked, and sends what it made', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    await writeFile(path.join(directory, 'base.yaml'), `${base}  has_issues: true\n`);
    github.write({ 'base.yaml': `# Theirs\n${base}${app}` });

    const result = await syncFolder(github, directory, { joinsChanges: true });

    const joined = `# Theirs\n${base}  has_issues: true\n${app}`;
    expect(result).toMatchObject({ pulled: ['base.yaml'], pushed: ['base.yaml'], conflicts: [] });
    expect(github.files()['base.yaml']).toBe(joined);
    expect(await text(path.join(directory, 'base.yaml'))).toBe(joined);
    expect(await profilesChangedSinceSync(directory)).toEqual([]);
  });

  test.each(['local', 'remote'] as const)(
    'keeping the %s side of a label recolored there and renamed on the other keeps what else the other changed',
    async (prefer) => {
      const before = `${base}labels:\n  - name: bug\n    color: d73a4a\n`;
      const recolored = before.replace('d73a4a', '"000000"');
      const renamedWithMore = `repository:\n  has_wiki: true\nrulesets:\n  - name: Main\n    enforcement: active\nlabels:\n  - name: defect\n    color: d73a4a\n    renamed_from:\n      - bug\n  - name: added\n    color: ffffff\n`;
      const github = new FakeGitRepository();
      github.write({ 'base.yaml': before });
      const directory = await folder();
      await syncFolder(github, directory, { repository: 'lunch/config' });
      await writeFile(path.join(directory, 'base.yaml'), prefer === 'local' ? recolored : renamedWithMore);
      github.write({ 'base.yaml': prefer === 'local' ? renamedWithMore : recolored });
      expect((await syncFolder(github, directory, { joinsChanges: true })).conflicts).toEqual(['base.yaml']);

      await syncFolder(github, directory, { joinsChanges: true, prefer });

      const sent = github.files()['base.yaml'] ?? '';
      expect(sent.match(/(?<=^ {2}- name: ).*/gmu)?.toSorted()).toEqual(['Main', 'added', 'bug']);
      expect(sent).toContain('has_wiki: true');
      expect(sent).toContain('color: "000000"');
      expect(sent).not.toContain('renamed_from');
      expect(await text(path.join(directory, 'base.yaml'))).toBe(github.files()['base.yaml']);
    },
  );

  test('a joined file whose push is refused is left as a change made here', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    await writeFile(path.join(directory, 'base.yaml'), `${base}  has_issues: true\n`);
    github.write({ 'base.yaml': `${base}${app}` });
    github.beforeRefUpdate = () => {
      throw new Error("GitHub can't be reached.");
    };

    await expect(syncFolder(github, directory, { joinsChanges: true })).rejects.toThrow();
    github.beforeRefUpdate = undefined;
    expect(await profilesChangedSinceSync(directory)).toEqual([{ file: 'base.yaml', kind: 'update' }]);
    github.write({ 'base.yaml': `${base}${app}actions:\n  enabled: true\n` });

    expect((await syncFolder(github, directory, { joinsChanges: true })).conflicts).toEqual([]);
    expect(github.files()['base.yaml']).toBe(`${base}  has_issues: true\n${app}actions:\n  enabled: true\n`);
  });

  test('a file changed again while its changes are joined waits for the next sync', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    const file = path.join(directory, 'base.yaml');
    await writeFile(file, `${base}  has_issues: true\n`);
    github.write({ 'base.yaml': `${base}${app}` });
    const again = `${base}  has_issues: true\n  has_projects: true\n`;
    github.beforeBlobRead = () => writeFileSync(file, again);

    const result = await syncFolder(github, directory, { joinsChanges: true });
    expect(result).toMatchObject({ pulled: [], pushed: [], conflicts: [] });
    expect(await text(file)).toBe(again);

    await syncFolder(github, directory, { joinsChanges: true });
    expect(github.files()['base.yaml']).toBe(`${again}${app}`);
    expect(await text(file)).toBe(`${again}${app}`);
  });

  test('a commit that lands during the sync is not mistaken for a conflict', async () => {
    const github = new FakeGitRepository();
    github.write({ 'a.yaml': '# v1\n', 'b.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    github.write({ 'a.yaml': '# v2\n' });
    await writeFile(path.join(local, 'b.yaml'), '# mine\n');
    github.beforeRefUpdate = () => github.write({ 'a.yaml': '# v3\n' });

    const result = await syncFolder(github, local, { prefer: 'local' });

    expect(result).toMatchObject({ conflicts: [], pulled: ['a.yaml'], pushed: ['b.yaml'] });
    expect(github.files()).toEqual({ 'a.yaml': '# v3\n', 'b.yaml': '# mine\n' });
    expect(await profileTextsByPath(local)).toEqual(github.files());
  });

  test('a repository made again under the same name, or emptied, deletes nothing here', async () => {
    const first = new FakeGitRepository();
    first.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(first, local, { repository: 'lunch/config' });

    const again = new FakeGitRepository();
    again.write({ 'base.yaml': '# new\n' });
    const recreated = await syncFolder(again, local);
    expect(recreated).toMatchObject({ conflicts: ['base.yaml'], pushed: ['app.yaml'], pulled: [] });
    expect(await profileTextsByPath(local)).toEqual({ 'base.yaml': base, 'app.yaml': app });

    const emptied = new FakeGitRepository();
    emptied.write({ 'base.yaml': base });
    const copy = await folder();
    await syncFolder(emptied, copy, { repository: 'lunch/config' });
    emptied.refs.clear();
    expect(await syncFolder(emptied, copy)).toMatchObject({ pulled: [], pushed: ['base.yaml'] });
    expect(await profileTextsByPath(copy)).toEqual({ 'base.yaml': base });
    expect(emptied.files()).toEqual({ 'base.yaml': base });
  });

  test('follows a renamed default branch, deletes included', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'old.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'app.yaml'), app);
    await rm(path.join(local, 'old.yaml'));
    github.refs.set('trunk', github.refs.get('main') ?? '');
    github.refs.delete('main');
    github.defaultBranch = 'trunk';

    const result = await syncFolder(github, local);

    expect(result).toMatchObject({ branch: 'trunk', pushed: ['app.yaml', 'old.yaml'], pulled: [], conflicts: [] });
    expect(github.files()).toEqual({ 'base.yaml': base, 'app.yaml': app });
  });

  test('a branch whose history was replaced deletes nothing here', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'app.yaml': app });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    // A force push of a new first commit.
    github.refs.delete('main');
    github.write({ 'readme.yaml': base });

    const result = await syncFolder(github, local);

    expect(result).toMatchObject({ pulled: ['readme.yaml'], pushed: ['app.yaml', 'base.yaml'], conflicts: [] });
    expect(await profileTextsByPath(local)).toEqual({ 'base.yaml': base, 'app.yaml': app, 'readme.yaml': base });
  });

  test('prefer settles only the files it names', async () => {
    const github = new FakeGitRepository();
    github.write({ 'a.yaml': base, 'b.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await writeFile(path.join(local, 'a.yaml'), '# mine\n');
    await writeFile(path.join(local, 'b.yaml'), '# mine\n');
    github.write({ 'a.yaml': '# theirs\n', 'b.yaml': '# theirs\n' });

    const result = await syncFolder(github, local, { prefer: 'remote', only: ['a.yaml'] });

    expect(result).toMatchObject({ pulled: ['a.yaml'], conflicts: ['b.yaml'] });
    expect(await text(path.join(local, 'b.yaml'))).toBe('# mine\n');
  });

  test('never writes through a linked folder, and refuses names that clash in case', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    const outside = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    await symlink(outside, path.join(local, 'team'));
    github.write({ 'team/web.yaml': app });

    await expect(syncFolder(github, local)).rejects.toThrow('is a link or a file');
    expect(await readdir(outside)).toEqual([]);

    const other = new FakeGitRepository();
    other.write({ 'Base.yaml': base });
    const copy = await folder();
    await writeFile(path.join(copy, 'base.yaml'), '# mine\n');
    await expect(syncFolder(other, copy, { repository: 'lunch/config' })).rejects.toThrow('differ only in case');
    expect(await profileTextsByPath(copy)).toEqual({ 'base.yaml': '# mine\n' });
  });

  test('applies a rename made only in case on GitHub', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const local = await folder();
    await syncFolder(github, local, { repository: 'lunch/config' });
    github.write({ 'base.yaml': null, 'Base.yaml': base });

    const result = await syncFolder(github, local);

    expect(result).toMatchObject({ pulled: ['Base.yaml', 'base.yaml'], conflicts: [] });
    expect(await profileTextsByPath(local)).toEqual({ 'Base.yaml': base });
    expect(await syncFolder(github, local)).toMatchObject({ pulled: [], pushed: [] });
    expect(github.files()).toEqual({ 'Base.yaml': base });
  });

  test('takes its turns with the folder apart from GitHub, and leaves a file made between them for the next sync', async () => {
    const github = new FakeGitRepository();
    github.write({ 'profiles/base.yaml': base });
    const directory = await folder();
    const options = { repository: 'lunch/config', path: 'profiles' };
    let inTurn = false;
    const requestsInTurn: string[] = [];
    let madeMeanwhile = false;
    const watched = {
      request: async (...args: Parameters<FakeGitRepository['request']>): Promise<unknown> => {
        if (inTurn) {
          requestsInTurn.push(args.join(' '));
        }
        if (args[1].includes('/git/blobs/') && !madeMeanwhile) {
          madeMeanwhile = true;
          await writeFile(path.join(directory, 'app.yaml'), app);
        }
        return github.request(...args);
      },
    };

    await syncFolder(watched, directory, {
      ...options,
      inTurn: async (work) => {
        inTurn = true;
        try {
          return await work();
        } finally {
          inTurn = false;
        }
      },
    });

    expect(requestsInTurn).toEqual([]);
    expect(await profileTextsByPath(directory)).toEqual({ 'app.yaml': app, 'base.yaml': base });
    expect(await profilesChangedSinceSync(directory)).toEqual([{ file: 'app.yaml', kind: 'create' }]);
    expect((await syncFolder(github, directory, options)).pushed).toEqual(['app.yaml']);
    expect(await profilesChangedSinceSync(directory)).toEqual([]);
  });

  test('a refused push leaves only what was changed here to push, not what the same sync pulled', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    github.write({ 'theirs.yaml': base });
    await writeFile(path.join(directory, 'app.yaml'), app);
    await writeFile(path.join(directory, 'base.yaml'), app);
    github.beforeRefUpdate = () => {
      throw new Error('Refused.');
    };

    await expect(syncFolder(github, directory)).rejects.toThrow('Refused.');
    github.beforeRefUpdate = undefined;

    expect(await profilesChangedSinceSync(directory)).toEqual([
      { file: 'app.yaml', kind: 'create' },
      { file: 'base.yaml', kind: 'update' },
    ]);
    expect((await syncFolder(github, directory)).pushed).toEqual(['app.yaml', 'base.yaml']);
  });

  test('a folder whose first push GitHub refuses can still sync with another repository', async () => {
    const github = new FakeGitRepository();
    const directory = await folder();
    await writeFile(path.join(directory, 'app.yaml'), app);
    github.write({ 'readme.md': 'hello\n' });
    github.refuseWrites = responseError(403, { message: 'Resource not accessible by integration' });

    await expect(syncFolder(github, directory, { repository: 'lunch/config', path: 'profiles' })).rejects.toThrow(
      'Contents permission, read and write',
    );

    expect(await text(path.join(directory, syncStateFile))).toBeUndefined();
    github.refuseWrites = undefined;
    expect(await syncFolder(github, directory, { repository: 'lunch/config' })).toMatchObject({ pushed: ['app.yaml'] });
  });

  // Each path is a request the sync makes: before it reads the folder, and between that and writing what it pulled.
  test.each(['/git/trees/', '/git/blobs/'])(
    'a file needed since the sync asked for %s outlasts its delete on GitHub',
    async (requested) => {
      const github = new FakeGitRepository();
      github.write({ 'base.yaml': base, 'app.yaml': app });
      const directory = await folder();
      await syncFolder(github, directory, { repository: 'lunch/config' });
      github.write({ 'app.yaml': null, 'theirs.yaml': 'labels: [{ name: bug }]\n' });
      let marked = false;
      const watched = {
        request: async (...args: Parameters<FakeGitRepository['request']>): Promise<unknown> => {
          if (args[1].includes(requested) && !marked) {
            marked = true;
            await keepOnNextSync(directory, ['app.yaml']);
          }
          return github.request(...args);
        },
      };

      await syncFolder(watched, directory);
      await syncFolder(github, directory);

      expect(marked).toBe(true);
      expect(await text(path.join(directory, 'app.yaml'))).toBe(app);
      expect(github.files()['app.yaml']).toBe(app);
    },
  );

  test('a needed file outlasts its delete on GitHub until what needs it is out of conflict, and no longer', async () => {
    const github = new FakeGitRepository();
    github.write({ 'needed.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    await writeFile(path.join(directory, 'app.yaml'), app);
    await keepOnNextSync(directory, ['needed.yaml']);
    github.write({ 'app.yaml': base });
    expect((await syncFolder(github, directory)).conflicts).toEqual(['app.yaml']);
    github.write({ 'needed.yaml': null });

    expect((await syncFolder(github, directory, { prefer: 'local' })).pushed).toEqual(['app.yaml', 'needed.yaml']);

    github.write({ 'needed.yaml': null });
    expect((await syncFolder(github, directory)).pulled).toEqual(['needed.yaml']);
  });

  function sentWrites(github: FakeGitRepository, from: number): string[] {
    return github.calls
      .slice(from)
      .filter(({ method }) => method !== 'GET')
      .map((call) => `${call.method} ${call.path.replace('/repos/lunch/config/git/', '')}`);
  }

  test('commits any number of profiles in as many writes as one', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    const made = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`${index}.yaml`, `# ${index}\n`]));
    await Promise.all(Object.entries(made).map(([file, content]) => writeFile(path.join(directory, file), content)));
    const before = github.calls.length;

    await syncFolder(github, directory);

    expect(sentWrites(github, before)).toEqual(['POST trees', 'POST commits', 'PATCH refs/heads/main']);
    expect(github.files()).toEqual({ 'base.yaml': base, ...made });
    expect((await syncFolder(github, directory)).pulled).toEqual([]);
  });

  test('names the blob of a moved profile instead of sending it again', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    await rename(path.join(directory, 'base.yaml'), path.join(directory, 'moved.yaml'));
    const bodies: unknown[] = [];
    const watched = {
      request: (...args: Parameters<FakeGitRepository['request']>): Promise<unknown> => {
        bodies.push(args[2]);
        return github.request(...args);
      },
    };

    await syncFolder(watched, directory);

    expect(github.files()).toEqual({ 'moved.yaml': base });
    expect(JSON.stringify(bodies)).not.toContain('has_wiki');
  });

  test('keeps the exact bytes of a file that is not plain UTF-8 text', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base });
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    const contents = {
      'byte-order-mark.yaml': Buffer.from(`\uFEFF${app}`),
      'cut-off-emoji.yaml': Buffer.from([0xf0, 0x9f, 0x98]),
      'empty.yaml': Buffer.from(''),
      'nul.yaml': Buffer.from('# \0\n'),
      'emoji.yaml': Buffer.from('# 😀 é\r\n'),
    };
    await Promise.all(
      Object.entries(contents).map(([file, content]) => writeFile(path.join(directory, file), content)),
    );
    const before = github.calls.length;

    await syncFolder(github, directory);

    expect(sentWrites(github, before).filter((write) => write === 'POST blobs')).toHaveLength(4);
    const elsewhere = await folder();
    await syncFolder(github, elsewhere, { repository: 'lunch/config' });
    for (const [file, content] of Object.entries(contents)) {
      expect(await readFile(path.join(elsewhere, file))).toEqual(content);
    }
    expect((await syncFolder(github, directory)).pulled).toEqual([]);
  });

  test('spreads a large commit over trees, and moves nothing on the branch when GitHub refuses one', async () => {
    const github = new FakeGitRepository();
    const files = { 'base.yaml': base, 'c.yaml/old.yaml': base };
    github.write(files);
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config' });
    await rm(path.join(directory, 'c.yaml'), { recursive: true });
    const made = {
      ...Object.fromEntries(['a.yaml', 'b.yaml', 'c.yaml'].map((file) => [file, `# ${'.'.repeat(600_000)}${file}\n`])),
      'd.yaml': app,
      'e.yaml': `# e\n${app}`,
    };
    await Promise.all(Object.entries(made).map(([file, content]) => writeFile(path.join(directory, file), content)));
    const trees: unknown[] = [];
    const failing = {
      request: (...args: Parameters<FakeGitRepository['request']>): Promise<unknown> => {
        if (args[1].endsWith('/git/trees')) {
          trees.push(args[2]);
        }
        return trees.length === 2 ? Promise.reject(new Error('Dropped.')) : github.request(...args);
      },
    };

    await expect(syncFolder(failing, directory)).rejects.toThrow('Dropped.');
    expect(github.files()).toEqual(files);
    expect(trees[0]).toMatchObject({ tree: [{ path: 'c.yaml/old.yaml', sha: null }, { path: 'a.yaml' }] });
    const before = github.calls.length;
    github.beforeRefUpdate = () => github.write({ 'theirs.yaml': app });
    await syncFolder(github, directory);

    const oneAttempt = ['POST trees', 'POST trees', 'POST trees', 'POST commits', 'PATCH refs/heads/main'];
    expect(sentWrites(github, before)).toEqual([...oneAttempt, ...oneAttempt]);
    expect(github.files()).toEqual({ 'base.yaml': base, 'theirs.yaml': app, ...made });
    expect(await profileTextsByPath(directory)).toEqual(github.files());
  });

  test('names what was made, changed and deleted since the last sync, and everything before the first', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': base, 'old.yaml': base });
    const directory = await folder();
    await writeFile(path.join(directory, 'app.yaml'), app);
    expect(await profilesChangedSinceSync(directory)).toEqual([{ file: 'app.yaml', kind: 'create' }]);
    await syncFolder(github, directory, { repository: 'lunch/config' });

    await writeFile(path.join(directory, 'base.yaml'), app);
    await rm(path.join(directory, 'old.yaml'));
    await mkdir(path.join(directory, 'web'));
    await writeFile(path.join(directory, 'web', 'site.yaml'), app);

    expect(await profilesChangedSinceSync(directory)).toEqual([
      { file: 'base.yaml', kind: 'update' },
      { file: 'old.yaml', kind: 'delete' },
      { file: 'web/site.yaml', kind: 'create' },
    ]);
  });
});

describe('a sync that pulls many profiles', () => {
  const blobRead = 'GET /repos/lunch/config/git/blobs/';

  function manyProfiles(count: number, padding = ''): Record<string, string> {
    return Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`team/p${index}.yaml`, `${base}# é ${index}${padding}\n`]),
    );
  }

  /** Answers a tick late, so requests made together overlap. */
  function counting(github: FakeGitRepository): {
    requests: string[];
    mostAtOnce: () => number;
    request: FakeGitRepository['request'];
  } {
    const requests: string[] = [];
    let open = 0;
    let most = 0;
    return {
      requests,
      mostAtOnce: () => most,
      request: async (...args) => {
        requests.push(`${args[0]} ${args[1]}`);
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => {
          setImmediate(resolve);
        });
        open -= 1;
        return github.request(...args);
      },
    };
  }

  function requestsStarting(requests: readonly string[], start: string): number {
    return requests.filter((request) => request.startsWith(start)).length;
  }

  test('asks for a hundred at a time', async () => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(250));
    const directory = await folder();
    const { requests, request } = counting(github);

    await syncFolder({ request }, directory, { repository: 'lunch/config' });

    expect(requests).toHaveLength(7);
    expect(requestsStarting(requests, 'POST /graphql')).toBe(3);
    expect(await profileTextsByPath(directory)).toEqual(github.files());
  });

  test('asks for a few without GraphQL, all at once', async () => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(8));
    const { requests, mostAtOnce, request } = counting(github);

    await syncFolder({ request }, await folder(), { repository: 'lunch/config' });

    expect(requestsStarting(requests, 'POST /graphql')).toBe(0);
    expect(mostAtOnce()).toBe(8);
  });

  test('keeps each query to a megabyte of files', async () => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(10, 'x'.repeat(300_000)));
    const { requests, request } = counting(github);

    await syncFolder({ request }, await folder(), { repository: 'lunch/config' });

    expect(requestsStarting(requests, 'POST /graphql')).toBe(4);
    expect(requestsStarting(requests, blobRead)).toBe(0);
  });

  test('reads by itself each file a query does not give exactly', async () => {
    const github = new FakeGitRepository();
    github.write({
      ...manyProfiles(20),
      'bom.yaml': `\uFEFF${base}`,
      'binary.yaml': 'a: "\0"\n',
      'cut-short.yaml': `${base}# ${'x'.repeat(600_000)}\n`,
      'too-large-to-ask-for.yaml': `${base}# ${'x'.repeat(1_020_000)}\n`,
    });
    const directory = await folder();
    const { requests, request } = counting(github);

    await syncFolder({ request }, directory, { repository: 'lunch/config' });

    expect(requestsStarting(requests, blobRead)).toBe(4);
    expect(await profilesChangedSinceSync(directory)).toEqual([]);
    expect((await readFile(path.join(directory, 'bom.yaml'))).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  });

  test.each<[string, (answer: unknown) => unknown]>([
    ['is refused', () => ({ data: null, errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible.' }] })],
    [
      "is over GraphQL's own hourly limit",
      () => ({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] }),
    ],
    ['answers in another form', () => 'unexpected'],
    [
      'answers other text',
      (answer): unknown => JSON.parse(JSON.stringify(answer).replaceAll('has_wiki', 'has_issues')),
    ],
    [
      'is refused with a 401',
      () => {
        throw new GitHubError(401, 'Bad credentials');
      },
    ],
    [
      'fails on GitHub',
      () => {
        throw new GitHubError(502, 'Bad Gateway');
      },
    ],
    [
      'gets no answer',
      () => {
        throw new GitHubError(500, 'fetch failed', { receivedResponse: false });
      },
    ],
  ])('reads the files one by one, eight at once, when the query %s', async (_, graphqlAnswer) => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(30));
    github.graphqlAnswer = graphqlAnswer;
    const directory = await folder();
    const { requests, mostAtOnce, request } = counting(github);

    await syncFolder({ request }, directory, { repository: 'lunch/config' });

    expect(requestsStarting(requests, blobRead)).toBe(30);
    expect(mostAtOnce()).toBe(8);
    expect(await profileTextsByPath(directory)).toEqual(github.files());
  });

  test('stops at a sign-in that ended before the files were read, and leaves the folder as it was', async () => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(30));
    const directory = await folder();
    const request: FakeGitRepository['request'] = (method, path, body) =>
      path === '/graphql' || `${method} ${path}`.startsWith(blobRead)
        ? Promise.reject(new GitHubError(401, 'Bad credentials'))
        : github.request(method, path, body);

    await expect(syncFolder({ request }, directory, { repository: 'lunch/config' })).rejects.toMatchObject({
      status: 401,
    });
    expect(await readdir(directory)).toEqual([]);
  });

  test.each<[string, () => unknown, { status: number; rateLimited: boolean }]>([
    [
      'a secondary rate limit in the answer itself',
      () => ({ message: 'You have exceeded a secondary rate limit.' }),
      { status: 403, rateLimited: true },
    ],
    [
      'a rate limit GitHub answers with an error status',
      () => {
        throw new GitHubError(403, 'You have exceeded a secondary rate limit.', { rateLimited: true });
      },
      { status: 403, rateLimited: true },
    ],
  ])('stops at %s, and leaves the folder as it was', async (_, graphqlAnswer, expected) => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(30));
    github.graphqlAnswer = graphqlAnswer;
    const directory = await folder();
    const { requests, request } = counting(github);

    const error: unknown = await syncFolder({ request }, directory, { repository: 'lunch/config' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubError);
    expect(error).toMatchObject(expected);
    expect(requestsStarting(requests, blobRead)).toBe(0);
    expect(await readdir(directory)).toEqual([]);
  });

  test('a connection that drops partway writes nothing and soon stops asking', async () => {
    const github = new FakeGitRepository();
    github.write(manyProfiles(300));
    const directory = await folder();
    const { requests, request } = counting(github);
    const dropping: FakeGitRepository['request'] = async (...args) => {
      const answer = await request(...args);
      if (requests.length > 5) {
        throw new GitHubError(500, 'fetch failed', { receivedResponse: false });
      }
      return answer;
    };

    await expect(syncFolder({ request: dropping }, directory, { repository: 'lunch/config' })).rejects.toMatchObject({
      message: 'fetch failed',
      receivedResponse: false,
    });

    expect(requestsStarting(requests, blobRead)).toBe(8);
    expect(await readdir(directory)).toEqual([]);
  });
});

describe('commitProfileChanges', () => {
  const taking = (word: string): CompanionFile => ({
    file: '.settings.json',
    change: (settings) => ({
      text: (settings ?? '').replace(word, ''),
      changes: [{ action: 'Take', noun: 'word', nouns: 'words', name: word }],
    }),
  });

  async function synced(files: Record<string, string>): Promise<{ github: FakeGitRepository; directory: string }> {
    const github = new FakeGitRepository();
    github.write(files);
    const directory = await folder();
    await syncFolder(github, directory, { repository: 'lunch/config', path: 'profiles' });
    return { github, directory };
  }

  async function commitOfLastSync(directory: string): Promise<unknown> {
    const state: unknown = JSON.parse(await readFile(path.join(directory, syncStateFile), 'utf8'));
    return Reflect.get(Object(state), 'commit');
  }

  test('lands the deletes and the change to the file beside them in one commit, and takes them out of the folder and its record', async () => {
    const { github, directory } = await synced({
      'profiles/base.yaml': base,
      'profiles/app.yaml': app,
      'profiles/.settings.json': 'app base',
    });
    const before = github.log().length;

    await commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: taking('base') });

    expect(github.files()).toEqual({ 'profiles/app.yaml': app, 'profiles/.settings.json': 'app ' });
    expect(github.log()).toHaveLength(before + 1);
    expect(github.log()[0]).toBe('Delete profile: base; take word: base');
    expect(await profilesChangedSinceSync(directory)).toEqual([]);
    const commit = await commitOfLastSync(directory);
    expect(await syncFolder(github, directory)).toMatchObject({ commit, pulled: [], pushed: [], conflicts: [] });
    expect(await profileTextsByPath(directory)).toEqual({ 'app.yaml': app });
  });

  test("commits nothing when a file's secrets aren't only names", async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base });
    const files = new Map([
      ['base.yaml', null],
      ['moved.yaml', 'secrets: [{ name: KEY, value: made-up }]\n'],
    ]);

    await expect(commitProfileChanges(github, directory, { files })).rejects.toThrow(
      "moved.yaml wasn't sent to GitHub because of its secrets",
    );

    expect(github.files()).toEqual({ 'profiles/base.yaml': base });
    expect(await profileTextsByPath(directory)).toEqual({ 'base.yaml': base });
  });

  test('builds on a commit that lands first, changing the file as that commit left it', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base, 'profiles/.settings.json': 'base' });
    const lastSynced = await commitOfLastSync(directory);
    github.beforeRefUpdate = () => {
      github.write({ 'profiles/.settings.json': 'base web' });
    };

    await commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: taking('base') });

    expect(github.files()).toEqual({ 'profiles/.settings.json': ' web' });
    expect(await commitOfLastSync(directory)).toBe(lastSynced);
  });

  test('deletes a version the folder holds, though the sync that pulled it failed before recording it', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base, 'profiles/.settings.json': 'base' });
    github.write({ 'profiles/base.yaml': app });
    await writeFile(path.join(directory, 'base.yaml'), app);

    await commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: taking('base') });

    expect(github.files()).toEqual({ 'profiles/.settings.json': '' });
  });

  test('commits nothing when a profile changed on GitHub, the file refuses the change, or GitHub refuses the commit', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base, 'profiles/.settings.json': 'base' });
    const refusing: CompanionFile = {
      file: '.settings.json',
      change: () => {
        throw new Error('Not agreed to');
      },
    };
    await expect(
      commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: refusing }),
    ).rejects.toThrow('Not agreed to');

    github.refuseWrites = responseError(422, { message: 'Repository rule violations found' });
    await expect(
      commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: taking('base') }),
    ).rejects.toThrow(/ruleset/u);
    github.refuseWrites = undefined;

    github.write({ 'profiles/base.yaml': app });
    await expect(
      commitProfileChanges(github, directory, { files: new Map([['base.yaml', null]]), companion: taking('base') }),
    ).rejects.toThrow('base.yaml changed on GitHub since the last sync');
    expect(github.files()).toEqual({ 'profiles/base.yaml': app, 'profiles/.settings.json': 'base' });
  });

  test('moves a profile and updates another there and here, is named as asked, and leaves nothing to sync', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base, 'profiles/app.yaml': app });
    await keepOnNextSync(directory, ['base.yaml', 'app.yaml']);

    await commitProfileChanges(github, directory, {
      files: new Map([
        ['base.yaml', null],
        ['shared/base.yaml', base],
        ['app.yaml', base],
      ]),
      changes: [
        { action: 'Move', noun: 'profile', nouns: 'profiles', nounQualifier: 'to folder shared', name: 'base' },
      ],
    });

    expect(github.log()[0]).toBe('Move profile to folder shared: base');
    expect(github.files()).toEqual({ 'profiles/shared/base.yaml': base, 'profiles/app.yaml': base });
    expect(await profileTextsByPath(directory)).toEqual({ 'shared/base.yaml': base, 'app.yaml': base });
    expect(await profilesChangedSinceSync(directory)).toEqual([]);
    github.write({ 'profiles/app.yaml': null });
    expect(await syncFolder(github, directory)).toMatchObject({ pulled: ['app.yaml'], pushed: [], conflicts: [] });
  });

  test('moves or deletes a profile GitHub never took because it has the name in another case', async () => {
    const { github, directory } = await synced({ 'profiles/app.yaml': app });
    github.write({ 'profiles/base.yaml': app });
    await writeFile(path.join(directory, 'Base.yaml'), base);
    await writeFile(path.join(directory, 'App.yaml'), base);

    await commitProfileChanges(github, directory, {
      files: new Map([
        ['Base.yaml', null],
        ['shared/Base.yaml', base],
      ]),
    });
    await commitProfileChanges(github, directory, { files: new Map([['App.yaml', null]]) });

    expect(github.files()).toEqual({
      'profiles/app.yaml': app,
      'profiles/base.yaml': app,
      'profiles/shared/Base.yaml': base,
    });
    expect(await profileTextsByPath(directory)).toEqual({ 'app.yaml': app, 'shared/Base.yaml': base });
  });

  test('names the files when not told what the commit is for', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base });

    await commitProfileChanges(github, directory, {
      files: new Map([
        ['base.yaml', app],
        ['new.yaml', app],
      ]),
    });

    expect(github.log()[0]).toBe('Update profile: base; create profile: new');
  });

  test('refuses a new profile whose name GitHub has in another case since the last sync', async () => {
    const { github, directory } = await synced({ 'profiles/base.yaml': base });
    github.write({ 'profiles/Shared/Base.yaml': app });

    await expect(
      commitProfileChanges(github, directory, {
        files: new Map([
          ['base.yaml', null],
          ['shared/base.yaml', base],
        ]),
      }),
    ).rejects.toThrow('Shared/Base.yaml is already on GitHub');

    expect(github.files()).toEqual({ 'profiles/base.yaml': base, 'profiles/Shared/Base.yaml': app });
  });
});
