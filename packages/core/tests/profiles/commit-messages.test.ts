import { describe, expect, test } from 'vitest';

import {
  type ConfigChange,
  configCommitMessage,
  longestCommitSubject,
  mostCommitBodyLines,
  profileFileChanges,
} from '../../src/profiles/commit-messages.js';

function hide(name: string): ConfigChange {
  return { action: 'Hide', noun: 'repository', nouns: 'repositories', name };
}

function createProfile(name: string): ConfigChange {
  return { action: 'Create', noun: 'profile', nouns: 'profiles', name };
}

function subjectOf(message: string): string {
  return message.split('\n')[0] ?? '';
}

test("names a repository's own settings by the repository", () => {
  expect(configCommitMessage(profileFileChanges([{ file: 'repositories/octo/app.yaml', kind: 'update' }]))).toBe(
    'Update own settings: octo/app',
  );
});

describe('configCommitMessage', () => {
  test('names one change in the subject alone', () => {
    expect(configCommitMessage([createProfile('web/base')])).toBe('Create profile: web/base');
  });

  test('puts the part after the noun before the names', () => {
    expect(
      configCommitMessage([
        {
          action: 'Move',
          noun: 'repository',
          nouns: 'repositories',
          nounQualifier: 'to folder Work',
          name: 'octo/app',
        },
        {
          action: 'Move',
          noun: 'repository',
          nouns: 'repositories',
          nounQualifier: 'to folder Work',
          name: 'octo/api',
        },
      ]),
    ).toBe('Move repositories to folder Work: octo/app, octo/api');
  });

  test('lists changes of one kind in one clause, and a name once', () => {
    expect(configCommitMessage([hide('octo/a'), hide('octo/b'), hide('octo/a')])).toBe(
      'Hide repositories: octo/a, octo/b',
    );
  });

  test('joins changes of different kinds that fit', () => {
    expect(
      configCommitMessage([
        createProfile('base'),
        { action: 'Delete', noun: 'profile', nouns: 'profiles', name: 'old' },
      ]),
    ).toBe('Create profile: base; delete profile: old');
  });

  test('names as many as fit, counts the rest, and lists each in the body', () => {
    const names = Array.from({ length: 8 }, (_, index) => `lunchbox-labs/repository-${index + 1}`);
    const message = configCommitMessage(names.map(hide));
    const subject = subjectOf(message);

    expect(subject).toBe('Hide repositories: lunchbox-labs/repository-1 and 7 more');
    expect(subject.length).toBeLessThanOrEqual(longestCommitSubject);
    expect(message.split('\n').slice(2)).toEqual(names.map((name) => `- Hide repository: ${name}`));
  });

  test('names each kind that fits in the room the kinds after it leave, and counts the rest', () => {
    const repositories = Array.from({ length: 10 }, (_, index) => `octo/repository-${index}`);
    const message = configCommitMessage([createProfile('base'), ...repositories.map(hide)]);

    expect(subjectOf(message)).toBe('Create profile: base; hide repositories: octo/repository-0 and 9 more');
    expect(message.split('\n').slice(2)).toEqual([
      '- Create profile: base',
      ...repositories.map((name) => `- Hide repository: ${name}`),
    ]);
  });

  test('counts a kind whose first name does not fit beside the others', () => {
    const message = configCommitMessage([
      createProfile('lunchbox-labs/a-profile-with-a-name-long-enough-to-crowd-the-subject'),
      ...['octo/a', 'octo/b'].map(hide),
    ]);

    expect(subjectOf(message)).toBe('Create 1 profile; hide repositories: octo/a, octo/b');
  });

  test('counts the kinds that fit and the changes after them', () => {
    const kinds = ['Create', 'Update', 'Rename', 'Delete', 'Move', 'Copy', 'Archive', 'Restore'].map(
      (action): ConfigChange => ({ action, noun: 'profile', nouns: 'profiles', name: `${action.toLowerCase()}-one` }),
    );
    const subject = subjectOf(configCommitMessage(kinds));

    expect(subject).toBe('Create 1 profile; update 1 profile; rename 1 profile and 5 more changes');
  });

  test('clips a single name too long for any subject', () => {
    const subject = subjectOf(configCommitMessage([createProfile('x'.repeat(200))]));

    expect(subject).toHaveLength(longestCommitSubject);
    expect(subject.endsWith('…')).toBe(true);
  });

  test('clips by character, never splitting an emoji', () => {
    const subject = subjectOf(configCommitMessage([createProfile('😀'.repeat(100))]));

    expect(Array.from(subject)).toHaveLength(longestCommitSubject);
    expect(subject).toBe(`Create profile: ${'😀'.repeat(longestCommitSubject - 17)}…`);
    expect(subject.isWellFormed()).toBe(true);
  });

  test('clips a counted clause whose qualifier alone is too long', () => {
    const folder = 'f'.repeat(80);
    const message = configCommitMessage(
      ['octo/a', 'octo/b'].map((name) => ({
        action: 'Move',
        noun: 'repository',
        nouns: 'repositories',
        nounQualifier: `to folder ${folder}`,
        name,
      })),
    );

    expect(subjectOf(message)).toHaveLength(longestCommitSubject);
    expect(subjectOf(message).startsWith('Move 2 repositories to folder ff')).toBe(true);
    expect(message.split('\n').slice(2)).toEqual([
      `- Move repository to folder ${folder}: octo/a`,
      `- Move repository to folder ${folder}: octo/b`,
    ]);
  });

  test('counts in the words a change gives for counting', () => {
    const parts = ['assign lunchbox-labs/base', 'change full section ownership'].map((name): ConfigChange => ({
      action: 'Update',
      noun: 'profiles',
      nouns: 'profiles',
      nounQualifier: 'for repository lunchbox-labs/frontend-application',
      name,
      counted: { action: 'Make', noun: 'profile change', nouns: 'profile changes' },
    }));

    expect(subjectOf(configCommitMessage(parts))).toBe(
      'Make 2 profile changes for repository lunchbox-labs/frontend-application',
    );
  });

  test('stops the body at its longest and counts the rest', () => {
    const names = Array.from({ length: 120 }, (_, index) => `octo/repository-${index}`);
    const body = configCommitMessage(names.map(hide)).split('\n').slice(2);

    expect(body).toHaveLength(mostCommitBodyLines);
    expect(body.at(-1)).toBe(`- and ${120 - mostCommitBodyLines + 1} more`);
  });

  test('says files changed when nothing more is known', () => {
    expect(configCommitMessage([])).toBe('Update Repotted files');
  });
});

