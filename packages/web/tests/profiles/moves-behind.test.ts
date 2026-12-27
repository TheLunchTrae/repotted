import { expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { pathAfter, Profiles } from '../../src/app/profiles/profiles.js';
import * as files from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { field } from '../support/profile-editor.js';
import { listed } from '../support/profile-files.js';
import { SlowRepository } from '../support/slow-repository.js';

const source = { kind: 'repository', repository: 'lunch/config', path: '' } as const;
const noWiki = 'repository: { has_wiki: false }\n';
const ruleset = 'kind: ruleset\nrulesets: [{ name: Main }]\n';

async function opened(
  start: Readonly<Record<string, string>> = { 'base.yaml': noWiki, 'site.yaml': noWiki },
): Promise<{ github: SlowRepository; profiles: Profiles }> {
  const github = new SlowRepository();
  github.write({ ...start });
  const profiles = new Profiles(
    github,
    { read: (key) => (key === 'profiles-source' ? source : undefined), write: () => undefined },
    () => undefined,
  );
  await profiles.refresh();
  return { github, profiles };
}

function shown(profiles: Profiles): string[] {
  return profiles.listings.value.map((listing) => profiles.pathOf(listing)).sort();
}

async function ended(profiles: Profiles): Promise<void> {
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.underWay.value).toEqual([]);
  });
}

test('a move answers before GitHub does, and shows until it has it', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  profiles.selectForBatch([listed(profiles, 'base')], true);
  github.hold();

  expect(await profiles.move([listed(profiles, 'base')], 'apps', onMade)).toBeUndefined();

  const [change] = profiles.backgroundChanges.list.value;
  expect(change?.name).toBe('Move profile to folder apps: base');
  expect(change?.progress.status).toBe('waiting');
  expect(profiles.backgroundChanges.changeTo(listed(profiles, 'base').file)?.filesAre).toBe('Moving');
  expect(profiles.profileWorkUnderWay.value).toBe(false);
  expect(profiles.batch.value).toEqual([]);
  profiles.selectForBatch(profiles.listings.value, true);
  expect(profiles.batch.value.map(({ name }) => name)).toEqual(['site']);
  expect(profiles.everySelected(profiles.listings.value)).toBe(true);
  expect(onMade).not.toHaveBeenCalled();

  github.release();
  await ended(profiles);
  expect(onMade).toHaveBeenCalledOnce();
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'site.yaml']);
  expect(Object.keys(github.files()).sort()).toEqual(['apps/base.yaml', 'site.yaml']);
});

test('what already refuses a change is said at once, and nothing is started', async () => {
  const { github, profiles } = await opened({ 'base.yaml': noWiki, 'apps/base.yaml': noWiki, 'site.yaml': noWiki });
  const onMade = vi.fn<() => void>();
  github.hold();
  const base = profiles.listings.value.filter((listing) => listing.folder === '' && listing.name === 'base');

  expect(await profiles.move(base, 'apps', onMade)).toBe('base.yaml is already in apps.');
  expect(await profiles.createFolder(undefined, 'apps', [], onMade)).toBe('There is already a folder named apps.');
  await profiles.select(listed(profiles, 'site'));
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  expect(await profiles.move([listed(profiles, 'site')], 'apps', onMade)).toBe(
    'Save or reset the changes to site first.',
  );

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onMade).not.toHaveBeenCalled();
});

test('changes queued together are made in order, and one that fails holds back none', async () => {
  const { github, profiles } = await opened({ 'base.yaml': noWiki, 'site.yaml': noWiki, 'old.yaml': noWiki });
  const onMade = vi.fn<() => void>();
  github.hold();
  github.write({ 'apps/base.yaml': noWiki });
  await profiles.move([listed(profiles, 'base')], 'apps', onMade);
  await profiles.createFolder(undefined, 'tools', [listed(profiles, 'site')], onMade);
  await profiles.remove([listed(profiles, 'old')], [], onMade);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toMatchObject([
    { name: 'Move profile to folder apps: base', progress: { problem: 'base.yaml is already in apps.' } },
  ]);
  expect(onMade).toHaveBeenCalledTimes(2);
  const left = ['apps/base.yaml', 'base.yaml', 'tools/site.yaml'];
  expect(shown(profiles)).toEqual(left);
  expect(Object.keys(github.files()).sort()).toEqual(left);
});

