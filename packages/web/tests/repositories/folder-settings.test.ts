import { GitHubError } from '@repotted/core';
import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import { preferencesFile, SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { FolderSettings } from '../../src/app/repositories/folder-settings.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { memory } from '../support/preferences.js';

const source = { kind: 'repository', repository: 'lunch/config', path: 'profiles' } as const;
const file = `profiles/${preferencesFile}`;

async function opened({
  remote = false,
  members = ['lunch/app', 'lunch/api'],
}: {
  readonly remote?: boolean;
  readonly members?: readonly string[];
} = {}) {
  const browser = memory({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: members, profiles: ['base.yaml'] }],
  });
  const github = new FakeGitRepository('lunch/config');
  if (remote) {
    github.write({ [file]: JSON.stringify(browser.kept) });
  }
  const preferences = new SharedPreferences(github, browser, () => undefined);
  if (remote) {
    await preferences.use(source);
  }
  const review = vi.fn((_names: readonly string[]): string | undefined => undefined);
  const repositories = new Repositories(
    github,
    { login: 'lunch', name: null },
    preferences,
    browser,
    () => undefined,
    review,
  );
  return { settings: new FolderSettings('Work', repositories), repositories, review, github, browser };
}

function holdNextRequest(github: FakeGitRepository) {
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const request = github.request.bind(github);
  vi.spyOn(github, 'request').mockImplementationOnce(async (...args) => {
    entered.resolve(undefined);
    await held.promise;
    return request(...args);
  });
  return { held, entered };
}

test('Save changes the folder settings without applying; Apply uses those saved settings without another edit', async () => {
  const { settings, repositories, review, github } = await opened();
  settings.layers.value = ['base.yaml', 'node.yaml'];
  settings.applyOnMove.value = true;
  expect(settings.apply()).toBe(false);

  expect(await settings.save(false)).toBe(true);
  expect(review).not.toHaveBeenCalled();
  expect(repositories.folder('Work')).toEqual({
    name: 'Work',
    repositories: ['lunch/app', 'lunch/api'],
    profiles: ['base.yaml', 'node.yaml'],
    applyProfilesOnMove: true,
  });
  const reopened = new FolderSettings('Work', repositories);
  expect(reopened.canSave.value).toBe(false);
  expect(reopened.canSaveAndApply.value).toBe(false);
  expect(reopened.apply()).toBe(true);
  expect(review).toHaveBeenCalledExactlyOnceWith(['lunch/app', 'lunch/api']);
  expect(github.log()).toEqual([]);
});

test('Save and apply waits for persistence, ignores repeated actions, and reviews every member despite list filters', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  const commitsBefore = github.log().length;
  const { held, entered } = holdNextRequest(github);
  repositories.search.value = 'not-a-member';
  settings.layers.value = ['base.yaml', 'node.yaml'];
  review.mockImplementation((names) => {
    expect(names).toEqual(['lunch/app', 'lunch/api']);
    expect(JSON.parse(github.files()[file] ?? '{}')).toEqual({
      [repositoryFoldersKey]: [
        { name: 'Work', repositories: ['lunch/app', 'lunch/api'], profiles: ['base.yaml', 'node.yaml'] },
      ],
    });
    return undefined;
  });
  const saving = settings.save(true);
  await entered.promise;
  expect(settings.saving.value).toBe('save-and-apply');
  expect(settings.canSave.value).toBe(false);
  expect(settings.canApply.value).toBe(false);
  expect(await settings.save(true)).toBe(false);
  expect(settings.apply()).toBe(false);
  expect(review).not.toHaveBeenCalled();

  held.resolve(undefined);
  expect(await saving).toBe(true);
  expect(review).toHaveBeenCalledOnce();
  expect(github.log()).toHaveLength(commitsBefore + 1);
});

