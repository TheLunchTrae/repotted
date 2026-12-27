import { effect } from '@preact/signals';
import { expect, test, vi } from 'vitest';

import { preferencesFile, SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { profileFoldersKey } from '../../src/app/profiles/profile-folders.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { AssignedProfiles } from '../../src/app/repositories/assigned-profiles.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { memory } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';
import { drawn, listed } from '../support/profile-files.js';
import { SlowRepository } from '../support/slow-repository.js';

const profile = 'repository: { has_wiki: false }\n';
const ruleset = 'kind: ruleset\nrulesets: [{ name: Main, target: branch }]\n';
const tagRuleset = ruleset.replace('branch', 'tag');
const unreachable = "GitHub can't be reached.";
const ignore = (): void => undefined;

async function openedFrom(github: SlowRepository): Promise<Profiles> {
  const browser = memory({ 'profiles-source': { kind: 'repository', repository: 'lunch/config', path: '' } });
  const profiles = new Profiles(github, browser, ignore);
  const preferences = new SharedPreferences(github, browser, ignore);
  profiles.trackUse(
    new AssignedProfiles(preferences, new RepositoryProfiles(preferences, profiles), { unfinishedWith: () => [] }),
  );
  await preferences.use(profiles.source.value);
  await profiles.refresh();
  return profiles;
}

async function opened(
  paths: readonly string[],
  savedFolders: readonly unknown[] = [],
): Promise<{ readonly github: SlowRepository; readonly profiles: Profiles }> {
  const github = new SlowRepository();
  github.write({
    ...Object.fromEntries(
      paths.map((path) => [
        path,
        path.includes('/tags/') ? tagRuleset : path.startsWith('definitions/') ? ruleset : profile,
      ]),
    ),
    ...(savedFolders.length === 0 ? {} : { [preferencesFile]: JSON.stringify({ [profileFoldersKey]: savedFolders }) }),
  });
  return { github, profiles: await openedFrom(github) };
}

function onPage(profiles: Profiles): string[] {
  return drawn(profiles.tree.value);
}

async function ended(profiles: Profiles): Promise<void> {
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.underWay.value).toEqual([]);
  });
}

/** What the page shows from now on, once for each time that it changes. */
function watched(profiles: Profiles): string[][] {
  const pages: string[][] = [];
  effect(() => {
    const page = onPage(profiles);
    if (JSON.stringify(page) !== JSON.stringify(pages.at(-1))) {
      pages.push(page);
    }
  });
  return pages;
}

test('a new folder is on the page at once, and goes again when GitHub refuses it', async () => {
  const { github, profiles } = await opened(['base.yaml']);
  github.hold();
  github.refuse(new Error(unreachable));

  expect(await profiles.createFolder(undefined, 'apps/desktop', [], ignore)).toBeUndefined();

  expect(onPage(profiles)).toEqual(['base', 'apps/ 0', '  desktop/ 0']);
  expect(profiles.foldersIn(undefined)).toEqual(['apps', 'apps/desktop']);
  expect(profiles.backgroundChanges.changeToFolder('apps/desktop')?.is).toBe('Creating');

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toBe(unreachable);
  expect(onPage(profiles)).toEqual(['base']);

  github.refuse(undefined);
  github.hold();
  const again = profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);
  expect(onPage(profiles)).toEqual(['base', 'apps/ 0', '  desktop/ 0']);
  github.release();
  await again;
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['base', 'apps/ 0', '  desktop/ 0']);
});

