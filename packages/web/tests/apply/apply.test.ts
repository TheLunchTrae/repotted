import { expect, test, vi } from 'vitest';

import { answered, FakeFleet, FakeGitHub, installedAccount } from '../../../core/tests/support/fake-github.js';
import { pageQueue } from '../../src/app/apply/apply-queue.js';
import { Apply, type ImportStart } from '../../src/app/apply/apply.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import { mkdir, readFile, readdir, writeFile } from '../../src/engine/files.js';
import { namesIn, writes } from '../support/applies.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { field } from '../support/profile-editor.js';

const profile = { file: '/profiles/web.yaml', name: 'web', folder: '/profiles' };
const text = `repository:
  has_wiki: false
  has_projects: false
labels:
  - name: bug
    color: d73a4a
`;

async function saved(content = text): Promise<void> {
  await mkdir('/profiles', { recursive: true });
  await writeFile(profile.file, content);
}

function rows(apply: Apply): string[] {
  const state = apply.state.value;
  return state.kind === 'reviewed'
    ? state.sections.flatMap((section) =>
        section.rows.map((row) => `${row.key}${row.lockReason === undefined ? '' : ' (locked)'}`),
      )
    : [`not reviewed: ${state.kind}`];
}

function problemOf(start: ImportStart): string {
  return start.kind === 'refused' ? start.problem : `not refused: ${start.kind}`;
}

test('an apply is reviewed first, writes nothing until asked, and then writes what was reviewed', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);

  await apply.start('lunch/app', profile);
  await apply.review();

  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki', 'new label']);
  expect(apply.canApply.value).toBe(true);
  expect(writes(github)).toEqual([]);
  expect(await namesIn('/apply')).toHaveLength(1);

  expect(apply.counts.value).toEqual({ changes: 2, locked: 0 });
  await apply.apply();

  expect(apply.state.value).toEqual({ kind: 'applied', repository: 'lunch/app', profileNames: ['web'], changes: 2 });
  expect(writes(github)).toEqual(['PATCH /repos/lunch/app', 'POST /repos/lunch/app/labels']);
  expect(github.state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(await namesIn('/apply')).toEqual([]);
});

test('a change left out stays out of this apply, and the profile keeps it', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();
  const state = apply.state.value;
  const wiki =
    state.kind === 'reviewed' ? state.sections[0]?.rows.find((row) => row.key === 'repository.has_wiki') : undefined;

  await apply.leaveOut(wiki?.leaveOut ?? '', true);
  await apply.leaveOut('labels/bug', true);

  expect(rows(apply)).toEqual(['repository.has_projects']);
  expect(apply.state.value).toMatchObject({ leftOut: ['repository.has_wiki', 'labels/bug'] });
  expect(await readFile(profile.file, 'utf8')).toBe(text);

  await apply.leaveOut('labels/bug', false);
  expect(rows(apply)).toEqual(['repository.has_projects', 'new label']);

  await apply.apply();
  expect(github.state.repository).toMatchObject({ has_wiki: true, has_projects: false });
});

test('an apply waits while GitHub would refuse a change, since it would stop there', async () => {
  await saved();
  const github = new FakeGitHub({
    account: installedAccount({ administration: 'write' }),
  });
  const apply = new Apply(github, () => undefined);

  await apply.start('lunch/app', profile);
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki', 'new label (locked)']);
  expect(apply.canApply.value).toBe(false);
  await apply.apply();
  expect(writes(github)).toEqual([]);

  await apply.leaveOut('labels/bug', true);
  expect(apply.canApply.value).toBe(true);
});

test('a repository that changed since the review gets nothing written, and a fresh review', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();

  github.state.repository['has_wiki'] = false;
  await apply.apply();

  expect(writes(github)).toEqual([]);
  expect(apply.state.value).toMatchObject({ kind: 'reviewed' });
  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.notice : '').toContain('nothing was written');
  expect(rows(apply)).toEqual(['repository.has_projects', 'new label']);

  await apply.apply();
  expect(apply.state.value).toMatchObject({ kind: 'applied' });
});

