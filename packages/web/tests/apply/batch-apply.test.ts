import { signal } from '@preact/signals';
import { expect, test, vi } from 'vitest';

import { answered, FakeFleet, FakeGitHub, installedAccount } from '../../../core/tests/support/fake-github.js';
import { ApplyQueue } from '../../src/app/apply/apply-queue.js';
import { BatchApply } from '../../src/app/apply/batch-apply.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import { mkdir, readFile, rm, writeFile } from '../../src/engine/files.js';
import { namesIn, writes } from '../support/applies.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { field, row } from '../support/profile-editor.js';

const profile = { file: '/profiles/web.yaml', name: 'web', folder: '/profiles' };
const text = 'repository:\n  has_wiki: false\n  has_projects: false\n';

async function saved(content = text): Promise<void> {
  await mkdir('/profiles', { recursive: true });
  await writeFile(profile.file, content);
}

function fleet(...names: string[]): { github: FakeFleet; of: (name: string) => FakeGitHub } {
  const fakes = names.map((name) => new FakeGitHub({}, name));
  return {
    github: new FakeFleet(fakes),
    of: (name) => fakes.find((fake) => fake.fullName === name) ?? new FakeGitHub(),
  };
}

function statuses(batch: BatchApply): string[] {
  const state = batch.state.value;
  return state.kind === 'reviewed'
    ? state.members.map((member) => `${member.repository} ${member.status} ${member.changes}`)
    : [`not reviewed: ${state.kind}`];
}

function memberFile(batch: BatchApply, repository: string): string {
  const state = batch.state.value;
  const file =
    state.kind === 'reviewed' ? state.plan.plans.find((member) => member.repository === repository)?.file : undefined;
  if (file === undefined) {
    throw new Error('The repository has a reviewed apply.');
  }
  return file;
}

test('a batch reviews each repository, writes nothing until asked, and then writes each one', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api');
  of('lunch/api').state.repository['has_wiki'] = false;
  of('lunch/api').state.repository['has_projects'] = false;
  const confirm = vi.fn();
  const batch = new BatchApply(github, () => undefined, undefined, confirm);

  await batch.start(['lunch/app', 'lunch/api'], profile);

  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api in-line 0']);
  expect(batch.changes.value).toEqual([
    { key: 'repository.has_projects', label: 'Projects', repositories: ['lunch/app'] },
    { key: 'repository.has_wiki', label: 'Wiki', repositories: ['lunch/app'] },
  ]);
  expect(writes(of('lunch/app'))).toEqual([]);
  expect(await namesIn('/apply')).toHaveLength(1);

  await batch.apply();

  expect(batch.state.value).toMatchObject({
    kind: 'applied',
    left: 0,
    results: [
      { repository: 'lunch/app', finished: true, said: '1 change written.' },
      { repository: 'lunch/api', finished: true },
    ],
  });
  expect(writes(of('lunch/app'))).toEqual(['PATCH /repos/lunch/app']);
  expect(writes(of('lunch/api'))).toEqual([]);
  expect(of('lunch/app').state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(await namesIn('/apply')).toEqual([]);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(1);
});

test('a change left out everywhere, in one repository, or a repository left out, stays unwritten', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api', 'lunch/web');
  const confirm = vi.fn();
  const batch = new BatchApply(github, () => undefined, undefined, confirm);
  await batch.start(['lunch/app', 'lunch/api', 'lunch/web'], profile);

  await batch.everywhere('repository.has_wiki', true);
  await batch.leaveOut('lunch/api', 'repository.has_projects', true);
  await batch.leaveOutRepository('lunch/web', true);

  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api in-line 0', 'lunch/web left-out 0']);
  expect(batch.changes.value).toEqual([
    { key: 'repository.has_projects', label: 'Projects', repositories: ['lunch/app'] },
  ]);
  expect(batch.leftOut.value).toEqual(['repository.has_wiki', 'repository.has_projects']);
  expect(await readFile(profile.file, 'utf8')).toBe(text);

  await batch.apply();

  expect(of('lunch/app').state.repository).toMatchObject({ has_wiki: true, has_projects: false });
  expect(of('lunch/api').state.repository).toMatchObject({ has_wiki: true, has_projects: true });
  expect(writes(of('lunch/web'))).toEqual([]);
  // The one left out is still in the batch, to put back or discard.
  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 1 });
  expect(confirm).not.toHaveBeenCalled();

  await batch.reviewAgain();
  await batch.leaveOutRepository('lunch/web', false);
  await batch.everywhere('repository.has_wiki', false);
  expect(statuses(batch)).toEqual(['lunch/web changes 1']);
  await batch.apply();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(1);
});