test('changes that wait in a row all show, and the page stays as it is while GitHub gets each', async () => {
  const { github, profiles } = await opened(
    ['base.yaml', 'site.yaml', 'apps/mobile/ios.yaml', 'apps/web.yaml', 'apps/cli.yaml', 'old/legacy.yaml'],
    [{ path: 'apps', order: ['web.yaml', 'cli.yaml'] }],
  );
  github.hold();

  expect(await profiles.createFolder(undefined, 'tools', [], ignore)).toBeUndefined();
  expect(await profiles.move([listed(profiles, 'base')], 'tools', ignore)).toBeUndefined();
  expect(await profiles.renameFolder('apps', 'services', ignore)).toBeUndefined();
  expect(await profiles.deleteFolder('old', ignore)).toBeUndefined();
  expect(await profiles.move([listed(profiles, 'site')], 'tools', ignore)).toBeUndefined();
  expect(await profiles.reorder('tools', [listed(profiles, 'site'), listed(profiles, 'base')], ignore)).toBeUndefined();

  const page = ['legacy', 'services/ 3', '  web', '  cli', '  mobile/ 1', '    ios', 'tools/ 2', '  site', '  base'];
  expect(onPage(profiles)).toEqual(page);
  expect(profiles.listings.value.map((listing) => profiles.pathOf(listing))).toContain('apps/web.yaml');

  const pages = watched(profiles);
  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(pages).toEqual([page]);
  expect(Object.keys(github.files()).filter((path) => path.endsWith('.yaml'))).toEqual(
    expect.arrayContaining(['legacy.yaml', 'services/web.yaml', 'tools/base.yaml', 'tools/site.yaml']),
  );
});

test('one that fails is taken back alone, and those after it stay', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/web.yaml']);
  github.write({ 'services/taken.yaml': profile });
  github.hold();
  await profiles.renameFolder('apps', 'services', ignore);
  await profiles.createFolder(undefined, 'tools', [listed(profiles, 'base')], ignore);
  expect(onPage(profiles)).toEqual(['services/ 1', '  web', 'tools/ 1', '  base']);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toMatchObject([
    { name: 'Rename profile folder: apps to services', progress: { status: 'failed' } },
  ]);
  expect(onPage(profiles)).toEqual(['apps/ 1', '  web', 'services/ 1', '  taken', 'tools/ 1', '  base']);
});

test('what is asked for is checked against what the page shows', async () => {
  const { github, profiles } = await opened(['apps/web.yaml', 'tools/web.yaml', 'base.yaml']);
  const at = (path: string): (typeof profiles.listings.value)[number] => {
    const found = profiles.listings.value.find((listing) => profiles.pathOf(listing) === path);
    expect(found).toBeDefined();
    return found!;
  };
  const fresh = (name: string, folder: string): Promise<string | undefined> =>
    profiles.create({ name, folder, start: { kind: 'empty' }, ownerType: undefined });
  github.hold();
  await profiles.createFolder(undefined, 'shared', [at('apps/web.yaml')], ignore);

  expect(await profiles.createFolder(undefined, 'Shared', [], ignore)).toBe('There is already a folder named shared.');
  expect(await profiles.createFolder(undefined, 'shared', [], ignore)).toBe('There is already a folder named shared.');
  expect(await profiles.move([at('tools/web.yaml')], 'shared', ignore)).toBe('web.yaml is already in shared.');
  expect(await profiles.createFolder(undefined, 'shared/web.yaml', [], ignore)).toBe(
    "shared/web.yaml is a profile, so it can't be a folder.",
  );
  expect(await fresh('new', 'shared')).toMatch(/^The folder shared is still being changed/u);
  expect(await fresh('web', 'apps')).toBe("web is still being moved or deleted. Try again once that's done.");

  expect(await profiles.move([at('tools/web.yaml')], 'apps', ignore)).toBeUndefined();
  expect(await profiles.createFolder(undefined, 'shared/desktop', [at('base.yaml')], ignore)).toBeUndefined();
  const page = onPage(profiles);
  expect(page).toEqual(['apps/ 1', '  web', 'shared/ 2', '  web', '  desktop/ 1', '    base', 'tools/ 0']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(page);
});

test('a folder that files are still on their way to can be renamed, and takes them along', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/web.yaml']);
  github.hold();
  await profiles.move([listed(profiles, 'base')], 'apps', ignore);

  expect(await profiles.renameFolder('apps', 'services', ignore)).toBeUndefined();
  expect(onPage(profiles)).toEqual(['services/ 2', '  base', '  web']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['services/ 2', '  base', '  web']);
});

