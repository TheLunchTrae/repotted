import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { pathAfter, type ProfileListing, Profiles } from '../../src/app/profiles/profiles.js';
import * as files from '../../src/engine/files.js';

afterEach(async () => {
  await files.rm('/', { recursive: true });
});

const source = { kind: 'repository', repository: 'lunch/config', path: '' } as const;
const noWiki = 'repository: { has_wiki: false }\n';
const ruleset = 'kind: ruleset\nrulesets: [{ name: Main }]\n';

class SlowRepository extends FakeGitRepository {
  beforeNextCommit: (() => unknown) | undefined;
  #held: PromiseWithResolvers<undefined> | undefined;
  #refusal: Error | undefined;

  hold(): void {
    this.#held = Promise.withResolvers<undefined>();
  }

  release(): void {
    this.#held?.resolve(undefined);
    this.#held = undefined;
  }

  refuse(refusal: Error | undefined): void {
    this.#refusal = refusal;
  }

  override async request(...args: Parameters<FakeGitRepository['request']>): Promise<unknown> {
    await this.#held?.promise;
    if (this.#refusal !== undefined) {
      throw this.#refusal;
    }
    if (args[0] === 'PATCH' && this.beforeNextCommit !== undefined) {
      const work = this.beforeNextCommit;
      this.beforeNextCommit = undefined;
      await work();
    }
    return super.request(...args);
  }
}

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

function named(profiles: Profiles, name: string): ProfileListing {
  const listing = profiles.listings.value.find((item) => item.name === name);
  if (listing === undefined) {
    throw new Error(`No ${name}.`);
  }
  return listing;
}

function shown(profiles: Profiles): string[] {
  return profiles.listings.value.map((listing) => profiles.pathOf(listing)).sort();
}

async function ended(profiles: Profiles): Promise<void> {
  await vi.waitFor(() => {
    expect(profiles.backgroundChanges.underWay.value).toEqual([]);
  });
}

async function edit(profiles: Profiles, setting: string, value: unknown): Promise<void> {
  const editor = profiles.editor.value;
  const field = editor?.sections.value
    .flatMap((section) => section.groups.flatMap((group) => group.rows))
    .find((row) => row.field.path.join('.') === setting)?.field;
  if (editor === undefined || field === undefined) {
    throw new Error(`The editor has no row for ${setting}.`);
  }
  await editor.set(field, value);
}

test('a move answers before GitHub does, and shows until it has it', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  profiles.selectForBatch([named(profiles, 'base')], true);
  github.hold();

  expect(await profiles.move([named(profiles, 'base')], 'apps', onMade)).toBeUndefined();

  const [change] = profiles.backgroundChanges.list.value;
  expect(change?.name).toBe('Move profile to folder apps: base');
  expect(change?.progress.status).toBe('waiting');
  expect(profiles.backgroundChanges.changeTo(named(profiles, 'base').file)?.filesAre).toBe('Moving');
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
  await profiles.select(named(profiles, 'site'));
  await edit(profiles, 'repository.has_issues', true);
  expect(await profiles.move([named(profiles, 'site')], 'apps', onMade)).toBe(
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
  await profiles.move([named(profiles, 'base')], 'apps', onMade);
  await profiles.createFolder(undefined, 'tools', [named(profiles, 'site')], onMade);
  await profiles.remove([named(profiles, 'old')], [], onMade);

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
  const base = named(profiles, 'base');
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
  expect(profiles.backgroundChanges.changeToFolder('apps')?.is).toBe('Renaming');

  expect(await profiles.move([named(profiles, 'site')], 'apps', onMade)).toBe(
    "The folder apps is still being changed. Try again once that's done.",
  );
  expect(await profiles.deleteFolder('apps', onMade)).toMatch(/still being/u);
  expect(await profiles.move([named(profiles, 'site')], '', onMade)).toBeUndefined();

  github.release();
  await ended(profiles);
  expect(shown(profiles)).toEqual(['services/base.yaml', 'site.yaml']);
});