test('a profile that is moving is refused another change until it has moved', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  github.hold();
  const base = listed(profiles, 'base');
  await profiles.move([base], 'apps', onMade);

  const refusal = "base is still being moved or deleted. Try again once that's done.";
  expect(await profiles.move([base], 'tools', onMade)).toBe(refusal);
  expect(await profiles.remove([base], [], onMade)).toBe(refusal);

  github.release();
  await ended(profiles);
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'site.yaml']);
});

test('nothing goes into a folder that is being renamed, though no folder takes it', async () => {
  const { github, profiles } = await opened({ 'apps/base.yaml': noWiki, 'tools/site.yaml': noWiki });
  const onMade = vi.fn<() => void>();
  github.hold();
  expect(await profiles.renameFolder('apps', 'services', onMade)).toBeUndefined();
  expect(profiles.backgroundChanges.changeToFolder('services')?.is).toBe('Renaming');

  expect(await profiles.move([listed(profiles, 'site')], 'apps', onMade)).toBe(
    "The folder apps is still being changed. Try again once that's done.",
  );
  expect(await profiles.move([listed(profiles, 'site')], 'services', onMade)).toBe(
    "The folder services is still being changed. Try again once that's done.",
  );
  expect(await profiles.deleteFolder('apps', onMade)).toMatch(/still being/u);
  expect(await profiles.deleteFolder('services', onMade)).toMatch(/still being/u);
  expect(await profiles.move([listed(profiles, 'site')], '', onMade)).toBeUndefined();

  github.release();
  await ended(profiles);
  expect(shown(profiles)).toEqual(['services/base.yaml', 'site.yaml']);
});

test('a delete GitHub could not be asked for keeps the profile and its unsaved changes, and works when tried again', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  await profiles.select(listed(profiles, 'base'));
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  github.refuse(new Error("GitHub can't be reached."));

  expect(await profiles.remove([listed(profiles, 'base')], [], onMade)).toBeUndefined();
  await ended(profiles);

  const [failed] = profiles.backgroundChanges.list.value;
  expect(failed).toMatchObject({
    name: 'Delete profile: base',
    progress: { status: 'failed', problem: "GitHub can't be reached." },
  });
  expect(profiles.unsavedNames.value).toEqual(['base']);
  expect(profiles.backgroundChanges.changeTo(listed(profiles, 'base').file)).toBeUndefined();
  expect(onMade).not.toHaveBeenCalled();

  github.refuse(undefined);
  await profiles.backgroundChanges.tryAgain(failed?.id ?? 0);
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(onMade).toHaveBeenCalledOnce();
  expect(shown(profiles)).toEqual(['site.yaml']);
  expect(Object.keys(github.files())).toEqual(['site.yaml']);
});

test('trying a delete again leaves a file that was made at its path since the profile moved away', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.remove([listed(profiles, 'base')], [], onMade);
  await ended(profiles);
  github.refuse(undefined);
  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  await profiles.create({ name: 'base', folder: '', start: { kind: 'empty' }, ownerType: undefined });

  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);

  expect(onMade).not.toHaveBeenCalled();
  expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/moved or deleted since/u);
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'base.yaml', 'site.yaml']);
});

