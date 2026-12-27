import { computed, signal } from '@preact/signals';
import { GitHubError } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { browserPreferences } from '../../src/app/preferences/preferences.js';
import { preferencesFile, SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { memory } from '../support/preferences.js';

const source = { kind: 'repository', repository: 'lunch/config', path: 'profiles' } as const;
const file = `profiles/${preferencesFile}`;
const noProfiles = { listings: signal([]), listed: signal(true), folder: signal('/profiles') };

function adding(name: string): (current: unknown) => unknown {
  return (current) => [...(Array.isArray(current) ? (current as unknown[]) : []), name];
}

function saved(repository: FakeGitRepository): unknown {
  const text = repository.files()[file];
  return text === undefined ? undefined : JSON.parse(text);
}

async function settled(preferences: SharedPreferences): Promise<void> {
  await preferences.use(source);
  await vi.waitFor(() => {
    expect(preferences.error.value).toBeUndefined();
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('save confirmations wait for a successful write and ignore refused browser storage', async () => {
  const repository = new FakeGitRepository();
  const confirm = vi.fn();
  const preferences = new SharedPreferences(repository, memory(), () => undefined, confirm);
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(403, 'Write refused');
  preferences.write('repository-profiles', { 'lunch/app': { profiles: ['base.yaml'] } });
  await vi.waitFor(() => expect(preferences.error.value).toBeDefined());
  expect(confirm).not.toHaveBeenCalled();
  repository.refuseWrites = undefined;
  await preferences.reload();
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledWith(['repository-profiles'], 'repository'));
  const blocked = new SharedPreferences(
    repository,
    { read: () => undefined, write: () => false },
    () => undefined,
    confirm,
  );
  confirm.mockClear();
  blocked.write('repository-profiles', { 'lunch/app': { profiles: ['base.yaml'] } });
  expect(confirm).not.toHaveBeenCalled();
});

test('batch record saves stay silent through retries without silencing other saves', async () => {
  const repository = new FakeGitRepository();
  const confirm = vi.fn();
  const preferences = new SharedPreferences(repository, memory(), () => undefined, confirm);
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(403, 'Write refused');
  expect(
    await preferences.save('repository-profiles', () => ({ 'lunch/app': { profiles: [] } }), { notify: false }),
  ).toBe(false);
  expect(confirm).not.toHaveBeenCalled();

  repository.refuseWrites = undefined;
  await preferences.reload();
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'repository-profiles': { 'lunch/app': { profiles: [] } } });
  expect(confirm).not.toHaveBeenCalled();

  const silent = preferences.save('repository-profiles', () => ({ 'lunch/api': { profiles: [] } }), { notify: false });
  const ordinary = preferences.save('hidden-repositories', () => ['lunch/old']);
  expect(await Promise.all([silent, ordinary])).toEqual([true, true]);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(['hidden-repositories'], 'repository');
});

test('a commit names a variable as one by what tells it from a profile', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  preferences.tellVariablesBy((path) => path === 'shared/REGION.yaml');
  await preferences.use(source);
  await preferences.save('repository-profiles', () => ({ 'lunch/app': { profiles: ['shared/REGION.yaml'] } }));

  expect(repository.log()).toContain('Assign variable shared/REGION to repository: lunch/app');
});

test('what the repository lacks is named until it is saved, and changes that undo each other are nothing to save', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  preferences.write('hidden-repositories', ['lunch/mine']);
  expect(preferences.savesToGitHub.value).toBeUndefined();
  await preferences.use(source);

  const saving = preferences.save('hidden-repositories', () => ['lunch/old']);
  expect(preferences.savesToGitHub.value).toMatchObject({
    repository: 'lunch/config',
    changes: [{ action: 'Hide', noun: 'repository', name: 'lunch/old' }],
    problem: undefined,
  });
  await saving;
  expect(preferences.savesToGitHub.value).toBeUndefined();

  repository.refuseWrites = new GitHubError(403, 'Write refused');
  await preferences.save('hidden-repositories', () => ['lunch/old', 'lunch/api']);
  expect(preferences.savesToGitHub.value?.problem).toBe(
    "Couldn't save your preferences to lunch/config: Write refused",
  );
  await preferences.save('hidden-repositories', () => ['lunch/old']);
  expect(preferences.savesToGitHub.value).toBeUndefined();
  expect(preferences.error.value).toBeUndefined();
});