test('a failed settings save retains edits and opens no review until a retry succeeds', async () => {
  const { settings, review, github } = await opened({ remote: true });
  settings.layers.value = ['node.yaml'];
  github.refuseWrites = new GitHubError(403, 'Write refused');

  expect(await settings.save(true)).toBe(false);
  expect(settings.error.value).toContain('Write refused');
  expect(settings.dirty.value).toBe(true);
  expect(settings.canSaveAndApply.value).toBe(true);
  expect(review).not.toHaveBeenCalled();

  github.refuseWrites = undefined;
  expect(await settings.save(true)).toBe(true);
  expect(settings.error.value).toBeUndefined();
  expect(review).toHaveBeenCalledExactlyOnceWith(['lunch/app', 'lunch/api']);
});

test('settings that Try again in the header saves are ready for Apply in the dialog still open', async () => {
  const { settings, repositories, github } = await opened({ remote: true });
  settings.layers.value = ['node.yaml'];
  github.refuseWrites = new GitHubError(403, 'Write refused');
  expect(await settings.save(true)).toBe(false);

  github.refuseWrites = undefined;
  await repositories.preferences.trySavingAgain();
  expect(settings.dirty.value).toBe(false);
  expect(settings.canApply.value).toBe(true);
});

test('a second settings change queued during Save and apply cannot replace the visible profiles in its review', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  const { held, entered } = holdNextRequest(github);
  settings.layers.value = ['node.yaml'];
  const saving = settings.save(true);
  await entered.promise;
  const otherSave = repositories.setFolderProfiles('Work', { profiles: ['other.yaml'], applyProfilesOnMove: false });
  held.resolve(undefined);

  expect(await saving).toBe(false);
  await otherSave;
  expect(review).not.toHaveBeenCalled();
  expect(settings.error.value).toContain('changed while saving');
  expect(settings.canSave.value).toBe(true);
  expect(settings.layers.value).toEqual(['node.yaml']);
  expect(await settings.save(true)).toBe(true);
  expect(repositories.folder('Work')?.profiles).toEqual(['node.yaml']);
  expect(review).toHaveBeenCalledExactlyOnceWith(['lunch/app', 'lunch/api']);
});

test('refused browser storage keeps the dialog unsaved and does not apply', async () => {
  const { settings, review, browser } = await opened();
  settings.layers.value = ['node.yaml'];
  browser.refuses = true;

  expect(await settings.save(true)).toBe(false);
  expect(settings.error.value).toContain("Couldn't save");
  expect(settings.dirty.value).toBe(true);
  expect(review).not.toHaveBeenCalled();
});

test('reverting or reopening after a failed save cannot apply the pending profiles as if they were saved', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  settings.layers.value = ['node.yaml'];
  github.refuseWrites = new GitHubError(403, 'Write refused');
  expect(await settings.save(true)).toBe(false);
  settings.layers.value = ['base.yaml'];
  expect(settings.apply()).toBe(false);
  expect(settings.canSave.value).toBe(true);

  const reopened = new FolderSettings('Work', repositories);
  expect(reopened.apply()).toBe(false);
  expect(reopened.canSave.value).toBe(true);
  expect(review).not.toHaveBeenCalled();

  github.refuseWrites = undefined;
  expect(await settings.save(false)).toBe(true);
  expect(repositories.folder('Work')?.profiles).toEqual(['base.yaml']);
  await vi.waitFor(() => {
    expect(settings.onItsWay.value).toBe(false);
  });
  expect(settings.apply()).toBe(true);
  expect(review).toHaveBeenCalledExactlyOnceWith(['lunch/app', 'lunch/api']);
});