test('a change GitHub refuses partway leaves the ones before it written and shows what remains', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();

  github.fail('POST /repos/lunch/app/labels', answered(422, 'Validation Failed'), 1);
  await apply.apply();

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.notice : '').toBe(
    'Failed to create bug: Validation Failed. 1 change before it stays written, and nothing after it was. This is what is left.',
  );
  expect(rows(apply)).toEqual(['new label']);
  expect(github.state.repository).toMatchObject({ has_wiki: false });
  expect(await namesIn('/apply')).toHaveLength(1);
});

test('an apply that cannot be reviewed says why and can be tried again, from the start when it never began', async () => {
  await saved();
  const github = new FakeGitHub();
  github.fail('GET /repos/lunch/app/labels', answered(500, 'Server Error'), 1);
  const apply = new Apply(github, () => undefined);

  await apply.start('lunch/app', profile);
  await apply.review();
  expect(apply.state.value).toMatchObject({ kind: 'failed', message: 'Server Error' });
  expect(apply.canApply.value).toBe(false);
  await apply.reviewAgain();
  expect(apply.state.value).toMatchObject({ kind: 'reviewed' });
  await apply.close();

  // A profile that can't be read starts no apply, so there are no edits to go back to; a retry opens them once it reads.
  await saved('repository:\n  has_wiki: 5\n');
  await apply.start('lunch/app', profile);
  await apply.review();
  const unread = apply.state.value;
  expect(unread).toMatchObject({ kind: 'failed', hasEditsToGoBackTo: false });
  await apply.backToEdits();
  expect(apply.state.value).toBe(unread);
  expect(await namesIn('/apply')).toEqual([]);
  await saved();
  await apply.reviewAgain();
  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki', 'new label']);
});

test('a review that lands late changes nothing: apply writes the plan on the page, to its repository', async () => {
  await saved('repository:\n  has_wiki: false\n');
  await writeFile('/profiles/other.yaml', 'repository:\n  has_issues: false\n');
  const app = new GitHubWithHeldRequests();
  const other = new FakeGitHub({}, 'lunch/other');
  const apply = new Apply(new FakeFleet([other, app]), () => undefined);

  await apply.start('lunch/app', profile);
  await apply.review();
  app.hold();
  const late = apply.reviewAgain();
  await vi.waitFor(() => {
    expect(app.heldRequests).toBeGreaterThan(0);
  });
  await apply.close();
  await apply.start('lunch/other', { file: '/profiles/other.yaml', name: 'other', folder: '/profiles' });
  await apply.review();
  expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/other' });
  await app.release();
  await late;

  expect(await namesIn('/apply')).toHaveLength(1);
  expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/other' });
  await apply.apply();

  expect(writes(app)).toEqual([]);
  expect(writes(other)).toEqual(['PATCH /repos/lunch/other']);
  expect(other.state.repository).toMatchObject({ has_issues: false });
  expect(app.state.repository).toMatchObject({ has_wiki: true });
});

test('another apply started while one writes takes the page, and the first ends in the queue', async () => {
  await saved();
  await writeFile('/profiles/other.yaml', 'repository:\n  has_issues: false\n');
  const app = new GitHubWithHeldRequests();
  const other = new FakeGitHub({}, 'lunch/other');
  const applied = vi.fn();
  const apply = new Apply(new FakeFleet([other, app]), () => undefined, undefined, undefined, undefined, applied);
  await apply.start('lunch/app', profile);
  await apply.review();

  app.hold();
  const writing = apply.apply();
  // Leaving the page changes nothing while the apply is queued.
  await apply.close();
  expect(apply.state.value).toMatchObject({ kind: 'applying', repository: 'lunch/app' });

  await apply.start('lunch/other', { file: '/profiles/other.yaml', name: 'other', folder: '/profiles' });
  await apply.review();
  expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/other' });
  await app.release();
  await writing;

  // The first apply was written, and neither its outcome nor its files reach the page that moved on.
  expect(app.state.repository).toMatchObject({ has_wiki: false });
  expect(apply.state.value).toMatchObject({ kind: 'reviewed', repository: 'lunch/other' });
  expect(applied).not.toHaveBeenCalled();
  expect(await namesIn('/apply')).toHaveLength(1);

  await apply.apply();
  expect(apply.state.value).toMatchObject({ kind: 'applied', repository: 'lunch/other' });
  expect(applied).toHaveBeenCalledOnce();
});