test('discarding reads what the repository has, when it could never be read before', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old"] }' });
  const request = vi.spyOn(repository, 'request').mockRejectedValue(new Error('Offline'));
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  await preferences.save('hidden-repositories', adding('lunch/api'));
  expect(preferences.savesToGitHub.value?.problem).toContain('Offline');

  request.mockRestore();
  await preferences.discardUnsaved();
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/old']);
});

test('a change that failed is on its way again while another commit takes it along, and is not discarded', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(403, 'Write refused');
  await preferences.save('hidden-repositories', adding('lunch/api'));
  const held = Promise.withResolvers<undefined>();

  const committing = preferences.saveInCommit(
    source,
    (values) => values,
    async ({ change }) => {
      await held.promise;
      change(undefined);
    },
  );
  expect(preferences.savingToGitHub.value).toBe(true);
  await preferences.discardUnsaved();
  held.resolve(undefined);
  await committing;
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/api']);
  expect(preferences.savesToGitHub.value).toBeUndefined();
});

test('browser removal confirms only when storage accepts the deletion', () => {
  const kept = new Map<string, string>();
  const access = { blocked: false };
  const browser = browserPreferences(() => {
    if (access.blocked) {
      throw new DOMException('Storage is blocked', 'SecurityError');
    }
    return {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => kept.set(key, value),
      removeItem: (key) => kept.delete(key),
    };
  });
  browser.write('repository-profiles', { 'lunch/app': { profiles: ['base.yaml'] } });
  const confirm = vi.fn();
  const preferences = new SharedPreferences(new FakeGitRepository(), browser, () => undefined, confirm);
  access.blocked = true;
  preferences.write('repository-profiles', undefined);
  expect(confirm).not.toHaveBeenCalled();
  expect(kept.has('repotted:repository-profiles')).toBe(true);
  access.blocked = false;
  preferences.write('repository-profiles', undefined);
  expect(kept.has('repotted:repository-profiles')).toBe(false);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(['repository-profiles'], 'browser');
});

test('kept in this browser until the profiles are kept in a repository, and again after', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old"] }' });
  const browser = memory({ 'hidden-repositories': ['lunch/mine'] });
  const preferences = new SharedPreferences(repository, browser, () => undefined);
  const hidden = computed(() => preferences.read('hidden-repositories'));

  expect(hidden.value).toEqual(['lunch/mine']);
  await preferences.use(source);
  expect(hidden.value).toEqual(['lunch/old']);

  await preferences.use({ kind: 'browser' });
  preferences.write('hidden-repositories', ['lunch/other']);
  expect(browser.kept['hidden-repositories']).toEqual(['lunch/other']);
  expect(hidden.value).toEqual(['lunch/other']);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'] });
});

test('a write commits the file beside the profiles, keeping keys saved elsewhere', async () => {
  const repository = new FakeGitRepository();
  repository.write({ 'profiles/web.yaml': 'name: web\n' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);

  preferences.write('hidden-repositories', ['lunch/old']);
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'] });
  expect(repository.log()[0]).toBe('Hide repository: lunch/old');

  // Another browser saves its own choice meanwhile.
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old"], "other": 1 }' });
  preferences.write('hidden-repository-owners', ['acme']);
  await settled(preferences);
  expect(saved(repository)).toEqual({
    'hidden-repositories': ['lunch/old'],
    'hidden-repository-owners': ['acme'],
    other: 1,
  });
  expect(preferences.read('other')).toBe(1);

  preferences.write('hidden-repository-owners', undefined);
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'], other: 1 });
});

test('a save that loses to one made elsewhere reads the file again and keeps both', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{}' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  repository.beforeContentsWrite = () => {
    repository.write({ [file]: '{ "other": 1 }' });
  };

  preferences.write('hidden-repositories', ['lunch/old']);
  await settled(preferences);

  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'], other: 1 });
});

test('a save GitHub refuses keeps the choice here, says why, and goes with the next write', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(403, 'Resource not accessible by integration');

  preferences.write('hidden-repositories', ['lunch/old']);
  await vi.waitFor(() => {
    expect(preferences.error.value).toBe(
      "Couldn't save your preferences to lunch/config: Resource not accessible by integration",
    );
  });
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/old']);

  repository.refuseWrites = undefined;
  preferences.write('hidden-repository-owners', ['acme']);
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'], 'hidden-repository-owners': ['acme'] });
});

