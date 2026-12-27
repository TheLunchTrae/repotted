import { expect, test } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { type ProfileListing, Profiles } from '../../src/app/profiles/profiles.js';
import { AssignedProfiles } from '../../src/app/repositories/assigned-profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { readFile, rm, writeFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { drawn, writeFiles } from '../support/profile-files.js';

const ruleset = 'kind: ruleset\nrulesets: [{ name: Main }]\n';
const profile = 'repository:\n  has_wiki: false\n';

async function opened(files: Readonly<Record<string, string>>): Promise<{
  readonly profiles: Profiles;
  readonly kept: Record<string, unknown>;
  readonly listed: (path: string) => ProfileListing;
}> {
  await writeFiles(files);
  const browser = memory();
  const github = new FakeGitRepository();
  const profiles = new Profiles(github, browser, () => undefined);
  const preferences = new SharedPreferences(github, browser, () => undefined);
  profiles.trackUse(
    new AssignedProfiles(preferences, new RepositoryProfiles(preferences, profiles), { unfinishedWith: () => [] }),
  );
  await profiles.refresh();
  return {
    profiles,
    kept: browser.kept,
    listed: (path) => {
      const found = profiles.listings.value.find((listing) => profiles.pathOf(listing) === path);
      if (found === undefined) {
        throw new Error(`${path} should be listed.`);
      }
      return found;
    },
  };
}

test("a library shows its folders without where its files are, and none of the other pages'", async () => {
  const { profiles, listed } = await opened({
    'base.yaml': profile,
    'apps/web.yaml': 'references: { rulesets: [../definitions/ruleset/main.yaml, extra.yaml] }\n',
    'apps/extra.yaml': 'kind: ruleset\nrulesets: [{ name: Extra }]\n',
    'definitions/ruleset/main.yaml': ruleset,
    'definitions/environment/production.yaml': 'kind: environment\nenvironments: [{ name: production }]\n',
  });

  expect(await profiles.createFolder('ruleset', 'branches/shared', [listed('definitions/ruleset/main.yaml')])).toBe(
    undefined,
  );
  expect(await profiles.createFolder('environment', 'live')).toBeUndefined();

  // One kept beside profiles is in none of the library's folders, whatever folder of profiles it is in.
  expect(drawn(profiles.libraryTree('ruleset'))).toEqual(['extra', 'branches/ 1', '  shared/ 1', '    main']);
  expect(drawn(profiles.libraryTree('environment'))).toEqual(['production', 'live/ 0']);
  expect(drawn(profiles.libraryTree('actions-policy'))).toEqual([]);
  expect(drawn(profiles.tree.value)).toEqual(['base', 'apps/ 1', '  web']);
  expect(profiles.foldersIn('ruleset')).toEqual([
    'definitions/ruleset/branches',
    'definitions/ruleset/branches/shared',
  ]);
  expect(profiles.foldersIn(undefined)).toEqual(['apps']);
  expect(profiles.shownPathOf(listed('definitions/ruleset/branches/shared/main.yaml'))).toBe('branches/shared/main');
  expect(await readFile('/profiles/browser/apps/web.yaml', 'utf8')).toContain(
    '../definitions/ruleset/branches/shared/main.yaml',
  );
  expect(listed('apps/web.yaml').problem).toBeNull();
});

test('deleting a folder leaves what it held in the folder over it, with its own folders', async () => {
  const { profiles, kept } = await opened({
    'work/apps/web.yaml': profile,
    'work/apps/mobile/ios.yaml': profile,
    'work/base.yaml': profile,
  });
  await profiles.createFolder(undefined, 'work/apps/empty');
  profiles.toggleFolder('work/apps/mobile');

  expect(await profiles.deleteFolder('work/apps')).toBeUndefined();
  expect(drawn(profiles.tree.value)).toEqual(['work/ 3', '  base', '  web', '  empty/ 0', '  mobile/ 1 closed']);

  expect(await profiles.deleteFolder('work')).toBeUndefined();
  expect(drawn(profiles.tree.value)).toEqual(['base', 'web', 'empty/ 0', 'mobile/ 1 closed']);
  expect(kept['profile-folders']).toEqual([{ path: 'empty' }]);
});

