import { resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';

import { FakeGitHub, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { memory } from '../support/preferences.js';

test('captures only the selected ruleset and leaves a missing target unsaved', async () => {
  const github = new FakeGitHub({
    rulesets: [
      liveRuleset(1, 'Main'),
      { id: 2, name: 'Release', target: 'tag', enforcement: 'evaluate', bypass_actors: [], rules: [] },
    ],
  });
  const profiles = new Profiles(github, memory(), () => undefined);
  await profiles.refresh();
  const capture = {
    name: 'release',
    folder: '',
    definitionKind: 'ruleset' as const,
    targetName: 'Release',
    start: { kind: 'repository' as const, repository: 'lunch/app' },
    ownerType: undefined,
  };
  expect(await profiles.create(capture)).toBeUndefined();
  expect((await resolveProfile('/profiles/browser/release.yaml')).profile).toEqual({
    owner_type: 'organization',
    rulesets: [{ name: 'Release', target: 'tag', enforcement: 'evaluate', bypass_actors: [], rules: [] }],
  });
  expect(await profiles.create({ ...capture, name: 'missing', targetName: 'Missing' })).toContain('Missing');
  expect(profiles.listings.value.some((listing) => listing.name === 'missing')).toBe(false);
  expect(github.writes).toEqual([]);
});