test.each(['not json', '[]'])(
  'a file that holds %s is never saved over, and a change waits until it is corrected',
  async (text) => {
    const repository = new FakeGitRepository();
    repository.write({ [file]: text });
    const preferences = new SharedPreferences(repository, memory(), () => undefined);
    await preferences.use(source);
    const problem = `Repotted can't read ${preferencesFile}, which should hold one JSON object. Correct or delete it there, then try again.`;
    expect(preferences.error.value).toBe(`Couldn't read your preferences from lunch/config: ${problem}`);

    expect(await preferences.save('hidden-repositories', adding('lunch/old'))).toBe(false);
    await expect(
      preferences.saveInCommit(
        source,
        (values) => values,
        (companion) => Promise.resolve(companion.change(repository.files()[file])).then(() => undefined),
      ),
    ).rejects.toThrow(problem);
    expect(preferences.savesToGitHub.value?.problem).toBe(`Couldn't save your preferences to lunch/config: ${problem}`);
    expect(repository.files()[file]).toBe(text);

    repository.write({ [file]: '{"hidden-repositories":["lunch/older"]}' });
    await preferences.trySavingAgain();
    expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/older', 'lunch/old'] });
  },
);

test('an empty file holds no preferences, and takes the next save', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '\n' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  expect(preferences.error.value).toBeUndefined();

  expect(await preferences.save('hidden-repositories', adding('lunch/old'))).toBe(true);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'] });
});

test('a file over the 1 MB GitHub sends at once is read whole, and a save keeps all it holds', async () => {
  const repository = new FakeGitRepository();
  const others = { 'a-later-preference': 'x'.repeat(1024 * 1024) };
  repository.write({ [file]: JSON.stringify({ ...others, 'hidden-repositories': ['lunch/older'] }) });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/older']);

  expect(await preferences.save('hidden-repositories', adding('lunch/old'))).toBe(true);
  expect(saved(repository)).toEqual({ ...others, 'hidden-repositories': ['lunch/older', 'lunch/old'] });
});

const unreadableFolder = { name: 'Later', repositories: 'lunch/later' };
const unreadableAssignment = { applied: [] };
const partlyReadable = {
  'hidden-repository-owners': [7, 'zeta'],
  'profile-folders': [{ folder: 'Old' }, { path: 'Web' }],
  'profile-tags': { 'base.yaml': 'house' },
  'repository-folders': [unreadableFolder, { name: 'Apps', repositories: ['lunch/app'] }],
  'repository-profiles': { 'lunch/api': unreadableAssignment, 'lunch/app': { profiles: ['base.yaml'] } },
};

test('an entry the app cannot read hides no other, and every save leaves it in the file', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: JSON.stringify(partlyReadable) });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  const repositories = new Repositories(
    repository,
    { login: 'lunch', name: null },
    preferences,
    memory(),
    () => undefined,
  );
  const assignments = new RepositoryProfiles(preferences, noProfiles);
  expect(repositories.folderNames.value).toEqual(['Apps']);
  expect(assignments.profilesOf('lunch/app')).toEqual(['base.yaml']);

  repositories.createFolder('Sites');
  repositories.setOwnerShown('acme', false);
  expect(await assignments.recordAdded('lunch/web', 'web.yaml', undefined)).toBe(true);

  expect(saved(repository)).toEqual({
    ...partlyReadable,
    'hidden-repository-owners': ['zeta', 'acme', 7],
    'repository-folders': [
      { name: 'Apps', repositories: ['lunch/app'] },
      { name: 'Sites', repositories: [] },
      unreadableFolder,
    ],
    'repository-profiles': {
      ...partlyReadable['repository-profiles'],
      'lunch/web': { profiles: ['web.yaml'], applied: [] },
    },
  });

  repositories.showAllOwners();
  repositories.deleteFolder('Apps');
  repositories.deleteFolder('Sites');
  assignments.setProfiles('lunch/app', []);
  assignments.setProfiles('lunch/web', []);
  await preferences.trySavingAgain();
  expect(saved(repository)).toEqual({
    ...partlyReadable,
    'hidden-repository-owners': [7],
    'repository-folders': [unreadableFolder],
    'repository-profiles': { 'lunch/api': unreadableAssignment },
  });
});