test('an apply that fails after its page moved on is the queue’s to say, and is not reviewed again', async () => {
  await saved();
  await writeFile('/profiles/other.yaml', 'repository:\n  has_issues: false\n');
  const app = new GitHubWithHeldRequests();
  app.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const other = new FakeGitHub({}, 'lunch/other');
  const github = new FakeFleet([other, app]);
  const queue = pageQueue(github, () => undefined, noAssignments);
  const apply = new Apply(github, () => undefined, undefined, undefined, queue);
  await apply.start('lunch/app', profile);
  await apply.review();

  app.hold();
  const writing = apply.apply();
  await vi.waitFor(() => {
    expect(queue.applies.value).toMatchObject([{ status: 'writing' }]);
  });
  await apply.start('lunch/other', { file: '/profiles/other.yaml', name: 'other', folder: '/profiles' });
  await app.release();
  await writing;

  expect(queue.applies.value).toMatchObject([{ repository: 'lunch/app', status: 'failed' }]);
  expect(app.calls.at(-1)).toMatchObject({ method: 'PATCH' });
  expect(await namesIn('/apply')).toHaveLength(1);
});

test('a failure shown on the page that waited is not kept in the queue', async () => {
  await saved();
  const app = new FakeGitHub();
  app.fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const queue = pageQueue(app, () => undefined, noAssignments);
  const apply = new Apply(app, () => undefined, undefined, undefined, queue);
  await apply.start('lunch/app', profile);
  await apply.review();

  await apply.apply();

  expect(apply.state.value).toMatchObject({ kind: 'reviewed' });
  expect(queue.applies.value).toEqual([]);
  expect(await readdir('/queue', { withFileTypes: true })).toEqual([]);
});

test('a failed review can be edited while its page is open', async () => {
  await saved('owner_type: user\nrepository:\n  has_wiki: false\n');
  const github = new FakeGitHub({ ownerType: 'Organization' });
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();

  const state = apply.state.value;
  expect(state.kind === 'failed' ? state.message : '').toContain('make a copy of the profile');
  expect(await namesIn('/apply')).toHaveLength(1);

  await apply.backToEdits();
  expect(apply.state.value).toMatchObject({ kind: 'editing' });

  github.state.ownerType = 'User';
  await apply.review();
  expect(apply.state.value).toMatchObject({ kind: 'reviewed' });
});

test.each([
  '/profiles/browser',
  '/profiles/folder',
  '/profiles/github/lunch/config/@',
  '/profiles/github/lunch/config/@profiles',
])(
  'a failure names a profile by its path among the profiles, not by where the browser keeps it: %s',
  async (folder) => {
    await mkdir(`${folder}/apps`, { recursive: true });
    const kept = { file: `${folder}/apps/web.yaml`, name: 'web', folder };
    await writeFile(kept.file, 'repository: { has_wiki: 5 }\n');
    const apply = new Apply(new FakeGitHub(), () => undefined);
    const batch = new BatchApply(new FakeGitHub(), () => undefined);

    await apply.start('lunch/app', kept);
    await batch.start(['lunch/app'], kept);

    for (const state of [apply.state.value, batch.state.value]) {
      expect(state.kind === 'failed' ? state.message : state.kind).toMatch(/^apps\/web\.yaml is not a valid profile/u);
    }
  },
);

test('an apply opens on its one-off edits, which change this apply only and can be saved to the profile', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);

  await apply.start('lunch/app', profile);
  expect(apply.state.value).toEqual({
    kind: 'editing',
    authoritative: [],
    repository: 'lunch/app',
    profileNames: ['web'],
    fromProfile: true,
    startsFromGitHub: false,
    offersOwnership: true,
    hasProfileToSaveTo: true,
    builtIn: false,
    leftOut: [],
  });
  const editor = apply.editor.value;
  expect(editor?.canHoldDrafts).toBe(false);
  expect(writes(github)).toEqual([]);

  // An edit that isn't saved is saved to the apply on the way to the review, never to the profile.
  await editor?.set(field('repository.has_issues'), false);
  await apply.review();

  expect(await readFile(profile.file, 'utf8')).toBe(text);
  const state = apply.state.value;
  const row =
    state.kind === 'reviewed'
      ? state.sections[0]?.rows.find((item) => item.key === 'repository.has_issues')
      : undefined;
  expect(row).toMatchObject({ now: 'On', wanted: 'Off', oneOff: true });
  expect(row?.leaveOut).toBeUndefined();

  await apply.backToEdits();
  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(apply.editor.value?.dirty.value).toBe(false);

  await apply.saveToProfile();
  expect(apply.editError.value).toBeUndefined();
  expect(await readFile(profile.file, 'utf8')).toContain('has_issues: false');
});

