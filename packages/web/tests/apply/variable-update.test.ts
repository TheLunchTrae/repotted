import { type Signal, signal } from '@preact/signals';
import { createPlan, type GitHub, listProfiles, parseRepo } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import {
  answered,
  everyPermission,
  FakeFleet,
  FakeGitHub,
  installedAccount,
  liveEnvironment,
} from '../../../core/tests/support/fake-github.js';
import { ApplyQueue } from '../../src/app/apply/apply-queue.js';
import { VariableUpdate } from '../../src/app/apply/variable-update.js';
import type { Confirmation } from '../../src/app/notifications.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import type { ProfileListing } from '../../src/app/profiles/profiles.js';
import { ApplyAfterSave } from '../../src/app/repositories/apply-after-save.js';
import { profileVersion, RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { writeFile } from '../../src/engine/files.js';
import { namesIn, writes } from '../support/applies.js';
import { GitHubWithHeldRequests } from '../support/held-github.js';
import { store } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const folder = '/profiles';
const team = 'definitions/variable/TEAM.yaml';
const publish = 'definitions/environment/publish.yaml';

function variable(value: string, name = 'TEAM'): string {
  return `kind: variable\nvariables: [{ name: ${name}, value: ${value} }]\n`;
}

const linkedEnvironment =
  'kind: environment\nenvironments: [{ name: publish, wait_timer: 5, references: { variables: [../variable/TEAM.yaml] } }]\n';
const texts = {
  [team]: variable('old'),
  [publish]: linkedEnvironment,
  'apps.yaml': `references: { environments: [${publish}] }\n`,
};

function app(state: ConstructorParameters<typeof FakeGitHub>[0] = {}, name = 'lunch/app'): FakeGitHub {
  return new FakeGitHub(state, name);
}

function withTeam(value: string) {
  return { variables: [{ name: 'TEAM', value }] };
}

function publishWith(value: string) {
  return liveEnvironment('publish', { wait_timer: 5, ...withTeam(value) });
}

async function open(
  fakes: readonly FakeGitHub[],
  start: {
    readonly folders?: unknown;
    readonly repositories?: Readonly<Record<string, object>>;
    readonly archived?: readonly string[];
    readonly hidden?: readonly string[];
    readonly onceListed?: Promise<'listed' | 'failed'>;
  },
  more: Readonly<Record<string, string>> = {},
) {
  await writeFiles({ ...texts, ...more }, folder);
  const listings: Signal<readonly ProfileListing[]> = signal(await listProfiles(folder));
  const preferences = store({
    [repositoryFoldersKey]: start.folders,
    [repositoryProfilesKey]: start.repositories,
  });
  const assignments = new RepositoryProfiles(preferences, { listings, listed: signal(true), folder: signal(folder) });
  await assignments.check();
  const said: Confirmation[] = [];
  const applied: number[] = [];
  const signedOut = vi.fn();
  const fleet = new FakeFleet(fakes);
  const queueOn = (github: GitHub): ApplyQueue =>
    new ApplyQueue({
      github,
      account: 'trae',
      onSignedOut: signedOut,
      assignments,
      now: Date.now,
      filesKept: () => Promise.resolve(),
      assignmentsLoaded: Promise.resolve(),
      profilesMoved: () => Promise.resolve(),
      hasUnsavedRecords: signal(false),
      onApplied: (repositories) => applied.push(repositories),
    });
  const queue = queueOn(fleet);
  const update = new VariableUpdate(fleet, signedOut, assignments, queue);
  const opened: Promise<void>[] = [];
  const applyAfterSave = new ApplyAfterSave(assignments, preferences, {
    onceRepositoriesListed: async () => {
      const listed = fakes.map(({ fullName }) => ({
        full_name: fullName,
        archived: start.archived?.includes(fullName) === true,
      }));
      const isHidden = ({ full_name: name }: { readonly full_name: string }): boolean =>
        start.hidden?.includes(name) === true;
      return (await start.onceListed) === 'failed'
        ? undefined
        : { inView: listed.filter((item) => !isHidden(item)), hidden: listed.filter(isHidden) };
    },
    canAsk: () => true,
    say: (confirmation) => said.push(confirmation),
    askWhereToUpdate: (saved) => opened.push(update.open(saved)),
  });
  const write = async (name: string, text: string): Promise<void> => {
    await writeFile(`${folder}/${name}`, text);
    listings.value = await listProfiles(folder);
  };
  return {
    applied,
    applyAfterSave,
    assignments,
    queue,
    queueOn,
    said,
    signedOut,
    update,
    write,
    markApplied: async () => {
      for (const { fullName } of fakes) {
        await assignments.recordApplied(
          fullName,
          await Promise.all(
            assignments.profilesOf(fullName).map(async (profile) => ({
              profile,
              version: await profileVersion(`${folder}/${profile}`),
            })),
          ),
          assignments.authoritativeOf(fullName),
        );
      }
    },
    save: async (text: string, name = team) => {
      const before = await applyAfterSave.readBeforeSave(`${folder}/${name}`);
      await write(name, text);
      await applyAfterSave.offerApply('TEAM', before);
      await Promise.all(opened);
      await assignments.check();
    },
    rows: () =>
      update.placesToUpdate.value.map(({ id, repository, environment, broughtBy, valueOnGitHub }) => ({
        place: environment === undefined ? repository : `${repository} ${environment}`,
        broughtBy,
        now: valueOnGitHub,
        selected: update.selected.value.has(id),
      })),
    finished: () =>
      vi.waitFor(() => {
        expect(queue.running.value).toBe(false);
        expect(queue.applies.value.filter(({ status }) => status === 'waiting' || status === 'writing')).toEqual([]);
      }),
  };
}

const assignedTeam = { repositories: { 'lunch/app': { profiles: [team] } } };

test('each place the variable reaches is listed with GitHub’s value, and only the selected ones are written', async () => {
  const folderApp = app(withTeam('old'));
  const both = app({ ...withTeam('old'), environments: [publishWith('by hand')] }, 'lunch/both');
  const missing = app({}, 'lunch/missing');
  const { applied, assignments, finished, markApplied, queue, rows, save, update } = await open(
    [folderApp, both, missing],
    {
      folders: [{ name: 'iOS Apps', repositories: ['lunch/app'], profiles: [team] }],
      repositories: {
        'lunch/app': { profiles: [] },
        'lunch/both': { profiles: ['linked.yaml', 'apps.yaml'] },
        'lunch/missing': { profiles: [team] },
      },
    },
    { 'linked.yaml': `references: { variables: [${team}] }\n` },
  );
  await markApplied();

  await save(variable('new'));

  expect(rows()).toEqual([
    { place: 'lunch/app', broughtBy: 'folder iOS Apps', now: 'old', selected: true },
    { place: 'lunch/both', broughtBy: 'profile linked', now: 'old', selected: true },
    { place: 'lunch/both publish', broughtBy: 'profile apps', now: 'by hand', selected: false },
    { place: 'lunch/missing', broughtBy: undefined, now: undefined, selected: false },
  ]);
  expect(update.repositoriesSelected.value).toBe(2);
  expect([folderApp, both, missing].flatMap(writes)).toEqual([]);
  expect(await namesIn('/apply')).toEqual([]);

  update.select('lunch/missing/', true);
  update.update();
  expect(queue.applies.value.map(({ profileName, changes }) => `${profileName} ${changes}`)).toEqual([
    'TEAM 1',
    'TEAM 1',
    'TEAM 1',
  ]);
  await finished();

  const patch = { method: 'PATCH', body: { value: 'new' } };
  expect(folderApp.writes).toEqual([{ ...patch, path: '/repos/lunch/app/actions/variables/TEAM' }]);
  expect(both.writes).toEqual([{ ...patch, path: '/repos/lunch/both/actions/variables/TEAM' }]);
  expect(missing.writes).toEqual([
    { method: 'POST', path: '/repos/lunch/missing/actions/variables', body: { name: 'TEAM', value: 'new' } },
  ]);
  expect(applied).toEqual([3]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(assignments.status('lunch/missing')).toEqual({ kind: 'current' });
  expect(assignments.status('lunch/both')).toMatchObject({ kind: 'changed', changed: ['linked.yaml', 'apps.yaml'] });
});

test('one apply writes the variable of a repository and of its environment, and leaves the rest of both', async () => {
  const fake = app({
    ...withTeam('old'),
    environments: [{ ...publishWith('old'), wait_timer: 30 }, liveEnvironment('beta', withTeam('old'))],
  });
  const { assignments, finished, markApplied, save, update } = await open(
    [fake],
    { repositories: { 'lunch/app': { profiles: ['apps.yaml', 'beta.yaml', team], authoritative: ['variables'] } } },
    { 'beta.yaml': `environments: [{ name: beta, references: { variables: [${team}] } }]\n` },
  );
  fake.state.variables.push({ name: 'UNLISTED', value: 'stays' });
  await markApplied();

  await save(variable('new'));
  update.update();
  await finished();

  expect(writes(fake)).toEqual([
    'PATCH /repos/lunch/app/environments/beta/variables/TEAM',
    'PATCH /repos/lunch/app/environments/publish/variables/TEAM',
    'PATCH /repos/lunch/app/actions/variables/TEAM',
  ]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test('where another value wins there is nothing to select, and where GitHub has the new value the repository is up to date', async () => {
  const typedInEnvironment =
    'environments: [{ name: publish, references: { variables: [definitions/variable/TEAM.yaml] }, variables: [{ name: TEAM, value: typed }] }]\n';
  const inLine = app(withTeam('new'), 'lunch/in-line');
  const { assignments, markApplied, save, rows, update } = await open(
    [app(withTeam('mine')), app(withTeam('later'), 'lunch/later'), app({}, 'lunch/typed'), inLine],
    {
      repositories: {
        'lunch/app': { profiles: [team] },
        'lunch/later': { profiles: [team, 'later.yaml'] },
        'lunch/typed': { profiles: ['typed.yaml'] },
        'lunch/in-line': { profiles: [team] },
      },
    },
    {
      'repositories/lunch/app.yaml':
        'kind: repository\napply_to: lunch/app\nvariables: [{ name: team, value: mine }]\n',
      'later.yaml': 'variables: [{ name: TEAM, value: later }]\n',
      'typed.yaml': typedInEnvironment,
    },
  );
  await markApplied();

  await save(variable('new'));

  expect(rows()).toEqual([]);
  expect(update.state.value?.variable.overridden).toEqual([
    { repository: 'lunch/app', environment: undefined, from: undefined, effect: 'gives-another-value' },
    { repository: 'lunch/later', environment: undefined, from: 'later', effect: 'gives-another-value' },
    { repository: 'lunch/typed', environment: 'publish', from: 'typed', effect: 'gives-another-value' },
  ]);
  expect(update.placesUpToDate.value).toMatchObject([{ repository: 'lunch/in-line', environment: undefined }]);
  expect(
    ['lunch/app', 'lunch/later', 'lunch/typed', 'lunch/in-line'].map((name) => assignments.status(name).kind),
  ).toEqual(['current', 'current', 'current', 'current']);
  expect(writes(inLine)).toEqual([]);
});

test('a new value that reaches no place says which value wins instead of asking', async () => {
  const { said, save, update } = await open(
    [app()],
    { repositories: { 'lunch/app': { profiles: ['typed.yaml'] } } },
    { 'typed.yaml': `references: { variables: [${team}] }\nvariables: [{ name: TEAM, value: typed }]\n` },
  );

  await save(variable('new'));

  expect(update.state.value).toBeUndefined();
  expect(said).toEqual([
    { message: "TEAM saved. There's nothing new to apply.", detail: 'lunch/app gets “TEAM” from typed.' },
  ]);
});

test('a repository that uses a missing file beside the variable is named, since what it gets is not known', async () => {
  const { rows, save, update } = await open(
    [app(withTeam('old')), app(withTeam('old'), 'lunch/broken'), app({}, 'lunch/other')],
    {
      repositories: {
        'lunch/app': { profiles: [team] },
        'lunch/broken': { profiles: [team, 'gone.yaml'] },
        'lunch/other': { profiles: ['gone.yaml'] },
      },
    },
  );

  await save(variable('new'));

  expect(rows().map(({ place }) => place)).toEqual(['lunch/app']);
  expect(update.state.value?.variable.unknown).toEqual(['lunch/broken']);
});

test('an environment GitHub does not have needs a review, and keeps its repository as changed', async () => {
  const fake = app(withTeam('old'));
  const { assignments, finished, markApplied, rows, save, update } = await open([fake], {
    repositories: { 'lunch/app': { profiles: ['apps.yaml', team] } },
  });
  await markApplied();

  await save(variable('new'));

  expect(rows().map(({ place }) => place)).toEqual(['lunch/app']);
  expect(update.placesNeedingReview.value).toMatchObject([{ repository: 'lunch/app', environment: 'publish' }]);

  update.update();
  await finished();
  expect(writes(fake)).toEqual(['PATCH /repos/lunch/app/actions/variables/TEAM']);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed' });
});

test('a place that cannot be read or written is listed with why, and never written', async () => {
  const { actions_variables: _variables, environments: _environments, ...others } = everyPermission;
  const lacking = app({
    ...withTeam('old'),
    environments: [publishWith('old')],
    account: installedAccount(others, ['lunch/app']),
  });
  lacking.fail(/variables/u, answered(403, 'Resource not accessible by integration'));
  const gone = app({}, 'lunch/gone').fail(/./u, answered(404, 'Not Found'));
  const { queue, rows, save, update } = await open([lacking, gone], {
    repositories: {
      'lunch/app': { profiles: ['apps.yaml', team] },
      'lunch/gone': { profiles: [team] },
    },
  });

  await save(variable('new'));

  expect(rows().map(({ selected }) => selected)).toEqual([false, false, false]);
  expect(update.placesToUpdate.value.map(({ problem }) => problem)).toEqual([
    "The Repotted App doesn't have the Variables permission here.",
    "The Repotted App doesn't have the Environments permission here.",
    "Couldn't read it from GitHub: Not Found",
  ]);
  update.update();
  expect(queue.applies.value).toEqual([]);
});

test('a repository the account does not administer shows the values it cannot change', async () => {
  const viewer = { admin: false, maintain: false, push: true, triage: true, pull: true };
  const { rows, save, update } = await open([app({ ...withTeam('old'), viewer })], assignedTeam);

  await save(variable('new'));

  expect(rows()).toEqual([{ place: 'lunch/app', broughtBy: undefined, now: 'old', selected: false }]);
  expect(update.placesToUpdate.value[0]?.problem).toBe('Needs admin on this repository');
});

test('a value that changes on GitHub after it was read is not overwritten, and the queue says so', async () => {
  const [changed, other] = [app(withTeam('old')), app(withTeam('old'), 'lunch/other')];
  const { assignments, finished, markApplied, queue, save, update } = await open([changed, other], {
    repositories: { 'lunch/app': { profiles: [team] }, 'lunch/other': { profiles: [team] } },
  });
  await markApplied();
  await save(variable('new'));

  changed.state.variables = [{ name: 'TEAM', value: 'by hand' }];
  update.update();
  await finished();

  expect(writes(changed)).toEqual([]);
  expect(writes(other)).toEqual(['PATCH /repos/lunch/other/actions/variables/TEAM']);
  expect(queue.applies.value).toMatchObject([{ repository: 'lunch/app', status: 'stale' }]);
  expect(queue.applies.value[0]?.message).toContain('nothing was written');
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed' });
  expect(assignments.status('lunch/other')).toEqual({ kind: 'current' });
});

test('an update cut off by a closed tab carries on with its reviewed value, and records it', async () => {
  const fake = new GitHubWithHeldRequests(withTeam('old'));
  const { assignments, markApplied, queue, queueOn, save, update } = await open([fake], {
    repositories: { 'lunch/app': { profiles: [team], authoritative: ['labels'] } },
  });
  await markApplied();
  await save(variable('new'));
  fake.hold();
  update.update();
  await vi.waitFor(async () => {
    expect(await namesIn('/queue')).toHaveLength(1);
    expect(queue.applies.value[0]?.status).toBe('writing');
  });

  const reopened = queueOn({
    request: (method, path, body) => FakeGitHub.prototype.request.call(fake, method, path, body),
  });
  await reopened.load();
  await vi.waitFor(() => {
    expect(reopened.running.value).toBe(false);
  });

  expect(writes(fake)).toEqual(['PATCH /repos/lunch/app/actions/variables/TEAM']);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
  expect(await namesIn('/queue')).toEqual([]);
});

test('a value corrected after Not now starts selected over the one last applied, and brings the repository up to date', async () => {
  const { assignments, finished, markApplied, rows, save, update } = await open([app(withTeam('old'))], assignedTeam);
  await markApplied();
  await save(variable('typo'));
  update.close();

  await save(variable('new'));

  expect(rows()).toEqual([{ place: 'lunch/app', broughtBy: undefined, now: 'old', selected: true }]);
  update.update();
  await finished();
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test('a repository with something else still to apply keeps showing it after its update', async () => {
  const fake = app(withTeam('old'));
  const { assignments, finished, markApplied, save, update, write } = await open(
    [fake],
    { repositories: { 'lunch/app': { profiles: ['base.yaml', team] } } },
    { 'base.yaml': 'repository: { has_wiki: true }\n' },
  );
  await markApplied();
  await write('base.yaml', 'repository: { has_wiki: false }\n');

  await save(variable('new'));
  update.update();
  await finished();

  expect(writes(fake)).toEqual(['PATCH /repos/lunch/app/actions/variables/TEAM']);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', changed: ['base.yaml', team] });
});

test('what is recorded is the version that was written, not one saved while it waited', async () => {
  const fake = app(withTeam('old'));
  const { assignments, finished, markApplied, save, update, write } = await open([fake], assignedTeam);
  await markApplied();
  await save(variable('new'));
  const written = await profileVersion(`${folder}/${team}`);

  await write(team, variable('newer'));
  update.update();
  await finished();
  await assignments.check();

  expect(fake.state.variables).toEqual([{ name: 'TEAM', value: 'new' }]);
  expect(assignments.assignment('lunch/app')?.applied).toEqual([{ profile: team, version: written }]);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed', changed: [team] });
});

test('a repository whose profiles are assigned anew before the write gets nothing written', async () => {
  const fake = app(withTeam('old'));
  const { assignments, finished, markApplied, queue, save, update } = await open([fake], assignedTeam);
  await markApplied();
  await save(variable('new'));

  await assignments.setVariables('lunch/app', []);
  update.update();
  await finished();

  expect(writes(fake)).toEqual([]);
  expect(queue.applies.value[0]?.message).toContain('assignment changed since review');
});

test('a refused sign-in goes to the sign-in page, and a question closed while it reads stays closed', async () => {
  const signedOut = app().fail(/./u, answered(401, 'Bad credentials'));
  const refused = await open([signedOut], assignedTeam);
  await refused.save(variable('new'));
  expect(refused.signedOut).toHaveBeenCalledOnce();

  const slow = new GitHubWithHeldRequests(withTeam('old'));
  const { save, update } = await open([slow], assignedTeam);
  slow.hold();
  const saving = save(variable('new'));
  await vi.waitFor(() => {
    expect(update.state.value?.kind).toBe('reading');
  });
  update.close();
  await slow.release();
  await saving;
  expect(update.state.value).toBeUndefined();
});

test.each([
  ['its name', variable('new', 'TEAM_ID')],
  ['who it is for', `owner_type: organization\n${variable('new')}`],
  ['whether it is there at all', 'kind: variable\nvariables: [{ name: TEAM, absent: true }]\n'],
])('a save that changes %s offers the full review', async (_what, text) => {
  const { applyAfterSave, save, update } = await open([app(withTeam('old'))], assignedTeam);

  await save(text);

  expect(update.state.value).toBeUndefined();
  expect(applyAfterSave.offer.value?.repositories).toEqual([{ name: 'lunch/app', folder: undefined }]);
});

const otherVariable = 'definitions/variable/OTHER.yaml';
const teamAndOther = {
  start: { repositories: { 'lunch/app': { profiles: [team, otherVariable] } } },
  files: { [otherVariable]: variable('old', 'OTHER') },
  live: () => ({
    variables: [
      { name: 'TEAM', value: 'old' },
      { name: 'OTHER', value: 'old' },
    ],
  }),
};

test('a value saved again while the first is being written waits for that write, and then replaces it', async () => {
  const fake = new GitHubWithHeldRequests(withTeam('old'));
  const { assignments, finished, markApplied, rows, save, update } = await open([fake], assignedTeam);
  await markApplied();
  await save(variable('first'));
  fake.hold();
  update.update();
  update.close();

  const savingAgain = save(variable('second'));
  await vi.waitFor(() => {
    expect(update.state.value?.kind).toBe('waiting');
  });
  await fake.release();
  await savingAgain;

  expect(rows()).toEqual([{ place: 'lunch/app', broughtBy: undefined, now: 'first', selected: true }]);
  update.update();
  await finished();
  expect(fake.state.variables).toEqual([{ name: 'TEAM', value: 'second' }]);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test('two variables saved one after the other leave their repository up to date, whichever write is still under way', async () => {
  const fake = new GitHubWithHeldRequests(teamAndOther.live());
  const { assignments, finished, markApplied, save, update } = await open(
    [fake],
    teamAndOther.start,
    teamAndOther.files,
  );
  await markApplied();
  await save(variable('new'));
  fake.hold();
  update.update();
  update.close();

  const savingOther = save(variable('new', 'OTHER'), otherVariable);
  await vi.waitFor(() => {
    expect(update.state.value?.kind).toBe('waiting');
  });
  await fake.release();
  await savingOther;
  update.update();
  await finished();

  expect(fake.state.variables.map(({ value }) => value)).toEqual(['new', 'new']);
  expect(assignments.status('lunch/app')).toEqual({ kind: 'current' });
});

test('an update that failed is replaced by the next value of its variable, and left alone by another variable’s', async () => {
  const fake = app(teamAndOther.live()).fail(/^PATCH .*TEAM/u, answered(422, 'Validation Failed'), 1);
  const { assignments, finished, markApplied, queue, rows, save, update } = await open(
    [fake],
    teamAndOther.start,
    teamAndOther.files,
  );
  await markApplied();
  await save(variable('first'));
  update.update();
  await finished();
  expect(queue.applies.value).toMatchObject([{ profileName: 'TEAM', status: 'failed' }]);

  await save(variable('new', 'OTHER'), otherVariable);
  expect(rows()).toMatchObject([{ now: 'old', selected: true }]);
  update.update();
  await finished();
  expect(fake.state.variables).toContainEqual({ name: 'OTHER', value: 'new' });
  expect(queue.applies.value).toMatchObject([{ profileName: 'TEAM', status: 'failed' }]);
  expect(assignments.status('lunch/app')).toMatchObject({ kind: 'changed' });

  await save(variable('second'));
  expect(rows()).toMatchObject([{ now: 'old', selected: true }]);
  update.update();
  await finished();
  expect(fake.state.variables).toContainEqual({ name: 'TEAM', value: 'second' });
  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
});

test('an update that failed is dropped when the value is put back to the one GitHub has', async () => {
  const fake = app(teamAndOther.live()).fail(/^PATCH .*TEAM/u, answered(422, 'Validation Failed'), 1);
  const { finished, markApplied, queue, rows, save, update } = await open(
    [fake],
    teamAndOther.start,
    teamAndOther.files,
  );
  await markApplied();
  await save(variable('first'));
  update.update();
  await finished();
  expect(queue.applies.value).toMatchObject([{ profileName: 'TEAM', status: 'failed' }]);

  await save(variable('old'));
  expect(rows()).toEqual([]);
  expect(queue.applies.value).toEqual([]);
  expect(await namesIn('/queue')).toEqual([]);
});

test('an apply that failed is never dropped for an update: its repository cannot be selected until it is settled', async () => {
  const fake = app(withTeam('old')).fail('PATCH /repos/lunch/app', answered(422, 'Validation Failed'), 1);
  const other = app(withTeam('old'), 'lunch/other');
  const { finished, queue, rows, save, update } = await open([fake, other], {
    repositories: { 'lunch/app': { profiles: [team] }, 'lunch/other': { profiles: [team] } },
  });
  const page = {};
  queue
    .add(
      {
        repository: 'lunch/app',
        profileName: 'one-off edits',
        plan: await createPlan(fake, parseRepo('lunch/app'), { repository: { has_wiki: false } }),
        assignmentKey: undefined,
        record: undefined,
      },
      page,
    )
    .catch(() => undefined);
  queue.letGo(page);
  await finished();

  await save(variable('new'));
  expect(rows()).toMatchObject([
    { place: 'lunch/app', now: 'old', selected: false },
    { place: 'lunch/other', selected: true },
  ]);
  expect(update.placesToUpdate.value.map(({ problem }) => problem)).toEqual([
    'An earlier apply to this repository failed. Try it again or dismiss it in the header first.',
    undefined,
  ]);
  update.update();
  await finished();

  expect(queue.applies.value).toMatchObject([{ profileName: 'one-off edits', status: 'failed' }]);
  expect(writes(other)).toEqual(['PATCH /repos/lunch/other/actions/variables/TEAM']);
});

test('GitHub’s value counts as last applied by what gives the variable alone, whatever else is still to apply', async () => {
  const { markApplied, rows, save, update, write } = await open(
    [app(withTeam('old')), app(withTeam('by hand'), 'lunch/other')],
    {
      repositories: {
        'lunch/app': { profiles: ['base.yaml', team] },
        'lunch/other': { profiles: ['base.yaml', team] },
      },
    },
    { 'base.yaml': 'repository: { has_wiki: true }\n' },
  );
  await markApplied();
  await write('base.yaml', 'repository: { has_wiki: false }\n');
  await save(variable('typo'));
  update.close();

  await save(variable('new'));

  expect(rows()).toMatchObject([
    { place: 'lunch/app', now: 'old', selected: true },
    { place: 'lunch/other', now: 'by hand', selected: false },
  ]);
});

test('an archived repository is listed with its value and cannot be selected', async () => {
  const { rows, save, update } = await open([app({ ...withTeam('old') }), app(withTeam('new'), 'lunch/in-line')], {
    archived: ['lunch/app', 'lunch/in-line'],
    repositories: { 'lunch/app': { profiles: ['apps.yaml', team] }, 'lunch/in-line': { profiles: [team] } },
  });

  await save(variable('new'));

  expect(rows()).toMatchObject([
    { place: 'lunch/app', now: 'old', selected: false },
    { place: 'lunch/app publish', now: undefined, selected: false },
  ]);
  expect(update.placesToUpdate.value.map(({ problem }) => problem)).toEqual([
    'This repository is archived.',
    'This repository is archived.',
  ]);
  expect(update.placesNeedingReview.value).toEqual([]);
  expect(update.placesUpToDate.value).toMatchObject([{ repository: 'lunch/in-line' }]);
});

test('a save before the repositories are listed asks once they are, and counts the hidden ones that use the variable', async () => {
  const listing = Promise.withResolvers<'listed'>();
  const { rows, save, update } = await open(
    [app(withTeam('old')), app({}, 'lunch/hidden'), app({}, 'lunch/hidden-broken'), app({}, 'lunch/hidden-other')],
    {
      hidden: ['lunch/hidden', 'lunch/hidden-broken', 'lunch/hidden-other'],
      onceListed: listing.promise,
      repositories: {
        'lunch/app': { profiles: [team] },
        'lunch/hidden': { profiles: [team] },
        'lunch/hidden-broken': { profiles: [team, 'gone.yaml'] },
        'lunch/hidden-other': { profiles: ['gone.yaml'] },
        'lunch/not-listed': { profiles: [team] },
      },
    },
  );
  const saving = save(variable('new'));
  listing.resolve('listed');
  await saving;

  expect(rows().map(({ place }) => place)).toEqual(['lunch/app']);
  expect(update.state.value?.variable.hiddenRepositories).toBe(2);
});

test('a new value that is written nowhere says why', async () => {
  const saidWhen = async (start: Parameters<typeof open>[1]): Promise<readonly Confirmation[]> => {
    const { said, save, update } = await open([app(withTeam('old'))], start);
    await save(variable('new'));
    expect(update.state.value).toBeUndefined();
    return said;
  };
  const message = 'TEAM saved. Nothing was updated on GitHub.';

  expect(await saidWhen({ ...assignedTeam, hidden: ['lunch/app'] })).toEqual([
    { message, detail: "1 hidden repository uses it and isn't updated." },
  ]);
  expect(await saidWhen({ repositories: { 'lunch/app': { profiles: [team, 'gone.yaml'] } } })).toEqual([
    { message, detail: "lunch/app uses something missing or unreadable, so what it gets isn't known." },
  ]);
  expect(await saidWhen({ ...assignedTeam, onceListed: Promise.resolve('failed') })).toEqual([
    {
      message,
      detail:
        "Repotted couldn't list your repositories, so it can't tell where the new value goes. Sync, then review an apply from Repositories.",
    },
  ]);
  expect(await saidWhen({ repositories: {} })).toEqual([]);
});

test.each([
  [
    'removes the variable',
    'variables: [{ name: TEAM, absent: true }]\n',
    [team, 'later.yaml'],
    { from: 'later', effect: 'removes-variable' },
    "lunch/app doesn't get “TEAM”, which is removed by later.",
  ],
  [
    'sets the environment without it',
    'environments: [{ name: publish, wait_timer: 1 }]\n',
    ['apps.yaml', 'later.yaml'],
    { environment: 'publish', from: 'later', effect: 'leaves-variable-out' },
    "lunch/app's environment publish doesn't get “TEAM”, which is left out by later.",
  ],
  [
    'removes the environment',
    'environments: [{ name: publish, absent: true }]\n',
    ['apps.yaml', 'later.yaml'],
    { environment: 'publish', from: 'later', effect: 'removes-variable' },
    "lunch/app's environment publish doesn't get “TEAM”, which is removed by later.",
  ],
  [
    'is a shared variable of the same name',
    '',
    [team, 'definitions/variable/ios/TEAM.yaml'],
    { from: 'the shared variable ios/TEAM', effect: 'gives-another-value' },
    'lunch/app gets “TEAM” from the shared variable ios/TEAM.',
  ],
])('what applies later and %s is named with what it does', async (_what, later, profiles, overridden, detail) => {
  const files = { 'later.yaml': later, 'definitions/variable/ios/TEAM.yaml': variable('ios') };
  const repositories = { 'lunch/app': { profiles } };
  const alone = await open([app(withTeam('old'))], { repositories }, files);
  await alone.save(variable('new'));
  expect(alone.said).toEqual([{ message: "TEAM saved. There's nothing new to apply.", detail }]);

  const beside = await open(
    [app(withTeam('old')), app(withTeam('old'), 'lunch/other')],
    { repositories: { ...repositories, 'lunch/other': { profiles: [team] } } },
    files,
  );
  await beside.save(variable('new'));
  expect(beside.update.state.value?.variable.overridden).toMatchObject([overridden]);
});