test('a delete stops at a version GitHub got from elsewhere, and has to be asked for again', async () => {
  const { github, profiles } = await opened();
  const theirs = 'repository: { has_issues: false, description: Theirs }\n';
  github.write({ 'base.yaml': theirs });

  expect(await profiles.remove([listed(profiles, 'base')], [], () => undefined)).toBeUndefined();
  await ended(profiles);

  const [failed] = profiles.backgroundChanges.list.value;
  expect(failed?.progress).toEqual({
    status: 'failed',
    problem: 'base.yaml changed on GitHub, so nothing was deleted. Look at what changed, then delete again.',
    hasToBeAskedAnew: true,
  });
  expect(github.files()['base.yaml']).toBe(theirs);
  expect(await files.readFile(listed(profiles, 'base').file, 'utf8')).toBe(theirs);

  await profiles.backgroundChanges.tryAgain(failed?.id ?? 0);
  expect(github.files()['base.yaml']).toBe(theirs);

  await profiles.remove([listed(profiles, 'base')], [], () => undefined);
  await ended(profiles);
  expect(github.files()['base.yaml']).toBeUndefined();
});

test('a delete stops at a version that reaches GitHub just before its commit', async () => {
  const { github, profiles } = await opened();
  const theirs = 'repository: { description: Theirs }\n';
  github.beforeNextCommit = () => {
    github.write({ 'base.yaml': theirs });
  };

  await profiles.remove([listed(profiles, 'base')], [], () => undefined);
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value[0]?.progress).toMatchObject({
    problem: 'base.yaml changed on GitHub, so nothing was deleted. Look at what changed, then delete again.',
    hasToBeAskedAnew: true,
  });
  expect(github.files()['base.yaml']).toBe(theirs);
});

test('a delete stops at a version that a sync under way brought in before the list shows it', async () => {
  const { github, profiles } = await opened();
  const theirs = 'repository: { description: Theirs }\n';
  await profiles.select(listed(profiles, 'site'));
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  github.write({ 'base.yaml': theirs });
  const base = listed(profiles, 'base');
  github.beforeNextCommit = async () => {
    expect(await files.readFile(base.file, 'utf8')).toBe(theirs);
    await profiles.remove([base], [], () => undefined);
  };

  await profiles.save();
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/^base\.yaml changed on GitHub/u);
  });

  expect(github.files()['base.yaml']).toBe(theirs);
});

test('a delete stops at a version that connecting again brought in before the list shows it', async () => {
  const { github, profiles } = await opened();
  const theirs = 'repository: { description: Theirs }\n';
  github.write({ 'base.yaml': theirs });
  const base = listed(profiles, 'base');
  await files.writeFile(listed(profiles, 'site').file, 'repository: { has_issues: true }\n');
  github.beforeNextCommit = async () => {
    expect(await files.readFile(base.file, 'utf8')).toBe(theirs);
    await profiles.remove([base], [], () => undefined);
  };

  expect(await profiles.connect(source.repository, source.path, false)).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/^base\.yaml changed on GitHub/u);
  });

  expect(github.files()['base.yaml']).toBe(theirs);
});

test('a delete goes ahead when only a move made here changed its profile, or GitHub no longer has it', async () => {
  const { github, profiles } = await opened({
    'gone.yaml': noWiki,
    'site.yaml': `references: { rulesets: [definitions/ruleset/main.yaml] }\n${noWiki}`,
    'definitions/ruleset/main.yaml': ruleset,
  });
  github.write({ 'gone.yaml': null });
  github.hold();
  await profiles.move([listed(profiles, 'main')], 'definitions/ruleset/shared', () => undefined);
  await profiles.remove([listed(profiles, 'site'), listed(profiles, 'gone')], [], () => undefined);

  github.release();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(Object.keys(github.files())).toEqual(['definitions/ruleset/shared/main.yaml']);
  expect(github.log()[0]).toBe('Delete profile: site');
});

test('a commit that deletes a definition or own settings is named as the header names it', async () => {
  const { github, profiles } = await opened({
    'definitions/ruleset/Main.yaml': ruleset,
    'repositories/lunch/app.yaml': `kind: repository\napply_to: lunch/app\n${noWiki}`,
  });
  const names: (string | undefined)[] = [];
  for (const name of ['Main', 'app']) {
    await profiles.remove([listed(profiles, name)], [], () => undefined);
    names.push(profiles.backgroundChanges.list.value[0]?.name);
    await ended(profiles);
  }

  expect(names).toEqual(['Delete ruleset: Main', 'Delete own settings: lunch/app']);
  expect(github.log().slice(0, 2)).toEqual(names.toReversed());
});