test('an edit that is not valid keeps the apply on its edits', async () => {
  await saved();
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.start('lunch/app', profile);

  expect(apply.holdsInvalidEdits.value).toBe(false);

  await apply.editor.value?.addEntry('labels', { name: '' });
  await apply.review();

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(apply.holdsInvalidEdits.value).toBe(true);
});

test('settings are changed once, with no profile, from the repository as it is', async () => {
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);

  await apply.startWithoutProfile('lunch/app');
  expect(apply.state.value).toEqual({
    kind: 'editing',
    authoritative: [],
    repository: 'lunch/app',
    profileNames: [],
    fromProfile: false,
    startsFromGitHub: true,
    offersOwnership: false,
    hasProfileToSaveTo: false,
    builtIn: false,
    leftOut: [],
  });
  await apply.editor.value?.set(field('repository.has_wiki'), false);
  // With no profile to save to, the edits stay in the apply.
  await apply.saveToProfile();
  expect(apply.editor.value?.dirty.value).toBe(true);
  await apply.review();
  await apply.apply();

  expect(apply.state.value).toMatchObject({ kind: 'applied', changes: 1 });
  expect(github.state.repository).toMatchObject({ has_wiki: false });
});

test('edits saved to the profile take a turn among its syncs, and a refusal says why and keeps them in the apply', async () => {
  await saved();
  const turns: string[] = [];
  const apply = new Apply(
    new FakeGitHub(),
    () => undefined,
    async (work) => {
      turns.push('sync');
      await work();
      turns.push('sync');
    },
  );
  await apply.start('lunch/app', profile);
  await apply.editor.value?.set(field('repository.has_issues'), false);

  await apply.saveToProfile();

  expect(turns).toEqual(['sync', 'sync']);
  expect(await readFile(profile.file, 'utf8')).toContain('has_issues: false');
  expect(apply.editError.value).toBeUndefined();

  // The profile becomes unreadable under the apply: the edit can't be saved to it, and stays in the apply.
  await apply.editor.value?.set(field('repository.has_projects'), true);
  await apply.review();
  await apply.backToEdits();
  const file = apply.editor.value?.file ?? '';
  const before = await readFile(file, 'utf8');
  await writeFile(profile.file, 'repository: 5\n');
  await apply.saveToProfile();
  expect(apply.editError.value).toBeDefined();
  expect(await readFile(file, 'utf8')).toBe(before);
});

test('what an apply leaves out is named on its edits, and put back there to be edited', async () => {
  await saved();
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();
  await apply.leaveOut('repository.has_wiki', true);
  await apply.backToEdits();
  expect(apply.state.value).toMatchObject({ kind: 'editing', leftOut: ['repository.has_wiki'] });

  await apply.leaveOut('repository.has_wiki', false);

  expect(apply.state.value).toMatchObject({ kind: 'editing', leftOut: [] });
  await apply.editor.value?.set(field('repository.has_wiki'), true);
  expect(apply.editor.value?.unsavedChangesProblem.value).toBeUndefined();
});

const permissionsWithoutPages = {
  administration: 'write',
  contents: 'write',
  metadata: 'read',
  actions: 'write',
  issues: 'write',
};
const installedWithoutPages = installedAccount(permissionsWithoutPages);

function pagesTurnedOff(apply: Apply): boolean {
  const pages = apply.editor.value?.sections.value.find((section) => section.section.section === 'pages');
  return pages?.missingPermissionsEverySettingShares.includes('Pages') === true;
}

test("one-off edits turn off what the repository's installation was not given, once its access is read", async () => {
  await saved();
  const github = new FakeGitHub({ account: installedWithoutPages });
  const apply = new Apply(github, () => undefined);

  await apply.start('lunch/app', profile);
  await vi.waitFor(() => {
    expect(pagesTurnedOff(apply)).toBe(true);
  });
  expect(apply.editor.value?.entryListMissingPermissions.value.labels).toEqual([]);
  expect(apply.editor.value?.installationSettingsUrl.value).toBe('https://github.com/settings/installations/1');
});