test('a change tried again shows as made after those it now waits for', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/web.yaml']);
  github.refuse(new Error(unreachable));
  await profiles.move([listed(profiles, 'base')], 'apps', ignore);
  await ended(profiles);
  github.refuse(undefined);
  github.hold();
  await profiles.renameFolder('apps', 'services', ignore);

  const again = profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);
  const page = ['apps/ 1', '  base', 'services/ 1', '  web'];
  expect(onPage(profiles)).toEqual(page);

  github.release();
  await again;
  await ended(profiles);
  expect(onPage(profiles)).toEqual(page);
});

test('a folder can be given another name, or deleted, before GitHub has it', async () => {
  const { github, profiles } = await opened(['base.yaml']);
  github.hold();
  await profiles.createFolder(undefined, 'aps', [listed(profiles, 'base')], ignore);
  await profiles.createFolder(undefined, 'old', [], ignore);

  expect(await profiles.renameFolder('aps', 'apps', ignore)).toBeUndefined();
  expect(await profiles.deleteFolder('old', ignore)).toBeUndefined();
  expect(onPage(profiles)).toEqual(['apps/ 1', '  base']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['apps/ 1', '  base']);
});

test('what moved is listed where it is once GitHub has it, among those already there', async () => {
  const { github, profiles } = await opened(['charlie.yaml', 'apps/bravo.yaml', 'apps/delta.yaml', 'apps/old/a.yaml']);
  github.hold();
  await profiles.move([listed(profiles, 'charlie')], 'apps', ignore);

  const page = ['apps/ 4', '  bravo', '  charlie', '  delta', '  old/ 1', '    a'];
  expect(onPage(profiles)).toEqual(page);
  expect(profiles.orderIn('apps').byName.map(({ name }) => name)).toEqual(['bravo', 'charlie', 'delta']);
  const pages = watched(profiles);
  github.release();
  await ended(profiles);
  expect(pages).toEqual([page]);
});

test('a profile stays locked between two changes that take it along', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/web.yaml']);
  github.hold();
  await profiles.move([listed(profiles, 'base')], 'apps', ignore);
  await profiles.renameFolder('apps', 'services', ignore);
  const locked: boolean[] = [];
  effect(() => {
    const row = profiles.tree.value.folders[0]?.profiles[0];
    if (profiles.backgroundChanges.underWay.value.length > 0 && row !== undefined) {
      expect(row.name).toBe('base');
      locked.push(profiles.backgroundChanges.changeTo(row.file) !== undefined);
    }
  });

  github.release();
  await ended(profiles);

  expect(locked.length).toBeGreaterThan(2);
  expect(new Set(locked)).toEqual(new Set([true]));
  expect(onPage(profiles)).toEqual(['services/ 2', '  base', '  web']);
});

test('a folder cannot be deleted into the place of a profile that takes the one it had before', async () => {
  const { github, profiles } = await opened(['base.yaml', 'tools/base.yaml']);
  const [atRoot, inTools] = ['base.yaml', 'tools/base.yaml'].map((path) =>
    profiles.listings.value.filter((listing) => profiles.pathOf(listing) === path),
  );
  github.hold();
  await profiles.move(atRoot ?? [], 'apps', ignore);
  await profiles.move(inTools ?? [], '', ignore);

  expect(await profiles.deleteFolder('apps', ignore)).toBe('base.yaml is already in the profiles folder.');
});