test('leaving something out of a reviewed batch reads only the repositories it changes, and a review again reads all', async () => {
  await saved();
  const names = ['lunch/app', 'lunch/api', 'lunch/web'];
  const { github, of } = fleet(...names);
  const batch = new BatchApply(github, () => undefined);
  const reads = (name: string): number => of(name).calls.filter((call) => call.path.startsWith('/repos/')).length;
  const readDuring = async (work: Promise<void>, before = names.map(reads)): Promise<string[]> => {
    await work;
    return names.filter((name, index) => reads(name) !== before[index]);
  };
  of('lunch/web').fail('GET /repos/lunch/web', answered(502, 'Bad gateway'), 1);
  await batch.start(names, profile);
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1', 'lunch/web failed 0']);

  const leftOut = batch.leaveOut('lunch/api', 'repository.has_wiki', true);
  expect(await readDuring(leftOut)).toEqual(['lunch/api', 'lunch/web']);
  expect(await readDuring(batch.leaveOutRepository('lunch/web', true))).toEqual([]);
  expect(await readDuring(batch.leaveOutRepository('lunch/web', false))).toEqual(['lunch/web']);
  await batch.leaveOutRepository('lunch/web', true);
  expect(await readDuring(batch.remove('lunch/web'))).toEqual([]);
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1']);
  expect(await readDuring(batch.reviewAgain())).toEqual(['lunch/app', 'lunch/api']);

  await batch.apply();
  expect(of('lunch/app').state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(of('lunch/api').state.repository).toMatchObject({ has_wiki: true, has_projects: false });
});

test('a repository that changed on GitHub before another was left out is refused when it is applied', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app', 'lunch/api'], profile);
  of('lunch/app').state.repository['has_wiki'] = false;

  await batch.leaveOutRepository('lunch/api', true);
  await batch.apply();

  expect(batch.state.value).toMatchObject({ kind: 'applied', results: [{ repository: 'lunch/app', finished: false }] });
  expect(writes(of('lunch/app'))).toEqual([]);
});

test('a batch names every repository affected by a change once, including those that need access', async () => {
  await saved(`pages:
  build_type: workflow
  https_enforced: true
labels:
  - name: bug
    color: d73a4a
`);
  const { github, of } = fleet('lunch/app', 'lunch/api');
  of('lunch/app').state.account = installedAccount({
    administration: 'write',
    pages: 'write',
    issues: 'write',
  });
  const batch = new BatchApply(github, () => undefined);

  await batch.start(['lunch/app', 'lunch/api'], profile);

  expect(batch.changes.value).toEqual([
    { key: 'pages', label: 'GitHub Pages site', repositories: ['lunch/app', 'lunch/api'] },
    { key: 'labels/bug', label: 'Label: bug', repositories: ['lunch/app', 'lunch/api'] },
  ]);
  expect(batch.ready.value.map((member) => member.repository)).toEqual(['lunch/app']);
});

test('a repository that changed since the review, or that GitHub refuses, is not written and stays in the batch', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api', 'lunch/web');
  const confirm = vi.fn();
  const batch = new BatchApply(github, () => undefined, undefined, confirm);
  await batch.start(['lunch/app', 'lunch/api', 'lunch/web'], profile);

  of('lunch/app').state.repository['has_wiki'] = false;
  of('lunch/api').fail('PATCH /repos/lunch/api', answered(422, 'Validation Failed'), 1);
  await batch.apply();

  const state = batch.state.value;
  expect(state).toMatchObject({ kind: 'applied', left: 2 });
  const said =
    state.kind === 'applied' ? state.results.map((result) => `${result.repository} ${String(result.finished)}`) : [];
  // Those that didn't finish come first.
  expect(said).toEqual(['lunch/app false', 'lunch/api false', 'lunch/web true']);
  expect(writes(of('lunch/app'))).toEqual([]);
  expect(of('lunch/web').state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(confirm).not.toHaveBeenCalled();

  await batch.reviewAgain();
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1']);
});