test('a commit that takes the preferences along leaves in the file what the app cannot read', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  const written: unknown[] = [];

  await preferences.saveInCommit(
    source,
    () => ({ 'repository-profiles': { 'lunch/web': { profiles: ['web.yaml'] } } }),
    ({ change }) => {
      written.push(change(JSON.stringify(partlyReadable)));
      return Promise.resolve();
    },
    () => ({ 'repository-profiles': { 'lunch/web': { profiles: ['web.yaml'] } } }),
  );

  expect(written).toEqual([
    {
      text: `${JSON.stringify(
        {
          'hidden-repository-owners': [7],
          'profile-folders': [{ folder: 'Old' }],
          'repository-folders': [unreadableFolder],
          'repository-profiles': { 'lunch/api': unreadableAssignment, 'lunch/web': { profiles: ['web.yaml'] } },
        },
        null,
        2,
      )}\n`,
      changes: [],
    },
  ]);
});

test.each([
  {
    key: 'repository-profiles',
    value: { 'lunch/api': unreadableAssignment },
    change: () => ({ 'lunch/api': { profiles: ['base.yaml'] } }),
    named: '"lunch/api" in "repository-profiles"',
  },
  {
    key: 'repository-folders',
    value: { Apps: ['lunch/app'] },
    change: () => [{ name: 'Sites', repositories: [] }],
    named: '"repository-folders"',
  },
])(
  'a save that would replace $named, which the app cannot read, is refused until the file is corrected',
  async (item) => {
    const repository = new FakeGitRepository();
    repository.write({ [file]: JSON.stringify({ [item.key]: item.value }) });
    const preferences = new SharedPreferences(repository, memory(), () => undefined);
    await preferences.use(source);
    const reason = `Repotted can't read ${item.named} in ${preferencesFile}, and saving would replace it. Correct or remove it there, then try again.`;

    expect(await preferences.save(item.key, item.change)).toBe(false);
    expect(preferences.savesToGitHub.value?.problem).toBe(`Couldn't save your preferences to lunch/config: ${reason}`);
    await expect(
      preferences.saveInCommit(
        source,
        (values) => values,
        ({ change }) => {
          change(repository.files()[file]);
          return Promise.resolve();
        },
      ),
    ).rejects.toThrow(reason);
    expect(saved(repository)).toEqual({ [item.key]: item.value });

    repository.write({ [file]: '{}' });
    await preferences.trySavingAgain();
    expect(saved(repository)).toEqual({ [item.key]: item.change() });
    expect(preferences.savesToGitHub.value).toBeUndefined();
  },
);

test('undoing a change that would replace an entry the app cannot read leaves nothing to save', async () => {
  const repository = new FakeGitRepository();
  const unread = { 'repository-profiles': { 'lunch/api': unreadableAssignment } };
  repository.write({ [file]: JSON.stringify(unread) });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  const assignments = new RepositoryProfiles(preferences, noProfiles);

  assignments.setProfiles('lunch/api', ['base.yaml']);
  await vi.waitFor(() => {
    expect(preferences.savesToGitHub.value?.problem).toBeDefined();
  });
  assignments.setProfiles('lunch/api', []);
  await vi.waitFor(() => {
    expect(preferences.hasPending('repository-profiles')).toBe(false);
  });

  expect(preferences.error.value).toBeUndefined();
  expect(saved(repository)).toEqual(unread);
});

test('a refused sign-in while reading is reported as signed out', async () => {
  const repository = new FakeGitRepository();
  vi.spyOn(repository, 'request').mockRejectedValue(new GitHubError(401, 'Bad credentials'));
  const signedOut = vi.fn();
  const preferences = new SharedPreferences(repository, memory(), signedOut);

  await preferences.use(source);

  expect(signedOut).toHaveBeenCalledOnce();
  expect(preferences.error.value).toBeUndefined();
});

test('a refused sign-in while saving is reported with the changes still named, so their loss can be told', async () => {
  const repository = new FakeGitRepository();
  const namedWhenSignedOut = vi.fn();
  const preferences: SharedPreferences = new SharedPreferences(repository, memory(), () => {
    namedWhenSignedOut(preferences.savesToGitHub.value?.changes);
  });
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(401, 'Bad credentials');

  expect(await preferences.save('hidden-repositories', adding('lunch/old'))).toBe(false);

  expect(namedWhenSignedOut).toHaveBeenCalledExactlyOnceWith([
    { action: 'Hide', noun: 'repository', nouns: 'repositories', name: 'lunch/old' },
  ]);
});