test('one-off edits open without waiting for what the installation was given', async () => {
  await saved();
  const github = new GitHubWithHeldRequests({ account: installedWithoutPages });
  const apply = new Apply(github, () => undefined);
  github.hold();

  await apply.start('lunch/app', profile);

  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(pagesTurnedOff(apply)).toBe(false);
  await github.release();
  expect(pagesTurnedOff(apply)).toBe(true);
});

test('an access read that lands after its editor was left changes neither that editor nor the one open now', async () => {
  await saved();
  const github = new GitHubWithHeldRequests({ account: installedWithoutPages });
  const apply = new Apply(github, () => undefined);
  github.hold();
  await apply.start('lunch/app', profile);
  const left = apply.editor.value;

  await apply.close();
  github.state.account = installedAccount({ ...permissionsWithoutPages, pages: 'write' });
  await apply.start('lunch/app', profile);
  await github.release();

  expect(left?.installationSettingsUrl.value).toBeNull();
  expect(apply.editor.value).not.toBe(left);
  expect(apply.editor.value?.installationSettingsUrl.value).toBe('https://github.com/settings/installations/1');
  expect(pagesTurnedOff(apply)).toBe(false);
});

test('an access read that fails turns nothing off, and one refused for a lost sign-in signs out', async () => {
  await saved();
  const failing = new FakeGitHub({ account: installedWithoutPages }).fail(
    'GET /user/installations',
    answered(500, 'Server Error'),
  );
  const signedOut = vi.fn();
  const apply = new Apply(failing, signedOut);
  await apply.startWithoutProfile('lunch/app');
  await vi.waitFor(() => {
    expect(failing.calls.some((call) => call.path.startsWith('/user/installations'))).toBe(true);
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(apply.state.value).toMatchObject({ kind: 'editing' });
  expect(pagesTurnedOff(apply)).toBe(false);
  expect(signedOut).not.toHaveBeenCalled();
  await apply.close();

  const lost = new FakeGitHub({ account: installedWithoutPages }).fail(
    'GET /repos/lunch/app',
    answered(401, 'Bad credentials'),
  );
  const lostApply = new Apply(lost, signedOut);
  await lostApply.startWithoutProfile('lunch/app');
  await vi.waitFor(() => {
    expect(signedOut).toHaveBeenCalledOnce();
  });
});

test('going back to edits after a review turns off what that review read, without reading it again', async () => {
  await saved();
  const github = new FakeGitHub({ account: installedWithoutPages });
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();
  const readsBefore = github.calls.filter((call) => call.path.startsWith('/user/installations')).length;

  await apply.backToEdits();

  expect(pagesTurnedOff(apply)).toBe(true);
  expect(github.calls.filter((call) => call.path.startsWith('/user/installations')).length).toBe(readsBefore);
});

test('backing out discards the changes', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.editor.value?.set(field('repository.has_issues'), false);
  await apply.review();
  await apply.leaveOut('labels/bug', true);

  await apply.close();

  expect(apply.state.value).toEqual({ kind: 'idle' });
  expect(apply.editor.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
  expect(await readFile(profile.file, 'utf8')).toBe(text);
  expect(writes(github)).toEqual([]);

  await apply.start('lunch/app', profile);
  expect(apply.state.value).toMatchObject({ kind: 'editing', leftOut: [] });
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_projects', 'repository.has_wiki', 'new label']);
  expect(writes(github)).toEqual([]);
});

test('leaving while an apply starts cleans up even when its file is created later', async () => {
  await saved();
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);
  const starting = apply.start('lunch/app', profile);
  await apply.close();
  await starting;

  expect(apply.state.value).toEqual({ kind: 'idle' });
  expect(apply.editor.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
  expect(writes(github)).toEqual([]);
});

test('a failed review retried as another apply starts cannot take over that new apply', async () => {
  await saved();
  await writeFile('/profiles/other.yaml', 'repository: { has_issues: false }\n');
  const app = new FakeGitHub().fail('GET /repos/lunch/app/labels', answered(500, 'Server Error'), 1);
  const other = new FakeGitHub({}, 'lunch/other');
  const apply = new Apply(new FakeFleet([other, app]), () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();
  expect(apply.state.value).toMatchObject({ kind: 'failed' });

  const retry = apply.reviewAgain();
  const starting = apply.start('lunch/other', { file: '/profiles/other.yaml', name: 'other', folder: '/profiles' });
  await Promise.all([retry, starting]);

  expect(apply.state.value).toMatchObject({ kind: 'editing', repository: 'lunch/other', profileNames: ['other'] });
  await apply.review();
  await apply.apply();
  expect(writes(app)).toEqual([]);
  expect(writes(other)).toEqual(['PATCH /repos/lunch/other']);
});

test('one-time ownership is reviewed, can exclude pruning, and stays out of the source profile', async () => {
  await saved('labels: []\n');
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
  });
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.setAuthoritative(['labels']);
  await apply.review();
  expect(apply.state.value).toMatchObject({
    kind: 'reviewed',
    plan: { authoritative: ['labels'], changes: [{ action: 'delete', target: 'legacy' }] },
  });
  expect(github.writes).toEqual([]);
  await apply.leaveOut('labels/legacy', true);
  expect(apply.counts.value.changes).toBe(0);
  await apply.leaveOut('labels/legacy', false);
  await apply.backToEdits();
  await apply.setAuthoritative([]);
  await apply.review();
  expect(apply.counts.value.changes).toBe(0);
  expect(await readFile(profile.file, 'utf8')).toBe('labels: []\n');
  expect(github.writes).toEqual([]);
});

test('a misspelled section is skipped with a note, and refuses full ownership, which would delete what it lists', async () => {
  await saved('lables: [{ name: legacy }]\nrepository: { has_wiki: false }\n');
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
  });
  const apply = new Apply(github, () => undefined);
  await apply.start('lunch/app', profile);
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_wiki']);
  expect(apply.state.value).toMatchObject({
    warnings: [{ text: `Skipped lables in web.yaml, a key Repotted doesn't know. Did you mean "labels"?` }],
  });

  await apply.backToEdits();
  await apply.setAuthoritative(['labels']);
  await apply.review();
  const state = apply.state.value;
  expect(state.kind === 'failed' ? state.message : '').toContain(
    `web.yaml has a key Repotted doesn't know: lables. Did you mean "labels"?`,
  );

  await apply.backToEdits();
  await apply.setAuthoritative([]);
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_wiki']);
});