test('a delete GitHub could not be asked for keeps the profile and its unsaved changes, and works when tried again', async () => {
  const { github, profiles } = await opened();
  const onMade = vi.fn<() => void>();
  await profiles.select(named(profiles, 'base'));
  await edit(profiles, 'repository.has_issues', true);
  github.refuse(new Error("GitHub can't be reached."));

  expect(await profiles.remove([named(profiles, 'base')], [], onMade)).toBeUndefined();
  await ended(profiles);

  const [failed] = profiles.backgroundChanges.list.value;
  expect(failed).toMatchObject({
    name: 'Delete profile: base',
    progress: { status: 'failed', problem: "GitHub can't be reached." },
  });
  expect(profiles.unsavedNames.value).toEqual(['base']);
  expect(profiles.backgroundChanges.changeTo(named(profiles, 'base').file)).toBeUndefined();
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
  await profiles.remove([named(profiles, 'base')], [], onMade);
  await ended(profiles);
  github.refuse(undefined);
  await profiles.move([named(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  await profiles.create({ name: 'base', folder: '', start: { kind: 'empty' }, ownerType: undefined });

  await profiles.backgroundChanges.tryAgain(profiles.backgroundChanges.list.value[0]?.id ?? 0);

  expect(onMade).not.toHaveBeenCalled();
  expect(profiles.backgroundChanges.list.value[0]?.progress.problem).toMatch(/moved or deleted since/u);
  expect(shown(profiles)).toEqual(['apps/base.yaml', 'base.yaml', 'site.yaml']);
});

test('a dismissed change is not made', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await profiles.move([named(profiles, 'base')], 'apps', () => undefined);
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
  await profiles.select(named(profiles, 'site'));
  github.beforeNextCommit = async () => {
    await edit(profiles, 'repository.has_issues', true);
    const editor = profiles.editor.value;
    await editor?.setReferences({ rulesets: ['definitions/rulesets/main.yaml', 'definitions/rulesets/tags.yaml'] });
  };

  expect(
    await profiles.move([named(profiles, 'main')], 'definitions/rulesets/shared', () => undefined),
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
  await profiles.select(named(profiles, 'site'));
  await edit(profiles, 'repository.has_issues', true);
  github.hold();
  await profiles.move([named(profiles, 'base')], 'apps', () => undefined);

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
  await profiles.move([named(profiles, 'site')], 'apps', () => undefined);
  await ended(profiles);
  let isLocked = false;
  github.beforeNextCommit = () => {
    isLocked = profiles.backgroundChanges.changeTo(named(profiles, 'site').file) !== undefined;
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
  await profiles.select(named(profiles, 'site'));
  const rulesets = ['definitions/rulesets/main.yaml', 'definitions/rulesets/tags.yaml'];
  await profiles.editor.value?.setReferences({ rulesets });
  let saving: Promise<void> | undefined;
  github.beforeNextCommit = () => {
    saving = profiles.save();
  };

  await profiles.move([named(profiles, moving)], folder, () => undefined);
  await ended(profiles);
  await saving;

  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(profiles.editor.value?.saveError.value).toBeUndefined();
  expect(profiles.editor.value?.dirty.value).toBe(false);
  await edit(profiles, 'repository.has_issues', true);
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
  const base = named(profiles, 'base');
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

test('a path is followed through every move and up to a delete', async () => {
  const { profiles } = await opened();
  await profiles.move([named(profiles, 'base')], 'apps', () => undefined);
  await ended(profiles);
  const seen = profiles.relocations.value.length;
  await profiles.renameFolder('apps', 'tools', () => undefined);
  await ended(profiles);

  expect(pathAfter('base.yaml', profiles.relocations.value)).toBe('tools/base.yaml');
  expect(pathAfter('base.yaml', profiles.relocations.value.slice(seen))).toBe('base.yaml');

  await profiles.remove([named(profiles, 'base')], [], () => undefined);
  await ended(profiles);
  expect(pathAfter('base.yaml', profiles.relocations.value)).toBeUndefined();
  expect(pathAfter('site.yaml', profiles.relocations.value)).toBe('site.yaml');
});

test('an open profile whose reference a move puts right shows no problem any more', async () => {
  const { profiles } = await opened({
    'site.yaml': `references:\n  rulesets:\n    - definitions/rulesets/main.yaml\n${noWiki}`,
    'definitions/rulesets/old/main.yaml': ruleset,
  });
  await profiles.select(named(profiles, 'site'));
  expect(profiles.editor.value?.hasProblem.value).toBe(true);

  await profiles.move([named(profiles, 'main')], 'definitions/rulesets', () => undefined);
  await ended(profiles);

  expect(named(profiles, 'site').problem).toBeNull();
  expect(profiles.editor.value?.hasProblem.value).toBe(false);
});

test('Undo of a reset brings a reference back at the place its ruleset moved to', async () => {
  const { profiles } = await opened({ 'site.yaml': noWiki, 'definitions/rulesets/main.yaml': ruleset });
  await profiles.select(named(profiles, 'site'));
  const editor = profiles.editor.value;
  await editor?.setReferences({ rulesets: ['definitions/rulesets/main.yaml'] });
  await editor?.resetAll({ offerUndo: true });

  await profiles.move([named(profiles, 'main')], 'definitions/rulesets/shared', () => undefined);
  await ended(profiles);
  await editor?.undoBatch();

  expect(editor?.references.value).toEqual({ rulesets: ['definitions/rulesets/shared/main.yaml'] });
});

test('profiles kept in this browser move before the question closes', async () => {
  const profiles = new Profiles(
    new FakeGitRepository(),
    { read: () => undefined, write: () => undefined },
    () => undefined,
  );
  await files.mkdir(profiles.folder.value, { recursive: true });
  await files.writeFile(`${profiles.folder.value}/base.yaml`, noWiki);
  await profiles.refresh();
  const onMade = vi.fn<() => void>();

  expect(await profiles.move([named(profiles, 'base')], 'apps', onMade)).toBeUndefined();

  expect(onMade).toHaveBeenCalledOnce();
  expect(profiles.backgroundChanges.list.value).toEqual([]);
  expect(shown(profiles)).toEqual(['apps/base.yaml']);
});