test('deleting a folder whose profile would replace another changes nothing', async () => {
  const { profiles } = await opened({ 'base.yaml': profile, 'apps/Base.yaml': profile });

  expect(await profiles.deleteFolder('apps')).toBe('Base.yaml is already in the profiles folder.');

  expect(drawn(profiles.tree.value)).toEqual(['base', 'apps/ 1', '  Base']);
});

test('a folder with nothing in it is renamed with the empty folders in it, and stays closed', async () => {
  const { profiles, kept } = await opened({ 'base.yaml': profile });
  await profiles.createFolder(undefined, 'later');
  await profiles.createFolder(undefined, 'later/maybe');
  profiles.toggleFolder('later');

  expect(await profiles.renameFolder('later', 'someday')).toBeUndefined();

  expect(drawn(profiles.tree.value)).toEqual(['base', 'someday/ 0 closed']);
  expect(kept['profile-folders']).toEqual([{ path: 'someday' }, { path: 'someday/maybe' }]);
});

test('a folder needs a name of its own that a folder can have', async () => {
  const { profiles } = await opened({ 'base.yaml': profile, 'apps/web.yaml': profile });
  await profiles.createFolder('ruleset', 'Branches');

  expect(await profiles.createFolder(undefined, '  ')).toBe('Give the folder a name.');
  expect(await profiles.createFolder(undefined, 'apps')).toBe('There is already a folder named apps.');
  expect(await profiles.createFolder(undefined, 'Apps/new')).toBe('There is already a folder named apps.');
  expect(await profiles.createFolder('ruleset', 'branches')).toBe('There is already a folder named Branches.');
  expect(await profiles.createFolder(undefined, '../out')).toBe('../out is not a folder a profile can go in.');
  expect(await profiles.createFolder(undefined, 'base.yaml')).toBe("base.yaml is a profile, so it can't be a folder.");
  expect(await profiles.createFolder(undefined, 'Definitions/ruleset')).toMatch(/keeps reusable items/u);
  expect(await profiles.renameFolder('apps', '')).toBe('Give the folder a name.');
  expect(await profiles.renameFolder('apps', 'definitions')).toMatch(/keeps reusable items/u);
  // Every library has names of its own.
  expect(await profiles.createFolder('ruleset', 'apps')).toBeUndefined();
});

test('the folder of the libraries is no folder of profiles, whatever is in it', async () => {
  const { profiles, kept, listed } = await opened({
    'base.yaml': profile,
    'definitions/ruleset/main.yaml': ruleset,
    'definitions/ruleset/broken.yaml': 'kind: [',
    'definitions/ruleset/by-hand.yaml': profile,
  });

  expect(drawn(profiles.tree.value)).toEqual(['base', 'broken', 'by-hand']);
  expect(await profiles.remove([listed('definitions/ruleset/broken.yaml')])).toBeUndefined();
  expect(await profiles.move([listed('definitions/ruleset/by-hand.yaml')], '')).toBeUndefined();

  expect(drawn(profiles.tree.value)).toEqual(['base', 'by-hand']);
  expect(profiles.foldersIn(undefined)).toEqual([]);
  expect(kept['profile-folders']).toBeUndefined();
  for (const name of ['definitions', 'definitions/ruleset', 'definitions/ruleset/apps']) {
    expect(await profiles.createFolder(undefined, name, [listed('base.yaml')])).toMatch(/keeps reusable items/u);
  }
});