test.each([
  ['a duplicate key', 'references:\n  rulesets: [definitions/ruleset/main.yaml]\nmerge: {}\nmerge: {}\n'],
  [
    'a bad indent',
    'references:\n  rulesets: [definitions/ruleset/main.yaml]\nrepository:\n  has_wiki: false\n has_issues: true\n',
  ],
])('a profile that %s keeps from being read stays as it is while another moves', async (_what, broken) => {
  const { github, profiles } = await opened({
    'base.yaml': noWiki,
    'broken.yaml': broken,
    'definitions/ruleset/main.yaml': ruleset,
  });

  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'broken.yaml', 'definitions/ruleset/main.yaml']);
  expect(github.files()['broken.yaml']).toBe(broken);
});

test('a move writes only the profiles that name what moved', async () => {
  const byHand = `references:\n  rulesets:\n  - ./definitions/ruleset/main.yaml\n${noWiki}`;
  const { github, profiles } = await opened({
    'base.yaml': noWiki,
    'site.yaml': byHand,
    'definitions/ruleset/main.yaml': ruleset,
  });

  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  expect(github.files()['site.yaml']).toBe(byHand);

  await profiles.move([listed(profiles, 'main')], 'definitions/ruleset/shared', () => undefined);
  await ended(profiles);
  expect(github.files()['site.yaml']).toContain('- definitions/ruleset/shared/main.yaml');
});

test('a dismissed change is not made', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  const id = profiles.backgroundChanges.list.value[0]?.id ?? 0;

  profiles.backgroundChanges.dismiss(id);
  github.refuse(undefined);
  await profiles.backgroundChanges.tryAgain(id);

  expect(shown(profiles)).toEqual(['base.yaml', 'site.yaml']);
});

test('a profile that uses a moved ruleset keeps what is changed in it while the move is committed', async () => {
  const { github, profiles } = await opened({
    'site.yaml': `references:\n  rulesets: [definitions/rulesets/main.yaml]\n${noWiki}`,
    'definitions/rulesets/main.yaml': ruleset,
    'definitions/rulesets/tags.yaml': ruleset.replace('Main', 'Tags'),
  });
  await profiles.select(listed(profiles, 'site'));
  github.beforeNextCommit = async () => {
    await profiles.editor.value!.set(field('repository.has_issues'), true);
    const editor = profiles.editor.value;
    await editor?.setReferences({ rulesets: ['definitions/rulesets/main.yaml', 'definitions/rulesets/tags.yaml'] });
  };

  expect(
    await profiles.move([listed(profiles, 'main')], 'definitions/rulesets/shared', () => undefined),
  ).toBeUndefined();
  await ended(profiles);

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(profiles.editor.value?.dirty.value).toBe(true);
  await profiles.save();
  expect(profiles.editor.value?.saveError.value).toBeUndefined();
  await vi.waitFor(() => {
    expect(github.files()['site.yaml']).toContain('has_issues: true');
  });
  expect(github.files()['site.yaml']).toContain('definitions/rulesets/shared/main.yaml');
  expect(github.files()['site.yaml']).toContain('definitions/rulesets/tags.yaml');
  expect(github.files()['site.yaml']).not.toContain('definitions/rulesets/main.yaml');
});

test('a save made while a move waits is not undone by it', async () => {
  const { github, profiles } = await opened();
  await profiles.select(listed(profiles, 'site'));
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  github.hold();
  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);

  await profiles.save();
  expect(profiles.editor.value?.dirty.value).toBe(false);
  github.release();
  await ended(profiles);
  await vi.waitFor(() => {
    expect(github.files()['site.yaml']).toContain('has_issues: true');
  });
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'site.yaml']);
});