test('how far an apply is counts the repositories its button does, and no other', async () => {
  await saved('labels:\n  - name: bug\n    color: d73a4a\n');
  const { github, of } = fleet('lunch/app', 'lunch/api', 'lunch/web', 'lunch/docs');
  of('lunch/app').state.account = installedAccount({ administration: 'write', issues: 'write' }, [
    'lunch/app',
    'lunch/web',
    'lunch/docs',
  ]);
  await github.request('POST', '/repos/lunch/docs/labels', { name: 'bug', color: 'd73a4a' });
  of('lunch/web').fail('POST /repos/lunch/web/labels', answered(422, 'Validation Failed'), 1);
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app', 'lunch/api', 'lunch/web', 'lunch/docs'], profile);
  expect(statuses(batch)).toEqual([
    'lunch/app changes 1',
    'lunch/api needs-access 1',
    'lunch/web changes 1',
    'lunch/docs in-line 0',
  ]);
  expect(batch.ready.value).toHaveLength(2);
  const shown = new Set<string>();
  batch.state.subscribe((state) => {
    if (state.kind === 'applying') {
      const { writes: isWriting, finished, total, checksTheRest } = state.progress;
      shown.add(
        `${isWriting ? 'writing' : 'checking'} ${finished} of ${total}${checksTheRest ? ', then the rest' : ''}`,
      );
    }
  });

  await batch.apply();

  expect([...shown]).toEqual(['writing 0 of 2', 'writing 1 of 2', 'writing 2 of 2, then the rest', 'writing 2 of 2']);
  const state = batch.state.value;
  expect(
    state.kind === 'applied' ? state.results.map((result) => `${result.repository} ${String(result.finished)}`) : [],
  ).toEqual(['lunch/api false', 'lunch/web false', 'lunch/app true', 'lunch/docs true']);
});

test('a repository that could not be compared is its own failure, and the rest are reviewed', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api');
  of('lunch/api').fail('GET /repos/lunch/api', answered(500, 'Server Error'));
  const batch = new BatchApply(github, () => undefined);

  await batch.start(['lunch/app', 'lunch/api'], profile);

  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api failed 0']);
  expect(batch.ready.value.map((member) => member.repository)).toEqual(['lunch/app']);
});

test('a batch that cannot start says why and leaves nothing behind', async () => {
  await saved('repository:\n  has_wiki: 5\n');
  const { github } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);

  await batch.start(['lunch/app'], profile);

  const state = batch.state.value;
  expect(state.kind === 'failed' ? state.message : '').toContain('web.yaml is not a valid profile');
  expect(await namesIn('/apply')).toEqual([]);
});

test('a repository GitHub would refuse a change in needs access, and is not written', async () => {
  await saved('labels:\n  - name: new label\n    color: ffffff\n');
  const app = new FakeGitHub({ account: installedAccount({ administration: 'write' }) });
  const batch = new BatchApply(new FakeFleet([app]), () => undefined);

  await batch.start(['lunch/app'], profile);

  expect(statuses(batch)).toEqual(['lunch/app needs-access 1']);
  await batch.apply();
  expect(batch.state.value).toMatchObject({ kind: 'reviewed' });
  expect(writes(app)).toEqual([]);
});

test('a sign-in lost while writing signs out once and tries no other repository, and a batch that ended has nothing to review again', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api');
  let signedOut = 0;
  const batch = new BatchApply(github, () => {
    signedOut += 1;
  });
  await batch.start(['lunch/app', 'lunch/api'], profile);
  of('lunch/app').fail('PATCH /repos/lunch/app', answered(401, 'Bad credentials'), 1);

  await batch.apply();

  expect(signedOut).toBe(1);
  expect(writes(of('lunch/api'))).toEqual([]);
  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 2 });
  await batch.reviewAgain();
  await batch.apply();
  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
  expect(batch.canReviewAgain.value).toBe(false);
  await batch.reviewAgain();
  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
});

test('a repository whose apply cannot be read is named, and can be removed', async () => {
  await saved();
  const { github } = fleet('lunch/app', 'lunch/api', 'lunch/web');
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app', 'lunch/api', 'lunch/web'], profile);
  await rm(memberFile(batch, 'lunch/app'));
  await writeFile(memberFile(batch, 'lunch/api'), 'not: [a staged apply');

  await batch.everywhere('repository.has_wiki', true);

  const state = batch.state.value;
  expect(state.kind === 'reviewed' ? state.refused.map((item) => item.split(':')[0]) : []).toEqual([
    'lunch/app',
    'lunch/api',
  ]);

  await batch.remove('lunch/app');
  expect(statuses(batch)).toEqual(['lunch/web changes 1', 'lunch/api left-out 0']);
});