test('a folder of profiles that also holds a definition is renamed and deleted without it', async () => {
  const { profiles, listed } = await opened({
    'teams/web.yaml': 'references: { rulesets: [main.yaml] }\n',
    'teams/main.yaml': ruleset,
    'shared/other.yaml': 'kind: ruleset\nrulesets: [{ name: Other }]\n',
  });

  // Holding only a definition, it isn't on the Profiles page, so it can be made there.
  expect(profiles.foldersIn(undefined)).toEqual(['teams']);
  expect(await profiles.createFolder(undefined, 'shared')).toBeUndefined();
  expect(await profiles.renameFolder('teams', 'groups')).toBeUndefined();
  expect(listed('groups/web.yaml').problem).toBeNull();
  expect(await profiles.deleteFolder('groups')).toBeUndefined();
  expect(await profiles.deleteFolder('shared')).toBeUndefined();

  expect(drawn(profiles.tree.value)).toEqual(['web']);
  expect(profiles.listings.value.map((listing) => profiles.pathOf(listing)).toSorted()).toEqual([
    'shared/other.yaml',
    'teams/main.yaml',
    'web.yaml',
  ]);
  expect(listed('web.yaml').problem).toBeNull();
});

test('a folder takes along only what its page shows, and says which file it cannot read is in the way', async () => {
  const { profiles, listed } = await opened({
    'teams/web.yaml': profile,
    'teams/wrong.yaml': 'kind: ruleset\nrulesets: [{ nme: x }]\n',
    'definitions/ruleset/branches/main.yaml': ruleset,
    'definitions/ruleset/branches/by-hand.yaml': profile,
  });

  expect(await profiles.renameFolder('teams', 'groups')).toBeUndefined();
  expect(await profiles.renameFolder('definitions/ruleset/branches', 'shared')).toBeUndefined();

  expect(profiles.listings.value.map((listing) => profiles.pathOf(listing)).toSorted()).toEqual([
    'definitions/ruleset/branches/by-hand.yaml',
    'definitions/ruleset/shared/main.yaml',
    'groups/web.yaml',
    'teams/wrong.yaml',
  ]);

  await writeFile(listed('groups/web.yaml').file, 'kind: [');
  await profiles.refresh();
  expect(await profiles.renameFolder('groups', 'teams')).toBe("web doesn't load, so it can't be moved. Fix it first.");
});

test('a folder is not deleted into one of its name, nor changed once it is gone', async () => {
  const { profiles } = await opened({ 'Apps/x.yaml': profile, 'Apps/Apps/x.yaml': profile, 'Old/y.yaml': profile });
  await profiles.createFolder(undefined, 'shared');
  await profiles.createFolder(undefined, 'Old/Shared');

  expect(await profiles.deleteFolder('Apps')).toBe(
    'x.yaml is in Apps and in Apps/Apps. Move or rename one of them first.',
  );
  expect(await profiles.deleteFolder('Old')).toBe('There is already a folder named shared.');
  expect(await profiles.renameFolder('Gone', 'Here')).toBe('Gone is no longer there.');
});

test('a search shows a folder it names though the folder is empty, and hides the other empty ones', async () => {
  const { profiles } = await opened({ 'base.yaml': profile });
  await profiles.createFolder(undefined, 'Later');
  await profiles.createFolder(undefined, 'Other');

  profiles.search.value = 'late';
  expect(drawn(profiles.tree.value)).toEqual(['Later/ 0']);
  profiles.search.value = 'base';
  expect(drawn(profiles.tree.value)).toEqual(['base']);
});

test('folders saved elsewhere in a way this version cannot read count as none', async () => {
  const { profiles, kept } = await opened({ 'apps/web.yaml': profile });
  kept['profile-folders'] = ['apps', 'later'];
  expect(profiles.foldersIn(undefined)).toEqual(['apps']);

  kept['profile-folders'] = [{ path: 'later', order: 'web' }];
  await profiles.refresh();
  expect(profiles.foldersIn(undefined)).toEqual(['apps', 'later']);
});