test('Save is done before GitHub answers, and what GitHub refuses can be tried again or discarded', async () => {
  const { settings, repositories, github } = await opened({ remote: true });
  const { preferences } = repositories;
  settings.layers.value = ['node.yaml'];
  github.refuseWrites = new GitHubError(403, 'Write refused');

  expect(await settings.save(false)).toBe(true);
  expect(settings.edited.value).toBe(false);
  expect(settings.apply()).toBe(false);
  expect(repositories.folder('Work')?.profiles).toEqual(['node.yaml']);
  expect(preferences.savingToGitHub.value).toBe(true);
  await vi.waitFor(() => {
    expect(preferences.savesToGitHub.value?.problem).toContain('Write refused');
  });
  expect(preferences.savingToGitHub.value).toBe(false);

  const again = preferences.trySavingAgain();
  expect(preferences.savingToGitHub.value).toBe(true);
  await preferences.discardUnsaved();
  await again;
  expect(repositories.folder('Work')?.profiles).toEqual(['node.yaml']);

  await preferences.discardUnsaved();
  expect(repositories.folder('Work')?.profiles).toEqual(['base.yaml']);
  expect(preferences.savesToGitHub.value).toBeUndefined();
  expect(preferences.error.value).toBeUndefined();

  github.refuseWrites = undefined;
  await preferences.trySavingAgain();
  expect(JSON.parse(github.files()[file] ?? '{}')).toMatchObject({
    [repositoryFoldersKey]: [{ profiles: ['base.yaml'] }],
  });
});

test('a remote change of what was not edited shows in the dialog, and one of what was edited cannot be applied unseen', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  github.write({
    [file]: JSON.stringify({
      [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app', 'lunch/api'], profiles: ['node.yaml'] }],
    }),
  });
  await repositories.preferences.reload();

  expect(settings.layers.value).toEqual(['node.yaml']);
  expect(settings.dirty.value).toBe(false);
  settings.layers.value = ['base.yaml'];
  expect(settings.apply()).toBe(false);
  expect(settings.canSave.value).toBe(true);
  expect(review).not.toHaveBeenCalled();
  expect(await settings.save(false)).toBe(true);
  expect(repositories.folder('Work')?.profiles).toEqual(['base.yaml']);
  await vi.waitFor(() => {
    expect(settings.apply()).toBe(true);
  });
});

test('a folder deleted elsewhere during save is not recreated or reviewed', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  github.write({ [file]: '{}' });
  settings.layers.value = ['node.yaml'];

  expect(await settings.save(true)).toBe(false);
  expect(settings.error.value).toBe('This folder no longer exists.');
  expect(repositories.folder('Work')).toBeUndefined();
  expect(review).not.toHaveBeenCalled();
});

test('changing preference destinations during save does not open a review with the other destination’s settings', async () => {
  const { settings, repositories, review, github } = await opened({ remote: true });
  const { held, entered } = holdNextRequest(github);
  settings.layers.value = ['node.yaml'];
  const saving = settings.save(true);
  await entered.promise;
  await repositories.preferences.use({ kind: 'browser' });
  held.resolve(undefined);

  expect(await saving).toBe(false);
  expect(settings.error.value).toContain("Couldn't save");
  expect(review).not.toHaveBeenCalled();
  expect(repositories.folder('Work')?.profiles).toEqual(['base.yaml']);
});

test('profiles still being read leave successfully saved settings ready for Apply once they are', async () => {
  const { settings, review, github } = await opened({ remote: true });
  settings.layers.value = ['node.yaml'];
  review.mockReturnValue('Your profiles are still being read.');

  expect(await settings.save(true)).toBe(false);
  expect(settings.error.value).toContain('Your profiles are still being read');
  expect(settings.dirty.value).toBe(false);
  expect(settings.canApply.value).toBe(true);
  const commits = github.log();

  review.mockReturnValue(undefined);
  expect(settings.apply()).toBe(true);
  expect(settings.error.value).toBeUndefined();
  expect(github.log()).toEqual(commits);
});

test('closing a dialog during a save lets it finish without opening a late review', async () => {
  const { settings, review, github } = await opened({ remote: true });
  const commitsBefore = github.log().length;
  const { held, entered } = holdNextRequest(github);
  settings.layers.value = ['node.yaml'];
  const saving = settings.save(true);
  await entered.promise;
  settings.close();
  held.resolve(undefined);

  expect(await saving).toBe(false);
  expect(github.log()).toHaveLength(commitsBefore + 1);
  expect(review).not.toHaveBeenCalled();
  expect(settings.apply()).toBe(false);
});

