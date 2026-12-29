import { expect, test } from 'vitest';

import { changedPreferenceNames } from '../../src/app/preferences/changed-preferences.js';
import {
  hiddenOwnersKey,
  hiddenRepositoriesKey,
  repositoryFoldersKey,
  shownArchivedRepositoriesKey,
} from '../../src/app/preferences/preference-changes.js';
import { profileFoldersKey } from '../../src/app/profiles/profile-folders.js';
import { fillerSecretsKey } from '../../src/app/repositories/filler-secrets.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';

test('names each preference that differs once, and none that is the same', () => {
  const same = { [hiddenOwnersKey]: ['octo'] };
  expect(changedPreferenceNames(same, { ...same })).toEqual([]);
  expect(
    changedPreferenceNames(
      { ...same, [profileFoldersKey]: [{ path: 'teams' }] },
      {
        ...same,
        [hiddenRepositoriesKey]: ['octo/old'],
        [shownArchivedRepositoriesKey]: ['octo/older'],
        [fillerSecretsKey]: { 'octo/app': [] },
        'a-later-preference': true,
        'another-later-preference': true,
      },
    ),
  ).toEqual([
    'other preferences',
    'secrets that hold the filler value',
    'hidden repositories',
    'profile folders',
    'shown archived repositories',
  ]);
});

test("tells a folder's repositories from the profiles assigned to it", () => {
  const folders = (folder: object): object => ({
    [repositoryFoldersKey]: [{ name: 'Work', repositories: ['octo/app'], ...folder }],
  });
  const before = { ...folders({ profiles: ['base.yaml'] }) };
  expect(changedPreferenceNames(before, { ...folders({ profiles: ['web.yaml'] }) })).toEqual(['assigned profiles']);
  expect(
    changedPreferenceNames(before, { ...folders({ profiles: ['base.yaml'], applyProfilesOnMove: true }) }),
  ).toEqual(['assigned profiles']);
  expect(changedPreferenceNames(before, { ...folders({ profiles: ['base.yaml'], repositories: [] }) })).toEqual([
    'folders',
  ]);
  expect(changedPreferenceNames(before, {})).toEqual(['folders', 'assigned profiles']);
});

test('tells assigned profiles, full section ownership, and the record of applies apart', () => {
  const assignment = (values: object): object => ({ profiles: ['base.yaml'], ...values });
  const before = { [repositoryProfilesKey]: { 'octo/app': assignment({}) } };
  const namesAfter = (values: object): readonly string[] =>
    changedPreferenceNames(before, { [repositoryProfilesKey]: { 'octo/app': assignment(values) } });
  expect(namesAfter({ profiles: ['base.yaml', 'web.yaml'] })).toEqual(['assigned profiles']);
  expect(namesAfter({ authoritative: ['rulesets'] })).toEqual(['full section ownership']);
  expect(namesAfter({ applied: [{ profile: 'base.yaml', version: '1' }] })).toEqual(['the record of applied profiles']);
  expect(namesAfter({ authoritative: ['a later section'] })).toEqual(['profile assignments']);
});