test('a folder lists its files in the order chosen, later ones after them, and by name again once asked', async () => {
  const { profiles, kept, listed } = await opened({
    'apps/base.yaml': profile,
    'apps/mobile.yaml': profile,
    'apps/web.yaml': profile,
    'late.yaml': profile,
    'alpha.yaml': profile,
  });
  const [web, base, mobile] = ['web', 'base', 'mobile'].map((name) => listed(`apps/${name}.yaml`));
  if (web === undefined || base === undefined || mobile === undefined) {
    throw new Error('All three should be listed.');
  }

  expect(await profiles.reorder('apps', [web, base, mobile])).toBeUndefined();
  expect(kept['profile-folders']).toEqual([{ path: 'apps', order: ['web.yaml', 'base.yaml', 'mobile.yaml'] }]);
  expect(await profiles.move([listed('late.yaml'), listed('alpha.yaml')], 'apps')).toBeUndefined();
  expect(drawn(profiles.tree.value)).toEqual(['apps/ 5', '  web', '  base', '  mobile', '  alpha', '  late']);

  expect(await profiles.renameFolder('apps', 'services')).toBeUndefined();
  profiles.search.value = 'services';
  expect(drawn(profiles.tree.value)).toEqual(['services/ 5', '  web', '  base', '  mobile', '  alpha', '  late']);
  profiles.search.value = 'late';
  expect(profiles.orderIn('services').chosen?.map((listing) => listing.name)).toEqual([
    'web',
    'base',
    'mobile',
    'alpha',
    'late',
  ]);
  profiles.search.value = '';

  expect(await profiles.reorder('services', undefined)).toBeUndefined();
  expect(drawn(profiles.tree.value)).toEqual(['services/ 5', '  alpha', '  base', '  late', '  mobile', '  web']);
  expect(kept['profile-folders']).toEqual([{ path: 'services' }]);
  expect(await profiles.reorder('apps', [])).toBe('apps is no longer there.');
});

test('profiles dropped on a folder move into it, or out of every folder, with the selected ones', async () => {
  const { profiles, listed } = await opened({
    'alpha.yaml': profile,
    'apps/base.yaml': profile,
    'apps/desktop/mac.yaml': profile,
    'apps/desktop/windows.yaml': profile,
    'definitions/ruleset/main.yaml': ruleset,
  });
  const draggedFrom = (path: string): readonly ProfileListing[] => profiles.draggedWith(undefined, listed(path).file);
  const [alpha, base, mac] = [
    draggedFrom('alpha.yaml'),
    draggedFrom('apps/base.yaml'),
    draggedFrom('apps/desktop/mac.yaml'),
  ];

  expect(['apps', 'apps/desktop', ''].map((folder) => profiles.dropOnFolder(folder, alpha))).toEqual([
    'move',
    'move',
    undefined,
  ]);
  expect(['apps', 'apps/desktop', ''].map((folder) => profiles.dropOnFolder(folder, mac))).toEqual([
    'move',
    'reorder',
    'move',
  ]);
  expect(profiles.dropOnFolder('gone', alpha)).toBeUndefined();
  expect(profiles.dropOnFolder('apps', [])).toBeUndefined();

  profiles.selectForBatch([listed('definitions/ruleset/main.yaml'), ...base, ...mac], true);
  profiles.toggleFolder('apps/desktop');
  expect(draggedFrom('alpha.yaml')).toEqual(alpha);
  const selected = draggedFrom('apps/base.yaml');
  expect(selected.map(({ name }) => name)).toEqual(['base', 'mac']);
  expect(profiles.dropOnFolder('apps', selected)).toBe('move');
  expect(profiles.dropOnFolder('', selected)).toBe('move');
});

