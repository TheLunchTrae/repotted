import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

import { closestKnownKey } from '../../src/profiles/closest-known-key.js';
import {
  changeOwnerType,
  editProfile,
  listProfiles,
  parseProfile,
  previewProfile,
  resolveProfile,
} from '../../src/profiles/profile.js';
import { profileFileJsonSchema } from '../../src/profiles/schema.js';
import { editStagedApply, planStagedApply, resolveStagedApply } from '../../src/staging/staged.js';
import { FakeGitHub } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write } = await temporaryFolder();

test.each([
  ['rulset', 'rulesets'],
  ['ruleset', 'rulesets'],
  ['has_wikii', 'has_wiki'],
  ['hasWiki', 'has_wiki'],
  ['delete_branch_on_marge', 'delete_branch_on_merge'],
  ['lables', 'labels'],
  ['nmae', 'name'],
  ['x', undefined],
  ['mystery', undefined],
  ['', undefined],
  ['r'.repeat(5000), undefined],
])('the known key closest to %s is %s', (key, closest) => {
  const known = ['repository', 'rulesets', 'labels', 'name', 'has_wiki', 'has_issues', 'delete_branch_on_merge'];
  expect(closestKnownKey(key, known)).toBe(closest);
});

describe('a file with an unknown key is refused', () => {
  test.each([
    ['rulset: [{ name: Main }]', 'rulset', 'rulesets'],
    ['repository: { has_wikii: true }', 'repository.has_wikii', 'has_wiki'],
    [
      'actions: { selected_actions: { verfied_allowed: true } }',
      'actions.selected_actions.verfied_allowed',
      'verified_allowed',
    ],
    ['rulesets: [{ name: A }, { name: Main, enforcment: active }]', 'rulesets[1].enforcment', 'enforcement'],
    [
      'rulesets: [{ name: Main, rules: [{ type: deletion, paramters: {} }] }]',
      'rulesets[0].rules[0].paramters',
      'parameters',
    ],
    ['environments: [{ name: npm, varaibles: [] }]', 'environments[0].varaibles', 'variables'],
    ["variables: [{ name: A, value: '1', valeu: '2' }]", 'variables[0].valeu', 'value'],
    ['drafts: { repository: { has_wikii: true } }', 'drafts.repository.has_wikii', 'has_wiki'],
  ])('%s', async (text, at, closest) => {
    const file = await write('misspelled.yaml', `${text}\n`);

    const failure = await resolveProfile(file).catch((error: unknown) => error);

    const key = at.slice(at.lastIndexOf('.') + 1);
    expect(String(failure)).toContain(
      `${file} is not a valid profile:\n✖ Unrecognized key: "${key}". Did you mean "${closest}"?\n  → at ${at}`,
    );
    await expect(parseProfile(text, directory)).rejects.toThrow(`Did you mean "${closest}"?`);
  });

  test.each([
    ['repository: { allow_squash_merge: true }', 'Did you mean "merge.allow_squash_merge"?'],
    ['drafts: { repository: { allow_squash_merge: true } }', 'Did you mean "drafts.merge.allow_squash_merge"?'],
    ['drafts: { repository: { merge: {} } }', 'Did you mean "drafts.merge"?'],
    ['repository: { rulesets: [{ name: Main }] }', 'Did you mean "rulesets" at the top level?'],
    ['references: { ruleset: [main.yaml] }', 'Did you mean "rulesets"?'],
    ['environments: [{ name: npm, references: { varaibles: [a.yaml] } }]', 'Did you mean "variables"?'],
  ])('%s, with where the key goes', async (text, suggestion) => {
    await expect(parseProfile(text, directory)).rejects.toThrow(`. ${suggestion}\n`);
  });

  test.each([
    ['pages: { enabled: false }', 'pages.enabled'],
    ['rulesets: [{ name: Main, source: lunch/app }]', 'rulesets[0].source'],
    ['rulesets: [{ name: Main, kind: branch }]', 'rulesets[0].kind'],
    ["variables: [{ name: A, value: '1', visibility: all }]", 'variables[0].visibility'],
  ])('%s, without suggesting an unrelated setting', async (text, at) => {
    await expect(parseProfile(text, directory)).rejects.toThrow(`"\n  → at ${at}`);
  });

  test('without suggesting a key that is refused too', async () => {
    await expect(parseProfile('extend: base.yaml', directory)).rejects.toThrow('Unrecognized key: "extend"\n');
  });

  test('beside the other problems it has', async () => {
    const file = await write('two-problems.yaml', 'rulesets: [{ nmae: Main }]\nmystery: 1\n');

    await expect(resolveProfile(file)).rejects.toThrow(
      /Unrecognized key: "mystery"\n[\s\S]*Unrecognized key: "nmae"\. Did you mean "name"\?[\s\S]*at rulesets\[0\]\.name$/u,
    );
  });

  test('when it is a definition another file references', async () => {
    const definition = await write('definitions/main.yaml', 'kind: ruleset\nrulesets: [{ name: Main, targte: tag }]\n');
    const file = await write('references.yaml', 'references: { rulesets: [definitions/main.yaml] }\n');

    await expect(resolveProfile(file)).rejects.toThrow(
      `${definition} is not a valid profile:\n✖ Unrecognized key: "targte". Did you mean "target"?`,
    );
  });

  test('and listed with the problem', async () => {
    await write('listed/app.yaml', 'rulset: []\n');

    const [listing] = await listProfiles(path.join(directory, 'listed'));

    expect(listing?.problem).toContain('Unrecognized key: "rulset"');
  });

  test('and stays as it is when an edit of anything else would drop the key', async () => {
    const text = 'rulset: [{ name: Main }]\nrepository: { has_wiki: true }\n';
    const file = await write('edited.yaml', text);
    const edits = [{ path: ['repository', 'has_wiki'], value: false }];

    await expect(editProfile(file, edits)).rejects.toThrow('Unrecognized key: "rulset"');
    await expect(previewProfile(file, edits)).rejects.toThrow('Unrecognized key: "rulset"');
    await expect(changeOwnerType(file, 'user')).rejects.toThrow('Unrecognized key: "rulset"');
    expect(await readFile(file, 'utf8')).toBe(text);
  });

  test('before an edit writes one', async () => {
    const file = await write('edit-adds.yaml', 'rulesets: [{ name: Main }]\n');

    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Main', entry: { name: 'Main', enforcment: 'active' } }]),
    ).rejects.toThrow('Did you mean "enforcement"?');
    expect(await readFile(file, 'utf8')).toBe('rulesets: [{ name: Main }]\n');
  });

  test('when it is a staged apply, at any level', async () => {
    const section = await write('staged-section.yaml', 'apply_to: lunch/app\nrulset: []\n');
    const text = 'apply_to: lunch/app\nrulesets: [{ name: Main, enforcment: active }]\n';
    const nested = await write('staged-nested.yaml', text);

    await expect(resolveStagedApply(section)).rejects.toThrow('Unrecognized key: "rulset". Did you mean "rulesets"?');
    await expect(planStagedApply(new FakeGitHub(), nested)).rejects.toThrow('Did you mean "enforcement"?');
    await expect(editStagedApply(nested, [{ path: ['repository', 'has_wiki'], value: false }])).rejects.toThrow(
      'Did you mean "enforcement"?',
    );
    expect(await readFile(nested, 'utf8')).toBe(text);
  });
});