test('a folder is not deleted while a profile that was to leave it first is still there', async () => {
  const { github, profiles } = await opened(['apps/web.yaml', 'apps/cli.yaml', 'tools/base.yaml']);
  github.write({ 'tools/web.yaml': profile });
  github.hold();
  await profiles.move([listed(profiles, 'web')], 'tools', ignore);
  await profiles.deleteFolder('apps', ignore);
  expect(onPage(profiles)).toEqual(['cli', 'tools/ 2', '  base', '  web']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value.map(({ progress }) => progress.problem)).toEqual([
    'web.yaml is already in tools.',
    'web was to leave apps first and is still there, so nothing was changed. Try again once it has left, or dismiss this and ask again to take it along.',
  ]);
  expect(Object.keys(github.files())).toEqual(expect.arrayContaining(['apps/cli.yaml', 'apps/web.yaml']));

  github.write({ 'tools/web.yaml': null });
  for (const { id } of profiles.backgroundChanges.list.value) {
    await profiles.backgroundChanges.tryAgain(id);
  }
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['cli', 'tools/ 2', '  base', '  web']);
});

test('a folder can be renamed after a profile in it made way for another of its name', async () => {
  const { github, profiles } = await opened(['web.yaml', 'apps/web.yaml']);
  const [atRoot, inApps] = ['', 'apps'].map((folder) =>
    profiles.listings.value.filter((listing) => listing.folder === folder),
  );
  github.hold();
  await profiles.move(inApps ?? [], 'tools', ignore);
  await profiles.move(atRoot ?? [], 'apps', ignore);
  await profiles.renameFolder('apps', 'services', ignore);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['services/ 1', '  web', 'tools/ 1', '  web']);
});

test('deleting a closed folder leaves an open one of its own name in it open', async () => {
  const { profiles } = await opened(['apps/apps/web.yaml']);
  profiles.toggleFolder('apps');
  await profiles.deleteFolder('apps', ignore);
  expect(onPage(profiles)).toEqual(['apps/ 1', '  web']);
  await ended(profiles);
});

test('a folder can be deleted after a profile in it made way for another by being deleted', async () => {
  const { github, profiles } = await opened(['web.yaml', 'apps/web.yaml']);
  const [atRoot, inApps] = ['', 'apps'].map((folder) =>
    profiles.listings.value.filter((listing) => listing.folder === folder),
  );
  github.hold();
  await profiles.remove(inApps ?? [], [], ignore);
  await profiles.move(atRoot ?? [], 'apps', ignore);
  await profiles.deleteFolder('apps', ignore);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['web']);
});

test('a folder that a delete leaves elsewhere takes no new profile until it is there', async () => {
  const { github, profiles } = await opened(['apps/x/sub/web.yaml', 'definitions/ruleset/old/main.yaml']);
  github.hold();
  await profiles.deleteFolder('apps/x', ignore);
  await profiles.createFolder('environment', 'live', [], ignore);
  const fresh = { name: 'new', start: { kind: 'empty' }, ownerType: undefined } as const;

  expect(await profiles.create({ ...fresh, folder: 'apps/sub' })).toMatch(/^The folder apps\/sub is still being/u);
  expect(await profiles.move([], 'apps/sub', ignore)).toBeUndefined();
  expect(
    await profiles.create({
      ...fresh,
      folder: 'definitions/environment',
      definitionKind: 'environment',
      targetName: 'live',
    }),
  ).toBeUndefined();
});

test('a folder deleted around one of its own name shows what it held in one place', async () => {
  const { github, profiles } = await opened(['a/a/x.yaml'], [{ path: 'a/a/empty' }]);
  github.hold();
  await profiles.deleteFolder('a', ignore);
  expect(profiles.backgroundChanges.changeToFolder('a')).toBeUndefined();
  const pages = watched(profiles);

  github.release();
  await ended(profiles);

  expect(pages).toEqual([['a/ 1', '  x', '  empty/ 0']]);
});

test('a closed folder stays closed under its new name, and under the old one if it is not renamed', async () => {
  const { github, profiles } = await opened(['apps/web.yaml']);
  profiles.toggleFolder('apps');
  github.hold();
  github.refuse(new Error(unreachable));
  await profiles.renameFolder('apps', 'services', ignore);
  expect(onPage(profiles)).toEqual(['services/ 1 closed']);

  github.release();
  await ended(profiles);
  expect(onPage(profiles)).toEqual(['apps/ 1 closed']);

  github.refuse(undefined);
  profiles.toggleFolder('apps');
  await profiles.renameFolder('apps', 'services', ignore);
  expect(onPage(profiles)).toEqual(['services/ 1', '  web']);
  await ended(profiles);
});