test('a change made from an old copy of the file is made onto the file as it is, keeping names added elsewhere', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old"] }' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);

  // Another browser hides one after this one read the file.
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old", "acme/web"] }' });
  preferences.update('hidden-repositories', adding('zeta/site'));
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/old', 'zeta/site']);
  await settled(preferences);

  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old', 'acme/web', 'zeta/site'] });
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/old', 'acme/web', 'zeta/site']);
});

test('a change made while the file is read, or after the read failed, keeps what the file holds', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{ "hidden-repositories": ["acme/web", "acme/api"] }' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);

  const reading = preferences.use(source);
  preferences.update('hidden-repositories', adding('zeta/site'));
  await reading;
  expect(preferences.read('hidden-repositories')).toEqual(['acme/web', 'acme/api', 'zeta/site']);
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['acme/web', 'acme/api', 'zeta/site'] });

  const failing = new SharedPreferences(repository, memory(), () => undefined);
  const request = repository.request.bind(repository);
  const once = vi.spyOn(repository, 'request').mockRejectedValueOnce(new GitHubError(500, 'Server error'));
  await failing.use(source);
  expect(failing.error.value).toBe("Couldn't read your preferences from lunch/config: Server error");
  once.mockImplementation(request);
  failing.update('hidden-repositories', adding('lunch/new'));
  await settled(failing);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['acme/web', 'acme/api', 'zeta/site', 'lunch/new'] });
});

test('a reload shows what was saved elsewhere since the file was read', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);

  repository.write({ [file]: '{ "hidden-repositories": ["acme/web"] }' });
  expect(preferences.read('hidden-repositories')).toBeUndefined();
  await preferences.reload();

  expect(preferences.read('hidden-repositories')).toEqual(['acme/web']);
});

test('a save that finds the file made meanwhile tries again onto it', async () => {
  const repository = new FakeGitRepository();
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  repository.beforeContentsWrite = () => {
    repository.write({ [file]: '{ "other": 1 }' });
  };

  preferences.write('hidden-repositories', ['lunch/old']);
  await settled(preferences);

  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old'], other: 1 });
});

test('a save that keeps losing gives up after three tries and says why', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{}' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  const put = vi.fn();
  const request = repository.request.bind(repository);
  vi.spyOn(repository, 'request').mockImplementation(async (method, path, body) => {
    if (method === 'PUT') {
      put();
      throw new GitHubError(409, 'is at a different sha');
    }
    return request(method, path, body);
  });

  preferences.write('hidden-repositories', ['lunch/old']);
  await vi.waitFor(() => {
    expect(preferences.error.value).toBe("Couldn't save your preferences to lunch/config: is at a different sha");
  });

  expect(put).toHaveBeenCalledTimes(3);
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/old']);
});

test('a read of a file no longer used is thrown away, and a change made for it is still saved there', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{ "hidden-repositories": ["lunch/old"] }' });
  const browser = memory({ 'hidden-repositories': ['lunch/mine'] });
  const preferences = new SharedPreferences(repository, browser, () => undefined);

  const reading = preferences.use(source);
  preferences.update('hidden-repositories', adding('acme/web'));
  await preferences.use({ kind: 'browser' });
  await reading;
  expect(preferences.read('hidden-repositories')).toEqual(['lunch/mine']);

  await preferences.use(source);
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['lunch/old', 'acme/web'] });
  expect(browser.kept['hidden-repositories']).toEqual(['lunch/mine']);
});

test('a read after a save failed tries the save again, and keeps saying why until it succeeds', async () => {
  const repository = new FakeGitRepository();
  repository.write({ [file]: '{}' });
  const preferences = new SharedPreferences(repository, memory(), () => undefined);
  await preferences.use(source);
  repository.refuseWrites = new GitHubError(403, 'Resource not accessible by integration');
  preferences.update('hidden-repositories', adding('acme/web'));
  await vi.waitFor(() => {
    expect(preferences.error.value).toBeDefined();
  });

  await preferences.reload();
  expect(preferences.error.value).toBeDefined();
  expect(preferences.read('hidden-repositories')).toEqual(['acme/web']);

  repository.refuseWrites = undefined;
  await preferences.reload();
  await settled(preferences);
  expect(saved(repository)).toEqual({ 'hidden-repositories': ['acme/web'] });
});