test('nothing is applied from a batch that is being discarded', async () => {
  await saved();
  const { github, of } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app'], profile);

  const discarding = batch.close();
  await batch.apply();
  await discarding;

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(writes(of('lunch/app'))).toEqual([]);
});

test('a late review changes nothing, and a batch started while one writes takes the page', async () => {
  await saved();
  const app = new GitHubWithHeldRequests({}, 'lunch/app');
  const api = new FakeGitHub({}, 'lunch/api');
  const batch = new BatchApply(new FakeFleet([api, app]), () => undefined);
  await batch.start(['lunch/app', 'lunch/api'], profile);

  app.hold();
  const late = batch.reviewAgain();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await batch.close();
  const restarted = batch.start(['lunch/app', 'lunch/api'], profile);
  await app.release();
  await Promise.all([late, restarted]);
  await batch.everywhere('repository.has_wiki', true);
  expect(batch.leftOut.value).toEqual(['repository.has_wiki']);

  app.hold();
  const writing = batch.apply();
  // Leaving the page changes nothing while the batch is queued.
  await batch.close();
  expect(batch.state.value).toMatchObject({ kind: 'applying' });

  await batch.start(['lunch/api'], profile);
  expect(batch.state.value).toMatchObject({ kind: 'reviewed' });
  await app.release();
  await writing;

  // The first batch was written whole, and its outcome doesn't reach the page that moved on.
  expect(batch.state.value).toMatchObject({ kind: 'reviewed' });
  expect(batch.members.value.map((member) => member.repository)).toEqual(['lunch/api']);
  // What was left out everywhere was written nowhere.
  expect(app.state.repository).toMatchObject({ has_wiki: true, has_projects: false });
  expect(api.state.repository).toMatchObject({ has_wiki: true, has_projects: false });
});

test('a batch that moves on leaves the queue to say which repositories failed and which were written', async () => {
  await saved();
  const api = new FakeGitHub({}, 'lunch/api');
  const app = new GitHubWithHeldRequests({}, 'lunch/app');
  const web = new FakeGitHub({}, 'lunch/web');
  api.fail('PATCH /repos/lunch/api', answered(422, 'Validation Failed'), 1);
  const github = new FakeFleet([api, app, web]);
  const confirmed: number[] = [];
  const queue = new ApplyQueue({
    github,
    account: 'trae',
    onSignedOut: () => undefined,
    assignments: noAssignments,
    now: Date.now,
    filesKept: () => Promise.resolve(),
    assignmentsLoaded: Promise.resolve(),
    profilesMoved: () => Promise.resolve(),
    hasUnsavedRecords: signal(false),
    onApplied: (repositories) => confirmed.push(repositories),
  });
  const queued = (): string[] => queue.applies.value.map((apply) => `${apply.repository} ${apply.status}`);
  const batch = new BatchApply(github, () => undefined, undefined, undefined, queue);
  await batch.start(['lunch/api', 'lunch/app'], profile);

  app.hold();
  const writing = batch.apply();
  await vi.waitFor(() => {
    expect(queue.progress.value?.current?.repository).toBe('lunch/app');
  });
  // The failure is the batch's to say while its page waits.
  expect(queued()).toEqual(['lunch/app writing']);

  await batch.start(['lunch/web'], profile);
  expect(queued()).toEqual(['lunch/api failed', 'lunch/app writing']);
  await app.release();
  await writing;

  expect(queued()).toEqual(['lunch/api failed']);
  expect(confirmed).toEqual([1]);
  expect(statuses(batch)).toEqual(['lunch/web changes 1']);
  expect(await namesIn('/apply')).toHaveLength(1);
});

test('leaving discards the batch and its exclusions, so another batch starts fresh', async () => {
  await saved();
  const { github, of } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app', 'lunch/api'], profile);
  await batch.everywhere('repository.has_wiki', true);
  await batch.leaveOutRepository('lunch/api', true);

  await batch.close();

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(await namesIn('/apply')).toEqual([]);
  expect(writes(of('lunch/app'))).toEqual([]);
  expect(writes(of('lunch/api'))).toEqual([]);
  await batch.start(['lunch/app', 'lunch/api'], profile);
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1']);
  expect(batch.leftOut.value).toEqual([]);
});