describe('profileFileChanges', () => {
  test('names profiles by their path without .yaml', () => {
    expect(
      configCommitMessage(
        profileFileChanges([
          { file: 'web/base.yaml', kind: 'update', contentId: 'a' },
          { file: 'api.yml', kind: 'create', contentId: 'b' },
          { file: 'old.yaml', kind: 'delete', contentId: 'c' },
        ]),
      ),
    ).toBe('Update profile: web/base; create profile: api; delete profile: old');
  });

  test('a delete and a create of the same content in one folder is a rename', () => {
    expect(
      profileFileChanges([
        { file: 'web/old.yaml', kind: 'delete', contentId: 'same' },
        { file: 'web/new.yaml', kind: 'create', contentId: 'same' },
      ]),
    ).toEqual([{ action: 'Rename', noun: 'profile', nouns: 'profiles', name: 'web/old to web/new' }]);
  });

  test('one into another folder is a move', () => {
    expect(
      configCommitMessage(
        profileFileChanges([
          { file: 'base.yaml', kind: 'delete', contentId: 'same' },
          { file: 'web/base.yaml', kind: 'create', contentId: 'same' },
        ]),
      ),
    ).toBe('Move profile: base to web/base');
  });

  test('the same content pairs before the same text with its references resolved', () => {
    expect(
      configCommitMessage(
        profileFileChanges([
          { file: 'a.yaml', kind: 'delete', contentId: 'one', textWithResolvedReferences: 'text' },
          { file: 'b.yaml', kind: 'delete', contentId: 'two', textWithResolvedReferences: 'text' },
          { file: 'web/b.yaml', kind: 'create', contentId: 'two', textWithResolvedReferences: 'text' },
          { file: 'web/a.yaml', kind: 'create', contentId: 'three', textWithResolvedReferences: 'text' },
        ]),
      ),
    ).toBe('Move profiles: a to web/a, b to web/b');
  });

  test('pairs each create with one delete at most', () => {
    expect(
      configCommitMessage(
        profileFileChanges([
          { file: 'a.yaml', kind: 'delete', contentId: 'same' },
          { file: 'b.yaml', kind: 'delete', contentId: 'same' },
          { file: 'c.yaml', kind: 'create', contentId: 'same' },
        ]),
      ),
    ).toBe('Rename profile: a to c; delete profile: b');
  });
});

describe('changes that follow from another', () => {
  const deleted = { action: 'Delete', noun: 'profile', nouns: 'profiles', name: 'base' };
  const taken = (count: number): ConfigChange[] =>
    Array.from({ length: count }, (_, index) => ({
      action: 'Remove profile base from',
      noun: 'repository',
      nouns: 'repositories',
      name: `octo/app-${index + 1}`,
    }));

  test('are named with it when everything fits', () => {
    expect(configCommitMessage([deleted], taken(1))).toBe(
      'Delete profile: base; remove profile base from repository: octo/app-1',
    );
  });

  test('are counted after its name otherwise, and listed in the body', () => {
    expect(configCommitMessage([deleted], taken(3))).toBe(
      [
        'Delete profile: base and 3 more changes',
        '',
        '- Delete profile: base',
        '- Remove profile base from repository: octo/app-1',
        '- Remove profile base from repository: octo/app-2',
        '- Remove profile base from repository: octo/app-3',
      ].join('\n'),
    );
  });

  test('stand alone when nothing else changed', () => {
    expect(configCommitMessage([], taken(1))).toBe('Remove profile base from repository: octo/app-1');
  });
});