test('saved ownership with no profile can be turned off for one apply, and on again', async () => {
  const apply = new Apply(new FakeGitHub(), () => undefined, undefined, {
    ...noAssignments,
    authoritativeOf: () => ['labels'],
  });
  await apply.startFromProfiles('lunch/app', []);
  expect(apply.state.value).toMatchObject({ fromProfile: false, offersOwnership: true, authoritative: ['labels'] });

  await apply.setAuthoritative([]);

  expect(apply.state.value).toMatchObject({ kind: 'editing', offersOwnership: true, authoritative: [] });
});

test('one-off edits are held, saved to the apply or not, until they are saved to the profile or the apply is left', async () => {
  await saved();
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.start('lunch/app', profile);
  expect(apply.holdsOneOffEdits.value).toBe(false);

  await apply.editor.value?.set(field('repository.has_issues'), false);
  expect(apply.holdsOneOffEdits.value).toBe(true);

  await apply.review();
  expect(apply.holdsOneOffEdits.value).toBe(true);

  await apply.backToEdits();
  await apply.saveToProfile();
  expect(apply.holdsOneOffEdits.value).toBe(false);

  await apply.editor.value?.set(field('repository.has_issues'), true);
  await apply.close();
  expect(apply.holdsOneOffEdits.value).toBe(false);
  expect(await namesIn('/apply')).toEqual([]);
});

test.each([
  'repository: { topics: [web] }',
  'custom_properties: { team: web }',
  'autolinks: [{ key_prefix: WEB-, url_template: "https://example.com/<num>" }]',
  'labels: [{ name: old, absent: true }]',
])('imported settings are one-off edits also where the editor has no setting for them: %s', async (text) => {
  const apply = new Apply(new FakeGitHub(), () => undefined);

  expect(await apply.startFromImport('lunch/app', 'web.yaml', text)).toEqual({ kind: 'started' });

  expect(apply.holdsOneOffEdits.value).toBe(true);
});