test('leaving while a batch starts cleans up even when its files are created later', async () => {
  await saved();
  const { github, of } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);
  const starting = batch.start(['lunch/app'], profile);
  await batch.close();
  await starting;

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(await namesIn('/apply')).toEqual([]);
  expect(writes(of('lunch/app'))).toEqual([]);
});

function oneOffRows(batch: BatchApply): string[] {
  return batch.members.value.map(
    (member) =>
      `${member.repository}: ${member.sections
        .flatMap((section) => section.rows.map((row) => `${row.key}${row.oneOff === true ? ' (one-off)' : ''}`))
        .join(', ')}`,
  );
}

test('a batch that changes settings once gives every repository the same edits and writes only them', async () => {
  const { github, of } = fleet('lunch/app', 'lunch/api');
  of('lunch/api').state.repository['has_wiki'] = false;
  const batch = new BatchApply(github, () => undefined);

  await batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  expect(batch.state.value).toEqual({ kind: 'editing', profileName: '', repositories: ['lunch/app', 'lunch/api'] });
  await batch.editor.value?.set(field('repository.has_wiki'), false);
  await batch.editor.value?.set(field('repository.has_projects'), false);
  await batch.review();

  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1']);
  expect(oneOffRows(batch)).toEqual([
    'lunch/app: repository.has_projects (one-off), repository.has_wiki (one-off)',
    'lunch/api: repository.has_projects (one-off)',
  ]);
  expect(writes(of('lunch/app'))).toEqual([]);

  await batch.apply();

  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
  expect(batch.editor.value).toBeUndefined();
  expect(of('lunch/app').state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(of('lunch/api').state.repository).toMatchObject({ has_wiki: false, has_projects: false });
  expect(await namesIn('/apply')).toEqual([]);
});

test('a batch offers what only organizations have unless every repository is a personal one', async () => {
  const { github } = fleet('trae/site', 'trae/dotfiles', 'lunch/app');
  const batch = new BatchApply(github, () => undefined);
  batch.tellOwnerTypesBy((repository) => (repository.startsWith('trae/') ? 'user' : 'organization'));
  const offersForking = (): boolean => row(batch.editor.value, 'repository.allow_forking') !== undefined;

  await batch.startWithoutProfile(['trae/site', 'trae/dotfiles']);
  expect(offersForking()).toBe(false);
  await batch.editor.value?.set(field('repository.has_wiki'), false);
  await batch.review();
  await batch.backToEdits();
  expect(batch.state.value).toMatchObject({ kind: 'editing' });
  expect(offersForking()).toBe(false);

  await batch.startWithoutProfile(['trae/site', 'lunch/app']);
  expect(offersForking()).toBe(true);
});

test('going back to the edits and changing them replaces what every repository gets', async () => {
  const { github, of } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  await batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  await batch.editor.value?.set(field('repository.has_wiki'), false);
  await batch.review();
  expect(batch.canEdit.value).toBe(true);

  await batch.backToEdits();
  expect(batch.state.value).toMatchObject({ kind: 'editing', repositories: ['lunch/app', 'lunch/api'] });
  await batch.editor.value?.set(field('repository.has_wiki'), undefined);
  await batch.editor.value?.set(field('repository.has_issues'), false);
  await batch.review();

  expect(oneOffRows(batch)).toEqual([
    'lunch/app: repository.has_issues (one-off)',
    'lunch/api: repository.has_issues (one-off)',
  ]);
  await batch.apply();
  expect(of('lunch/app').state.repository).toMatchObject({ has_wiki: true, has_issues: false });
});

test('an edit that is not valid keeps the batch on its edits, and leaving discards edits and batch alike', async () => {
  const { github } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  await batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  const editor = batch.editor.value;
  await editor?.type(field('repository.default_branch'), 'main dev');
  expect(editor?.canSave.value).toBe(false);

  await batch.review();
  expect(batch.state.value).toMatchObject({ kind: 'editing' });

  await batch.close();
  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(batch.editor.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
});

test('a batch of a profile has no edits to go back to', async () => {
  await saved();
  const { github } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);
  await batch.start(['lunch/app'], profile);

  expect(batch.canEdit.value).toBe(false);
  await batch.backToEdits();
  expect(batch.state.value).toMatchObject({ kind: 'reviewed' });
});

test('a repository that refuses the edits is named and left out, so it is not applied with others', async () => {
  const { github, of } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  await batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  await batch.editor.value?.set(field('repository.has_wiki'), false);
  await batch.review();
  const api = memberFile(batch, 'lunch/api');
  await batch.backToEdits();
  await writeFile(api, 'not: [a staged apply');
  await batch.editor.value?.set(field('repository.has_issues'), false);

  await batch.review();

  const state = batch.state.value;
  expect(state.kind === 'reviewed' ? state.refused.map((item) => item.split(':')[0]) : []).toEqual(['lunch/api']);
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api left-out 0']);
  await batch.apply();
  expect(writes(of('lunch/api'))).toEqual([]);
});

test('removing the last repository ends the batch and its edits', async () => {
  const { github } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);
  await batch.startWithoutProfile(['lunch/app']);
  await batch.review();
  await batch.leaveOutRepository('lunch/app', true);

  await batch.remove('lunch/app');

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(batch.editor.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
});

test('leaving while a batch that changes settings once starts leaves no editor or files behind', async () => {
  const { github } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);
  const starting = batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  await batch.close();
  await starting;

  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(batch.editor.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
});

test("a batch holds its one-off edits through the review, and lets go of them once they're written or left", async () => {
  const { github } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);

  await batch.startWithoutProfile(['lunch/app', 'lunch/api']);
  expect(batch.holdsOneOffEdits.value).toBe(false);
  await batch.editor.value?.set(field('repository.has_wiki'), false);
  expect(batch.holdsOneOffEdits.value).toBe(true);
  await batch.review();
  expect(batch.holdsOneOffEdits.value).toBe(true);

  await batch.apply();
  expect(batch.holdsOneOffEdits.value).toBe(false);
});

