import { expect, test } from 'vitest';

import {
  isVariablePath,
  joinedParts,
  nounsOfAssigned,
  outcomesOfAssigning,
  partsOf,
  withAssigned,
} from '../../src/app/repositories/assigned-variables.js';
import { shownProfileName } from '../../src/app/repositories/repository-profiles.js';

const team = 'definitions/variable/TEAM.yaml';
const key = 'definitions/variable/ios/KEY.yaml';

test('a variable is told by its library, and named from there', () => {
  expect(['base.yaml', team, key, 'definitions/ruleset/TEAM.yaml'].map(isVariablePath)).toEqual([
    false,
    true,
    true,
    false,
  ]);
  expect([team, key, 'web/base.yaml'].map(shownProfileName)).toEqual(['TEAM', 'ios/KEY', 'web/base']);
});

test('saving either half puts the profiles first, then the variables, each in its order', () => {
  const saved = ['base.yaml', 'web.yaml', team];

  expect(joinedParts(saved, { profiles: ['web.yaml', 'ci.yaml', 'base.yaml'], variables: [team] })).toEqual([
    'web.yaml',
    'ci.yaml',
    'base.yaml',
    team,
  ]);
  expect(joinedParts(saved, { profiles: ['base.yaml', 'web.yaml'], variables: [team, key] })).toEqual([...saved, key]);
  expect(joinedParts([team], { profiles: ['base.yaml'], variables: [team] })).toEqual(['base.yaml', team]);
  expect(joinedParts(saved, { profiles: [], variables: [] })).toEqual([]);
});

test('a variable saved before a profile stays before it, whichever half is saved', () => {
  const saved = ['base.yaml', team, 'web.yaml'];

  expect(joinedParts(saved, { profiles: ['base.yaml', 'web.yaml', 'ci.yaml'], variables: [team, key] })).toEqual([
    'base.yaml',
    team,
    'web.yaml',
    'ci.yaml',
    key,
  ]);
  expect(joinedParts(saved, { profiles: ['web.yaml'], variables: [team] })).toEqual([team, 'web.yaml']);
  expect(joinedParts(saved, { profiles: ['base.yaml'], variables: [team] })).toEqual(['base.yaml', team]);
});

test('a variable keeps what it wins over and loses to, whichever profiles come before it now', () => {
  const saved = ['p1', team, 'p2'];
  const withProfiles = (...profiles: string[]): readonly string[] =>
    joinedParts(saved, { profiles, variables: [team] });

  expect(withProfiles('new', 'p1', 'p2')).toEqual(['new', 'p1', team, 'p2']);
  expect(withProfiles('p1', 'new', 'p2')).toEqual(['p1', 'new', team, 'p2']);
  expect(withProfiles('p2', 'p1')).toEqual(['p2', 'p1', team]);
  expect(joinedParts(['p1', team, 'p2', 'p3'], { profiles: ['p2', 'p3', 'p1'], variables: [team] })).toEqual([
    team,
    'p2',
    'p3',
    'p1',
  ]);
});

test('a profile added goes before the variables, and what is there already stays where it is', () => {
  expect(withAssigned(['base.yaml', team], [key, 'web.yaml', team], isVariablePath)).toEqual([
    'base.yaml',
    'web.yaml',
    team,
    key,
  ]);
});

test('a variable is added only when no other in the list, or picked before it, has its name on GitHub', () => {
  const names: Readonly<Record<string, string>> = { [team]: 'TEAM', [key]: 'KEY', 'other/TEAM.yaml': 'TEAM' };
  const outcomesIn = (assigned: readonly string[]) =>
    Object.fromEntries(
      outcomesOfAssigning(assigned, [key, 'other/TEAM.yaml', team], (path) => names[path] ?? path, isVariablePath),
    );

  expect(outcomesIn(['KEY.yaml'])).toEqual({ [key]: 'added', 'other/TEAM.yaml': 'added', [team]: 'name-also-picked' });
  expect(outcomesIn([team])).toEqual({
    [key]: 'added',
    'other/TEAM.yaml': 'name-taken-there',
    [team]: 'already-there',
  });
});

test('names what is assigned as profiles, variables, or both', () => {
  const nouns = (...paths: string[]): string => nounsOfAssigned(partsOf(paths, isVariablePath)).nouns;

  expect([nouns(), nouns('base.yaml'), nouns(team), nouns('base.yaml', team)]).toEqual([
    'profiles',
    'profiles',
    'variables',
    'profiles and variables',
  ]);
});