test('a deleted profile leaves the page at once, and comes back with its changes when GitHub refuses it', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/web.yaml']);
  await profiles.select(listed(profiles, 'web'));
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  await profiles.select(undefined);
  github.hold();
  github.refuse(new Error(unreachable));

  expect(await profiles.remove([listed(profiles, 'web')], [], ignore)).toBeUndefined();
  expect(onPage(profiles)).toEqual(['base', 'apps/ 0']);
  expect(profiles.listingsOnPage(undefined).map(({ name }) => name)).toEqual(['base']);

  github.release();
  await ended(profiles);
  expect(onPage(profiles)).toEqual(['base', 'apps/ 1', '  web']);
  expect(profiles.unsavedNames.value).toEqual(['apps/web']);

  github.refuse(undefined);
  const pages = watched(profiles);
  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);
  expect(pages).toEqual([
    ['base', 'apps/ 1', '  web'],
    ['base', 'apps/ 0'],
  ]);
  expect(profiles.unsavedNames.value).toEqual([]);
});

test('what a deleted profile leaves free can be used by the next change, but not by a new profile', async () => {
  const { github, profiles } = await opened(['web.yaml', 'apps/web.yaml']);
  const inApps = profiles.listings.value.filter(({ folder }) => folder === 'apps');
  const atRoot = profiles.listings.value.filter(({ folder }) => folder === '');
  github.hold();
  await profiles.remove(inApps, [], ignore);

  expect(await profiles.create({ name: 'web', folder: 'apps', start: { kind: 'empty' }, ownerType: undefined })).toBe(
    "web is still being moved or deleted. Try again once that's done.",
  );
  expect(await profiles.move(atRoot, 'apps', ignore)).toBeUndefined();
  expect(onPage(profiles)).toEqual(['apps/ 1', '  web']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['apps/ 1', '  web']);
});

test('a ruleset can be deleted right after the one profile that uses it, and stays if that profile does', async () => {
  const github = new SlowRepository();
  github.write({
    'site.yaml': 'references: { rulesets: [definitions/ruleset/main.yaml] }\n',
    'definitions/ruleset/main.yaml': ruleset,
  });
  const profiles = await openedFrom(github);
  const [site, main] = [listed(profiles, 'site'), listed(profiles, 'main')];
  const theirs = 'references: { rulesets: [definitions/ruleset/main.yaml] }\nrepository: { has_wiki: true }\n';
  github.write({ 'site.yaml': theirs });
  github.hold();
  expect(await profiles.remove([main], [], ignore)).toBe('Remove the references in site first.');
  expect(await profiles.remove([site], [], ignore)).toBeUndefined();
  expect(profiles.dependents(main)).toEqual([]);
  expect(await profiles.remove([main], [], ignore)).toBeUndefined();
  expect(drawn(profiles.libraryTree('ruleset'))).toEqual([]);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value.map(({ progress }) => progress.problem)).toEqual([
    'site.yaml changed on GitHub, so nothing was deleted. Look at what changed, then delete again.',
    'Remove the references in site first.',
  ]);
  expect(github.files()).toMatchObject({ 'site.yaml': theirs, 'definitions/ruleset/main.yaml': ruleset });
  expect(drawn(profiles.libraryTree('ruleset'))).toEqual(['main']);
});