test('a profile that came into a folder after its rename was asked for cannot be edited while it moves', async () => {
  const { github, profiles } = await opened({ 'apps/base.yaml': noWiki, 'site.yaml': noWiki });
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.renameFolder('apps', 'services', () => undefined);
  await ended(profiles);
  github.refuse(undefined);
  await profiles.move([listed(profiles, 'site')], 'apps', () => undefined);
  await ended(profiles);
  let isLocked = false;
  github.beforeNextCommit = () => {
    isLocked = profiles.backgroundChanges.changeTo(listed(profiles, 'site').file) !== undefined;
  };

  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);

  expect(isLocked).toBe(true);
  expect(shown(profiles)).toEqual(['services/base.yaml', 'services/site.yaml']);
});

test('no profile is made in a folder while it is being renamed', async () => {
  const { github, profiles } = await opened({ 'apps/base.yaml': noWiki });
  github.hold();
  await profiles.renameFolder('apps', 'services', () => undefined);

  expect(await profiles.create({ name: 'fresh', folder: 'apps', start: { kind: 'empty' }, ownerType: undefined })).toBe(
    "The folder apps is still being changed. Try again once that's done.",
  );

  github.release();
  await ended(profiles);
  expect(shown(profiles)).toEqual(['services/base.yaml']);
});

test.each([
  ['another profile', 'base', 'apps', 'definitions/rulesets/main.yaml'],
  ['a ruleset it references', 'main', 'definitions/rulesets/shared', 'definitions/rulesets/shared/main.yaml'],
])('references saved while %s is moving are saved once and for all', async (_what, moving, folder, place) => {
  const { github, profiles } = await opened({
    'base.yaml': noWiki,
    'site.yaml': `references:\n  rulesets:\n    - definitions/rulesets/main.yaml\n${noWiki}`,
    'definitions/rulesets/main.yaml': ruleset,
    'definitions/rulesets/tags.yaml': ruleset.replace('Main', 'Tags'),
  });
  await profiles.select(listed(profiles, 'site'));
  const rulesets = ['definitions/rulesets/main.yaml', 'definitions/rulesets/tags.yaml'];
  await profiles.editor.value?.setReferences({ rulesets });
  let saving: Promise<void> | undefined;
  github.beforeNextCommit = () => {
    saving = profiles.save();
  };

  await profiles.move([listed(profiles, moving)], folder, () => undefined);
  await ended(profiles);
  await saving;

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(profiles.editor.value?.saveError.value).toBeUndefined();
  expect(profiles.editor.value?.dirty.value).toBe(false);
  await profiles.editor.value!.set(field('repository.has_issues'), true);
  await profiles.save();
  expect(profiles.editor.value?.saveError.value).toBeUndefined();
  await vi.waitFor(() => {
    expect(github.files()['site.yaml']).toContain('has_issues: true');
  });
  expect(github.files()['site.yaml']).toContain(`- ${place}`);
  expect(github.files()['site.yaml']).toContain('- definitions/rulesets/tags.yaml');
});

test('trying a move again says so when its profile has gone elsewhere meanwhile', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  const base = listed(profiles, 'base');
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.move([base], 'apps', onMade);
  await ended(profiles);
  github.refuse(undefined);
  await profiles.move([base], 'tools', () => undefined);
  await ended(profiles);

  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);

  expect(onMade).not.toHaveBeenCalled();
  expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/moved or deleted since/u);
  expect(shown(profiles)).toEqual(['site.yaml', 'tools/base.yaml']);
});

test('trying a move again leaves a file that was made at the old path since', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  github.refuse(undefined);
  await profiles.move([listed(profiles, 'base')], 'tools', () => undefined);
  await ended(profiles);
  await profiles.create({ name: 'base', folder: '', start: { kind: 'empty' }, ownerType: undefined });

  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);

  expect(profiles.backgroundChanges.list.value[0]?.progress).toMatchObject({
    problem: 'What was to move has been moved or deleted since, so nothing was changed.',
    hasToBeAskedAnew: true,
  });
  expect(shown(profiles)).toEqual(['base.yaml', 'site.yaml', 'tools/base.yaml']);
});