test('a key that another kind of the same entry has is no mistake', async () => {
  const file = await write(
    'unused.yaml',
    'rulesets: [{ name: Main, absent: true, target: branch }]\npages: { absent: true, build_type: workflow }\n',
  );

  expect((await resolveProfile(file)).profile).toEqual({
    rulesets: [{ name: 'Main', absent: true }],
    pages: { absent: true },
  });
  await expect(
    resolveProfile(await write('not-used.yaml', 'rulesets: [{ name: Main, absent: true, targte: branch }]\n')),
  ).rejects.toThrow('Unrecognized key: "targte"');
});

test('names an organization or GitHub gives are no mistake', async () => {
  const text =
    'custom_properties: { team: web }\nrulesets: [{ name: Main, rules: [{ type: new_rule, parameters: { new: 1 } }], conditions: { new: { a: 1 } } }]\n';

  expect((await parseProfile(text, directory)).profile).toEqual(parse(text));
});

test('the JSON Schema refuses an unknown key where the profile does', () => {
  const closed = (at: readonly string[]): unknown =>
    at.reduce<unknown>((value, key) => Reflect.get(Object(value), key), profileFileJsonSchema());

  expect(closed(['additionalProperties'])).toBe(false);
  expect(closed(['properties', 'repository', 'additionalProperties'])).toBe(false);
  expect(closed(['properties', 'custom_properties', 'additionalProperties'])).not.toBe(false);
});