test("an apply's edit that turns off what the profile sets waits for a yes, and the review shows them skipped", async () => {
  await saved('actions:\n  enabled: true\n  allowed_actions: selected\n');
  const apply = new Apply(new FakeGitHub(), () => undefined);
  await apply.start('lunch/app', profile);
  const editor = apply.editor.value;
  const enabled = field('actions.enabled');

  await editor?.choose(enabled, false);
  const enabledRow = () =>
    editor?.sections.value
      .flatMap((section) => section.groups.flatMap((group) => group.rows))
      .find((row) => row.field === enabled);
  expect(enabledRow()?.choiceToConfirm?.turnsOff.map((field) => field.label)).toEqual(['Allowed actions']);
  await editor?.confirmChoice();
  expect(enabledRow()?.turnsOff.map((field) => field.label)).toEqual(['Allowed actions']);

  await apply.review();

  const state = apply.state.value;
  expect(state.kind === 'reviewed' ? state.skippedSettings.map((row) => row.key) : []).toEqual([
    'actions.allowed_actions',
  ]);
  expect(state.kind === 'reviewed' ? state.warnings : undefined).toEqual([]);
});

test('an imported file is applied once, as the edits of an apply with no profile, and nothing is saved', async () => {
  const github = new FakeGitHub();
  const apply = new Apply(github, () => undefined);

  const start = await apply.startFromImport(
    'lunch/app',
    'web.yaml',
    'repository: { has_wiki: false }\nlabels: [{ name: bug, color: d73a4a }, { name: later, draft: true }]\n',
  );

  expect(start).toEqual({ kind: 'started' });
  expect(apply.state.value).toMatchObject({ kind: 'editing', fromProfile: false, profileNames: [] });
  expect(apply.imported.value).toEqual({ file: 'web.yaml', leftOutDrafts: true });
  await apply.review();
  expect(rows(apply)).toEqual(['repository.has_wiki', 'new label']);
  await apply.apply();

  expect(writes(github)).toEqual(['PATCH /repos/lunch/app', 'POST /repos/lunch/app/labels']);
  expect(github.state.labels.map((label) => label.name)).toContain('bug');
  expect(github.state.labels.map((label) => label.name)).not.toContain('later');
  expect(await readdir('/profiles', { withFileTypes: true }).catch(() => [])).toEqual([]);
  expect(await namesIn('/apply')).toEqual([]);
});

test('an imported file that cannot be applied says why and starts no apply', async () => {
  const apply = new Apply(new FakeGitHub(), () => undefined);

  expect(problemOf(await apply.startFromImport('lunch/app', 'web.yaml', 'repository: { has_wiki: broken }\n'))).toMatch(
    /has_wiki/u,
  );
  expect(apply.state.value).toEqual({ kind: 'idle' });
  expect(apply.imported.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);

  expect(
    problemOf(await apply.startFromImport('lunch/app', 'web.yaml', 'references: { rulesets: [./main.yaml] }\n')),
  ).toMatch(/without carrying it/u);
  expect(apply.state.value).toEqual({ kind: 'idle' });
});

test('an import that another start overtakes says so, and leaves the later apply open', async () => {
  const apply = new Apply(new FakeGitHub(), () => undefined);

  const overtaken = apply.startFromImport('lunch/app', 'web.yaml', 'repository: { has_wiki: broken }\n');
  await apply.startWithoutProfile('lunch/app');

  expect(await overtaken).toEqual({ kind: 'overtaken' });
  expect(apply.state.value).toMatchObject({ kind: 'editing', repository: 'lunch/app' });
  expect(apply.imported.value).toBeUndefined();
  expect(await namesIn('/apply')).toHaveLength(1);
});

test('imported settings for another owner type say to change the edits, since no profile can be copied', async () => {
  const github = new FakeGitHub();
  github.state.ownerType = 'User';
  const apply = new Apply(github, () => undefined);

  await apply.startFromImport('lunch/app', 'org.yaml', 'owner_type: organization\nrepository: { has_wiki: false }\n');
  await apply.review();

  const state = apply.state.value;
  expect(state.kind === 'failed' ? state.message : `not failed: ${state.kind}`).toContain(
    'Use edits for personal accounts, or take out their owner_type.',
  );
});
