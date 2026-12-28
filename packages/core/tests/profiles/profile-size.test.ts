import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';

import { readProfileForEditing } from '../../src/profiles/editing.js';
import { exportProfile, readProfileImport } from '../../src/profiles/profile-export.js';
import { editProfile, listProfiles, parseProfile, resolveProfile } from '../../src/profiles/profile.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write } = await temporaryFolder();
const base = 'repository:\n  has_wiki: false\n';
const largest = `${base}#${'x'.repeat(1024 * 1024 - base.length - 2)}\n`;
const tooLarge = `${largest}\n`;
const problem = 'is larger than 1 MB, the most a profile file can hold';

test('a file over 1 MB lists with a problem, beside the others', async () => {
  await write('list/base.yaml', base);
  await write('list/large.yaml', largest);
  const file = await write('list/too-large.yaml', tooLarge);

  const listings = await listProfiles(path.join(directory, 'list'));

  expect(listings.map(({ name, problem: found }) => [name, found])).toEqual([
    ['base', null],
    ['large', null],
    ['too-large', `${file} ${problem}`],
  ]);
});

test('a file over 1 MB is not read, edited or exported, and neither is a profile that references one', async () => {
  const file = await write('read/large.yaml', tooLarge);
  await write('read/rules.yaml', `kind: ruleset\nrulesets: [{ name: Main }]\n#${tooLarge.slice(base.length)}`);
  const user = await write('read/user.yaml', 'references: { rulesets: [./rules.yaml] }\n');

  await expect(resolveProfile(file)).rejects.toThrow(`${file} ${problem}`);
  await expect(readProfileForEditing(file)).rejects.toThrow(`${file} ${problem}`);
  await expect(editProfile(file, [{ path: ['repository', 'has_wiki'], value: true }])).rejects.toThrow(problem);
  await expect(resolveProfile(user)).rejects.toThrow(`rules.yaml ${problem}`);
  await expect(exportProfile(user)).rejects.toThrow(`rules.yaml ${problem}`);
});

test('text over 1 MB is refused wherever it comes from', async () => {
  const file = await write('text/base.yaml', base);

  await expect(parseProfile(tooLarge, directory)).rejects.toThrow(`The profile ${problem}`);
  await expect(resolveProfile(file, tooLarge)).rejects.toThrow(`${file} ${problem}`);
  await expect(readProfileForEditing(file, tooLarge)).rejects.toThrow(`${file} ${problem}`);
  expect(() => readProfileImport(tooLarge)).toThrow(`The file ${problem}`);
});

test('a file over 1 MB can be corrected with shorter text', async () => {
  const file = await write('correct/large.yaml', tooLarge);

  expect((await readProfileForEditing(file, base)).profile).toEqual({ repository: { has_wiki: false } });
  await writeFile(file, base);
  expect((await resolveProfile(file)).profile).toEqual({ repository: { has_wiki: false } });
});