test('profiles dropped between others go there, and what a search leaves out keeps its order', async () => {
  const { profiles, listed } = await opened({
    'apps/a.yaml': profile,
    'apps/b.yaml': profile,
    'apps/c-late.yaml': profile,
    'apps/d.yaml': profile,
    'apps/e-late.yaml': profile,
    'apps/desktop/late.yaml': profile,
  });
  const afterDrop = (names: readonly string[], rowsAbove: number): readonly string[] | undefined =>
    profiles
      .orderAfterDrop(
        'apps',
        names.map((name) => listed(`apps/${name}.yaml`)),
        rowsAbove,
      )
      ?.map(({ name }) => name);

  expect(afterDrop(['d'], 1)).toEqual(['a', 'd', 'b', 'c-late', 'e-late']);
  expect(afterDrop(['a', 'd'], 5)).toEqual(['b', 'c-late', 'e-late', 'a', 'd']);
  expect(afterDrop(['b'], 1)).toBeUndefined();
  expect(afterDrop(['b'], 2)).toBeUndefined();

  profiles.search.value = 'late';
  expect(afterDrop(['e-late'], 0)).toEqual(['a', 'b', 'e-late', 'c-late', 'd']);
  expect(afterDrop(['c-late'], 2)).toEqual(['a', 'b', 'd', 'e-late', 'c-late']);

  const order = profiles.orderAfterDrop('apps', [listed('apps/e-late.yaml')], 0);
  expect(await profiles.reorder('apps', order)).toBeUndefined();
  expect(drawn(profiles.tree.value)).toEqual(['apps/ 3', '  e-late', '  c-late', '  desktop/ 1', '    late']);
});

test('rulesets dropped into order while the page shows one type go beside the ones it shows', async () => {
  const tagRuleset = 'kind: ruleset\nrulesets: [{ name: Tags, target: tag }]\n';
  const work = 'definitions/ruleset/work';
  const { profiles, listed } = await opened({
    [`${work}/a-tag.yaml`]: tagRuleset,
    [`${work}/b.yaml`]: ruleset,
    [`${work}/c-tag.yaml`]: tagRuleset,
    [`${work}/d.yaml`]: ruleset,
  });
  profiles.rulesetTypeShown.value = 'tag';

  const order = profiles.orderAfterDrop(work, [listed(`${work}/c-tag.yaml`)], 0);

  expect(order?.map(({ name }) => name)).toEqual(['c-tag', 'a-tag', 'b', 'd']);
});

test('folders in the same one are listed in the order chosen for them, with later ones last', async () => {
  const { profiles, kept, listed } = await opened({
    'alpha/one.yaml': profile,
    'beta/two.yaml': profile,
    'beta/inner a/three.yaml': profile,
    'beta/inner b/four.yaml': profile,
    'gamma/five.yaml': profile,
    'definitions/ruleset/work/main.yaml': ruleset,
  });
  expect(profiles.folderOrderIn('')).toEqual({ byName: ['alpha', 'beta', 'gamma'], chosen: undefined });

  expect(await profiles.reorderFolders('', ['gamma', 'beta', 'alpha'])).toBeUndefined();
  expect(await profiles.reorderFolders('beta', ['beta/inner b', 'beta/inner a'])).toBeUndefined();
  expect(await profiles.createFolder(undefined, 'aardvark')).toBeUndefined();
  expect(await profiles.reorder('beta', [listed('beta/two.yaml')])).toBeUndefined();
  expect(await profiles.renameFolder('gamma', 'zeta')).toBeUndefined();

  expect(profiles.foldersIn(undefined)).toEqual(['zeta', 'beta', 'beta/inner b', 'beta/inner a', 'alpha', 'aardvark']);
  expect(profiles.folderOrderIn('').byName).toEqual(['aardvark', 'alpha', 'beta', 'zeta']);
  expect(drawn(profiles.tree.value).filter((line) => line.includes('/'))).toEqual([
    'zeta/ 1',
    'beta/ 3',
    '  inner b/ 1',
    '  inner a/ 1',
    'alpha/ 1',
    'aardvark/ 0',
  ]);
  expect(profiles.foldersIn('ruleset')).toEqual(['definitions/ruleset/work']);

  expect(await profiles.deleteFolder('beta')).toBeUndefined();
  expect(profiles.foldersIn(undefined)).toEqual(['zeta', 'alpha', 'aardvark', 'inner a', 'inner b']);

  expect(await profiles.reorderFolders('', undefined)).toBeUndefined();
  expect(profiles.folderOrderIn('').chosen).toBeUndefined();
  expect(kept['profile-folders']).toEqual(
    ['aardvark', 'alpha', 'inner a', 'inner b', 'zeta'].map((path) => ({ path })),
  );
});