test('a path is followed through every move and up to a delete', async () => {
  const { profiles } = await opened();
  await profiles.move([listed(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  const seen = profiles.relocations.value.length;
  await profiles.renameFolder('apps', 'tools', () => undefined);
  await ended(profiles);

  expect(pathAfter('base.yaml', profiles.relocations.value)).toBe('tools/base.yaml');
  expect(pathAfter('base.yaml', profiles.relocations.value.slice(seen))).toBe('base.yaml');

  await profiles.remove([listed(profiles, 'base')], [], () => undefined);
  await ended(profiles);
  expect(pathAfter('base.yaml', profiles.relocations.value)).toBeUndefined();
  expect(pathAfter('site.yaml', profiles.relocations.value)).toBe('site.yaml');
});

test('an open profile whose reference a move puts right shows no problem any more', async () => {
  const { profiles } = await opened({
    'site.yaml': `references:\n  rulesets:\n    - definitions/rulesets/main.yaml\n${noWiki}`,
    'definitions/rulesets/old/main.yaml': ruleset,
  });
  await profiles.select(listed(profiles, 'site'));
  expect(profiles.editor.value?.hasProblem.value).toBe(true);

  await profiles.move([listed(profiles, 'main')], 'definitions/rulesets', () => undefined);
  await ended(profiles);

  expect(listed(profiles, 'site').problem).toBeNull();
  expect(profiles.editor.value?.hasProblem.value).toBe(false);
});

test('Undo of a reset brings a reference back at the place its ruleset moved to', async () => {
  const { profiles } = await opened({ 'site.yaml': noWiki, 'definitions/rulesets/main.yaml': ruleset });
  await profiles.select(listed(profiles, 'site'));
  const editor = profiles.editor.value;
  await editor?.setReferences({ rulesets: ['definitions/rulesets/main.yaml'] });
  await editor?.resetAll({ offerUndo: true });

  await profiles.move([listed(profiles, 'main')], 'definitions/rulesets/shared', () => undefined);
  await ended(profiles);
  await editor?.undoBatch();

  expect(editor?.references.value).toEqual({ rulesets: ['definitions/rulesets/shared/main.yaml'] });
});

test('Undo of a reset brings an environment’s link back at the place its variable moved to', async () => {
  const { profiles } = await opened({
    'site.yaml': noWiki,
    'definitions/variable/TEAM.yaml': "kind: variable\nvariables: [{ name: TEAM, value: 'A1' }]\n",
  });
  await profiles.select(listed(profiles, 'site'));
  const editor = profiles.editor.value!;
  const references = { variables: ['definitions/variable/TEAM.yaml'] };
  await editor.addEntry('environments', { name: 'qa', references });
  await editor.resetAll({ offerUndo: true });

  await profiles.move([listed(profiles, 'TEAM')], 'definitions/variable/apple', () => undefined);
  await ended(profiles);
  await editor.undoBatch();

  expect(editor.entries.value.environments[0]?.entry).toEqual({
    name: 'qa',
    references: { variables: ['definitions/variable/apple/TEAM.yaml'] },
  });
  expect(editor.canSave.value).toBe(true);
});

test('profiles kept in this browser move before the question closes', async () => {
  const profiles = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  await files.mkdir(profiles.folder.value, { recursive: true });
  await files.writeFile(`${profiles.folder.value}/base.yaml`, noWiki);
  await profiles.refresh();
  const onMade = vi.fn<() => void>();

  expect(await profiles.move([listed(profiles, 'base')], 'apps', onMade)).toBeUndefined();

  expect(onMade).toHaveBeenCalledOnce();
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(shown(profiles)).toEqual(['apps/base.yaml']);
});