test("a library's folders show their changes at once too, without touching the profiles'", async () => {
  const { github, profiles } = await opened(['base.yaml', 'definitions/ruleset/main.yaml']);
  github.hold();
  await profiles.createFolder('ruleset', 'branches', [listed(profiles, 'main')], ignore);

  expect(drawn(profiles.libraryTree('ruleset'))).toEqual(['branches/ 1', '  main']);
  const [main] = profiles.libraryTree('ruleset').folders[0]?.profiles ?? [];
  expect(profiles.shownPathOf(main!)).toBe('branches/main');
  expect(onPage(profiles)).toEqual(['base']);

  github.release();
  await ended(profiles);
  expect(drawn(profiles.libraryTree('ruleset'))).toEqual(['branches/ 1', '  main']);
});

test('a folder or a move that the ruleset type shown would hide shows at once with every type', async () => {
  const { github, profiles } = await opened([
    'definitions/ruleset/main.yaml',
    'definitions/ruleset/tags/release.yaml',
    'definitions/ruleset/other.yaml',
  ]);
  const page = (): string[] => drawn(profiles.libraryTree('ruleset'));
  github.hold();

  profiles.rulesetTypeShown.value = 'branch';
  expect(page()).toEqual(['main', 'other']);
  await profiles.move([listed(profiles, 'main')], 'definitions/ruleset/tags', ignore);
  expect(profiles.rulesetTypeShown.value).toBe('branch');
  expect(page()).toEqual(['other', 'tags/ 1', '  main']);

  await profiles.createFolder('ruleset', 'shared', [], ignore);
  expect(profiles.rulesetTypeShown.value).toBeUndefined();
  expect(page()).toEqual(['other', 'shared/ 0', 'tags/ 2', '  main', '  release']);

  profiles.rulesetTypeShown.value = 'tag';
  await profiles.move([listed(profiles, 'other')], 'definitions/ruleset/shared', ignore);
  expect(profiles.rulesetTypeShown.value).toBeUndefined();
  const all = ['shared/ 1', '  other', 'tags/ 2', '  main', '  release'];
  expect(page()).toEqual(all);

  github.release();
  await ended(profiles);
  expect(page()).toEqual(all);
});

test('nothing asked for where profiles were kept before shows where they are kept now', async () => {
  const { github, profiles } = await opened(['base.yaml']);
  github.hold();
  const leaving = profiles.keepInBrowser();
  await profiles.createFolder(undefined, 'apps', [], ignore);
  expect(profiles.foldersIn(undefined)).toEqual(['apps']);
  const pages: (readonly string[])[] = [];
  effect(() => {
    if (profiles.source.value.kind === 'browser') {
      pages.push(profiles.foldersIn(undefined));
    }
  });

  github.release();
  await leaving;
  await ended(profiles);

  expect(pages.length).toBeGreaterThan(0);
  expect(pages.flat()).toEqual([]);
  expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/kept somewhere else now/u);
});

test('a folder put in order again while GitHub gets the first order ends in the last one', async () => {
  const { github, profiles } = await opened(['apps/a.yaml', 'apps/b.yaml', 'apps/c.yaml']);
  const dropFirst = async (name: string): Promise<string | undefined> => {
    const dragged = profiles.draggedWith(undefined, listed(profiles, name).file);
    return profiles.reorder('apps', profiles.orderAfterDrop('apps', dragged, 0), ignore);
  };
  github.hold();

  expect(await dropFirst('b')).toBeUndefined();
  expect(await dropFirst('c')).toBeUndefined();
  expect(onPage(profiles)).toEqual(['apps/ 3', '  c', '  b', '  a']);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(['apps/ 3', '  c', '  b', '  a']);
});

test('one on its way to another folder is not dragged until it is there', async () => {
  const { github, profiles } = await opened(['base.yaml', 'apps/a.yaml']);
  const { file } = listed(profiles, 'base');
  github.hold();

  expect(await profiles.move(profiles.draggedWith(undefined, file), 'apps', ignore)).toBeUndefined();
  expect(profiles.draggedWith(undefined, file)).toEqual([]);

  github.release();
  await ended(profiles);
  expect(profiles.draggedWith(undefined, listed(profiles, 'base').file)).toHaveLength(1);
});