test('an imported file is the edits every repository of a one-time batch gets', async () => {
  const { github, of } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);

  const start = await batch.startFromImport(
    ['lunch/app', 'lunch/api'],
    'production.yaml',
    'kind: environment\nenvironments: [{ name: production, wait_timer: 15 }]\n',
  );

  expect(start).toEqual({ kind: 'started' });
  expect(batch.state.value).toMatchObject({ kind: 'editing', repositories: ['lunch/app', 'lunch/api'] });
  expect(batch.imported.value).toEqual({ file: 'production.yaml', leftOutDrafts: false });
  await batch.review();
  expect(statuses(batch)).toEqual(['lunch/app changes 1', 'lunch/api changes 1']);
  await batch.apply();

  expect(batch.state.value).toMatchObject({ kind: 'applied', left: 0 });
  expect(of('lunch/app').state.environments.map((environment) => environment.name)).toEqual(['production']);
  expect(of('lunch/api').state.environments.map((environment) => environment.name)).toEqual(['production']);
  expect(batch.imported.value).toBeUndefined();
  expect(await namesIn('/apply')).toEqual([]);
});

test('an imported file a one-time batch cannot apply says why and starts no batch', async () => {
  const { github } = fleet('lunch/app');
  const batch = new BatchApply(github, () => undefined);

  const start = await batch.startFromImport(
    ['lunch/app'],
    'broken.yaml',
    'environments: [{ name: production, wait_timer: soon }]\n',
  );
  expect(start.kind === 'refused' ? start.problem : `not refused: ${start.kind}`).toMatch(/wait_timer/u);
  expect(batch.state.value).toEqual({ kind: 'idle' });
  expect(await namesIn('/apply')).toEqual([]);
});

test('an import into a batch that another start overtakes says so, and leaves the later batch open', async () => {
  const { github } = fleet('lunch/app', 'lunch/api');
  const batch = new BatchApply(github, () => undefined);

  const overtaken = batch.startFromImport(
    ['lunch/app'],
    'broken.yaml',
    'environments: [{ name: production, wait_timer: soon }]\n',
  );
  const later = batch.startWithoutProfile(['lunch/api']);

  expect(await overtaken).toEqual({ kind: 'overtaken' });
  await later;
  expect(batch.state.value).toMatchObject({ kind: 'editing', repositories: ['lunch/api'] });
});