test('an empty folder or empty profile list can be saved without an apply', async () => {
  const empty = await opened({ members: [] });
  empty.settings.applyOnMove.value = true;
  expect(empty.settings.canSaveAndApply.value).toBe(false);
  expect(empty.settings.apply()).toBe(false);
  expect(await empty.settings.save(false)).toBe(true);

  const withoutProfiles = await opened();
  withoutProfiles.settings.layers.value = [];
  expect(await withoutProfiles.settings.save(true)).toBe(false);
  expect(await withoutProfiles.settings.save(false)).toBe(true);
  expect(withoutProfiles.settings.apply()).toBe(false);
  expect(withoutProfiles.repositories.folder('Work')?.profiles).toBeUndefined();
});

test('a profile that moves or goes while the settings are open leaves nothing to save', async () => {
  const { settings, repositories } = await opened();
  settings.layers.value = ['base.yaml', 'web.yaml'];
  await settings.save(false);

  const now: Readonly<Record<string, string | undefined>> = { 'base.yaml': 'apps/base.yaml' };
  await repositories.setFolderProfiles('Work', { profiles: ['apps/base.yaml'], applyProfilesOnMove: false });
  settings.follow((path) => now[path]);

  expect(settings.layers.value).toEqual(['apps/base.yaml']);
  expect(settings.dirty.value).toBe(false);
  expect(settings.canApply.value).toBe(true);
});

test('profiles and variables are saved together, each where the folder has it', async () => {
  const [team, key] = ['definitions/variable/TEAM.yaml', 'definitions/variable/KEY.yaml'];
  const { settings, repositories, review } = await opened();
  settings.variables.value = [team];
  expect(settings.edited.value).toBe(true);
  await settings.save(false);

  const reopened = new FolderSettings('Work', repositories);
  expect([reopened.layers.value, reopened.variables.value]).toEqual([['base.yaml'], [team]]);
  expect(reopened.edited.value).toBe(false);
  reopened.layers.value = ['base.yaml', 'web.yaml'];
  reopened.variables.value = [team, key];
  expect(await reopened.save(true)).toBe(true);

  expect(repositories.folder('Work')?.profiles).toEqual(['base.yaml', 'web.yaml', team, key]);
  expect(review).toHaveBeenCalledOnce();
});

test('a save changes only what was edited, over what the folder has by then', async () => {
  const [team, key] = ['definitions/variable/TEAM.yaml', 'definitions/variable/KEY.yaml'];
  const { settings, repositories, github } = await opened({ remote: true });
  const savedElsewhere = (profiles: readonly string[]): void => {
    github.write({
      [file]: JSON.stringify({
        [repositoryFoldersKey]: [{ name: 'Work', repositories: ['lunch/app'], profiles, applyProfilesOnMove: true }],
      }),
    });
  };
  savedElsewhere(['base.yaml', team]);
  settings.layers.value = ['base.yaml', 'web.yaml'];
  expect(await settings.save(true)).toBe(true);
  expect(repositories.folder('Work')).toMatchObject({
    profiles: ['base.yaml', 'web.yaml', team],
    applyProfilesOnMove: true,
  });

  const other = new FolderSettings('Work', repositories);
  savedElsewhere(['node.yaml', team]);
  other.variables.value = [team, key];
  expect(await other.save(true)).toBe(true);
  expect(repositories.folder('Work')?.profiles).toEqual(['node.yaml', team, key]);
});

test('a folder that has only variables can be applied', async () => {
  const { settings } = await opened();
  settings.layers.value = [];
  settings.variables.value = ['definitions/variable/TEAM.yaml'];

  expect(settings.canSaveAndApply.value).toBe(true);
  expect(await settings.save(false)).toBe(true);
  expect(settings.apply()).toBe(true);
});