test('folders of shared variables are put in an order of their own', async () => {
  const { profiles } = await opened({
    'definitions/variable/Apple/TEAM.yaml': 'kind: variable\nvariables: [{ name: TEAM, value: A1 }]\n',
  });
  expect(await profiles.createFolder('variable', 'Google')).toBeUndefined();

  expect(
    await profiles.reorderFolders('definitions/variable', [
      'definitions/variable/Google',
      'definitions/variable/Apple',
    ]),
  ).toBeUndefined();

  expect(drawn(profiles.libraryTree('variable'))).toEqual(['Google/ 0', 'Apple/ 1', '  TEAM']);
});

test('a folder that is there only for the empty one in it is put in order too', async () => {
  const { profiles } = await opened({ 'alpha/a.yaml': profile, 'beta/b.yaml': profile });
  expect(await profiles.createFolder(undefined, 'gamma/desktop')).toBeUndefined();

  expect(await profiles.reorderFolders('', ['gamma', 'beta', 'alpha'])).toBeUndefined();

  expect(profiles.foldersIn(undefined)).toEqual(['gamma', 'gamma/desktop', 'beta', 'alpha']);
});

test('a deleted folder takes its order with it, and leaves the order of the folder over it', async () => {
  const { profiles, kept, listed } = await opened({
    'definitions/ruleset/work/a.yaml': ruleset,
    'definitions/ruleset/work/b.yaml': ruleset,
    'definitions/ruleset/work/branches/c.yaml': ruleset,
    'definitions/ruleset/work/branches/d.yaml': ruleset,
  });
  const work = 'definitions/ruleset/work';
  await profiles.reorder(work, [listed(`${work}/b.yaml`), listed(`${work}/a.yaml`)]);
  await profiles.reorder(`${work}/branches`, [listed(`${work}/branches/d.yaml`), listed(`${work}/branches/c.yaml`)]);

  expect(await profiles.deleteFolder(`${work}/branches`)).toBeUndefined();

  expect(drawn(profiles.libraryTree('ruleset'))).toEqual(['work/ 4', '  b', '  a', '  c', '  d']);
  expect(kept['profile-folders']).toEqual([{ path: work, order: ['b.yaml', 'a.yaml'] }]);
});

test('deleting an empty folder made inside another leaves the other', async () => {
  const { profiles } = await opened({ 'base.yaml': profile });
  await profiles.createFolder(undefined, 'work/apps');
  await profiles.createFolder('ruleset', 'work/apps');

  expect(await profiles.deleteFolder('work/apps')).toBeUndefined();
  expect(await profiles.deleteFolder('definitions/ruleset/work/apps')).toBeUndefined();

  expect(profiles.foldersIn(undefined)).toEqual(['work']);
  expect(profiles.foldersIn('ruleset')).toEqual(['definitions/ruleset/work']);
});

test('putting a folder in order changes no file, and keeps the place of one its page cannot list', async () => {
  const written = 'references: { rulesets: [./definitions/ruleset/work/a.yaml] }\n';
  const { profiles, kept, listed } = await opened({
    'other.yaml': written,
    'definitions/ruleset/work/a.yaml': ruleset,
    'definitions/ruleset/work/b.yaml': ruleset,
    'definitions/ruleset/work/c.yaml': ruleset,
    'definitions/ruleset/work/gone.yaml': ruleset,
  });
  const work = 'definitions/ruleset/work';
  const [a, b, c, gone] = ['a', 'b', 'c', 'gone'].map((name) => listed(`${work}/${name}.yaml`));
  if (a === undefined || b === undefined || c === undefined || gone === undefined) {
    throw new Error('All four should be listed.');
  }
  await profiles.reorder(work, [c, gone, a, b]);
  await writeFile(c.file, 'kind: [');
  await rm(gone.file);
  await profiles.refresh();

  expect(await profiles.reorder(work, [b, a])).toBeUndefined();

  expect(kept['profile-folders']).toEqual([{ path: work, order: ['c.yaml', 'b.yaml', 'a.yaml'] }]);
  expect(await readFile('/profiles/browser/other.yaml', 'utf8')).toBe(written);
});