test('folders put in order show so at once, and follow a rename and a delete that wait before it', async () => {
  const { github, profiles } = await opened(['alpha/a.yaml', 'beta/b.yaml', 'gamma/c.yaml', 'old/d.yaml']);
  github.hold();

  expect(await profiles.renameFolder('alpha', 'zeta', ignore)).toBeUndefined();
  expect(await profiles.deleteFolder('old', ignore)).toBeUndefined();
  expect(await profiles.reorderFolders('', ['zeta', 'gamma', 'beta'], ignore)).toBeUndefined();
  expect(await profiles.createFolder(undefined, 'apps', [], ignore)).toBeUndefined();
  const page = ['d', 'zeta/ 1', '  a', 'gamma/ 1', '  c', 'beta/ 1', '  b', 'apps/ 0'];
  expect(onPage(profiles)).toEqual(page);

  github.release();
  await ended(profiles);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onPage(profiles)).toEqual(page);
  expect(github.log()).toContain('Reorder profile folders: zeta, gamma, beta');
});

test('folders are put in no order that names one whose rename failed', async () => {
  const { github, profiles } = await opened(['alpha/a.yaml', 'beta/b.yaml', 'gamma/c.yaml']);
  github.hold();
  github.refuse(new Error(unreachable));
  expect(await profiles.renameFolder('alpha', 'zeta', ignore)).toBeUndefined();
  github.release();
  await ended(profiles);
  github.refuse(undefined);

  expect(await profiles.reorderFolders('', ['gamma', 'zeta', 'beta'], ignore)).toBe('zeta is no longer there.');
});

test('an order of the folders in one whose rename before it fails says so, and changes nothing', async () => {
  const { github, profiles } = await opened(['team/x/a.yaml', 'team/y/b.yaml']);
  const saved = vi.fn();
  github.hold();
  expect(await profiles.renameFolder('team', 'crew', ignore)).toBeUndefined();
  expect(await profiles.reorderFolders('crew', ['crew/y', 'crew/x'], saved)).toBeUndefined();
  expect(profiles.foldersIn(undefined)).toEqual(['crew', 'crew/y', 'crew/x']);
  github.write({ 'crew/x/c.yaml': profile });

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value.map(({ progress }) => progress.problem)).toEqual([
    'There is already a folder named crew.',
    'crew/y is no longer there.',
  ]);
  expect(saved).not.toHaveBeenCalled();
  expect(profiles.foldersIn(undefined)).toEqual(['crew', 'crew/x', 'team', 'team/x', 'team/y']);
});

test('putting folders in order brings back none that another browser deleted', async () => {
  const { github, profiles } = await opened(
    ['alpha/a.yaml', 'beta/b.yaml'],
    [{ path: 'gone', position: 1 }, { path: 'stays' }],
  );
  github.write({ [preferencesFile]: JSON.stringify({ [profileFoldersKey]: [{ path: 'stays' }] }) });

  expect(await profiles.reorderFolders('', ['stays', 'gone', 'beta', 'alpha'], ignore)).toBeUndefined();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(JSON.parse(github.files()[preferencesFile] ?? '')).toEqual({
    [profileFoldersKey]: [
      { path: 'alpha', position: 4 },
      { path: 'beta', position: 3 },
      { path: 'stays', position: 1 },
    ],
  });
  expect(profiles.foldersIn(undefined)).toEqual(['stays', 'beta', 'alpha']);
});

test('the commit of an order names the folder that the folders are in', async () => {
  const { github, profiles } = await opened(['team/x/a.yaml', 'team/y/b.yaml']);
  expect(await profiles.reorderFolders('team', ['team/y', 'team/x'], ignore)).toBeUndefined();
  expect(await profiles.reorderFolders('team', undefined, ignore)).toBeUndefined();
  await ended(profiles);
  expect(github.log().slice(0, 2)).toEqual([
    'Sort profile folders in team: A to Z',
    'Reorder profile folders in team: y, x',
  ]);
});
