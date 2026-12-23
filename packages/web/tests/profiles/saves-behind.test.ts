import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import * as files from '../../src/engine/files.js';

afterEach(async () => {
  await files.rm('/', { recursive: true });
});

const kept = { 'profiles-source': { kind: 'repository', repository: 'lunch/config', path: 'profiles' } } as const;
const noWiki = 'repository: { has_wiki: false }\n';
const issues = 'repository: { has_issues: true }\n';

/** A config repository whose answers can be held back, or refused, from any moment on. */
class SlowRepository extends FakeGitRepository {
  requests = 0;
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
    this.requests += 1;
    await this.#held?.promise;
    if (this.#refusal !== undefined) {
      throw this.#refusal;
    }
    return super.request(...args);
  }
}

function visit(github: FakeGitRepository, onSignedOut = (): void => undefined): Profiles {
  return new Profiles(
    github,
    { read: (key) => (key === 'profiles-source' ? kept['profiles-source'] : undefined), write: () => undefined },
    onSignedOut,
  );
}

async function opened(): Promise<{ github: SlowRepository; profiles: Profiles }> {
  const github = new SlowRepository();
  github.write({ 'profiles/base.yaml': noWiki });
  const profiles = visit(github);
  await profiles.refresh();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  return { github, profiles };
}

async function importAs(profiles: Profiles, name: string, text = issues): Promise<string | undefined> {
  expect(await profiles.startImport(`${name}.yaml`, text)).toBeUndefined();
  return profiles.saveImport(name, '');
}

function names(profiles: Profiles): string[] {
  return profiles.listings.value.map((listing) => listing.name);
}

async function saved(profiles: Profiles): Promise<void> {
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value).toBeUndefined();
  });
}

test('imports are listed while GitHub is still answering, and reach it afterwards', async () => {
  const { github, profiles } = await opened();
  github.hold();

  expect(await importAs(profiles, 'service')).toBeUndefined();
  expect(await importAs(profiles, 'site')).toBeUndefined();

  expect(names(profiles)).toEqual(['base', 'service', 'site']);
  expect(profiles.savingToGitHub.value).toBe(true);
  expect(profiles.savesToGitHub.value).toEqual({
    repository: 'lunch/config',
    changes: [
      { file: 'service.yaml', kind: 'create' },
      { file: 'site.yaml', kind: 'create' },
    ],
    problem: undefined,
    conflicts: [],
  });
  expect(Object.keys(github.files())).toEqual(['profiles/base.yaml']);

  github.release();
  await saved(profiles);
  expect(Object.keys(github.files()).sort()).toEqual([
    'profiles/base.yaml',
    'profiles/service.yaml',
    'profiles/site.yaml',
  ]);
});

test('an import made while a sync brings a profile in loses neither', async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/theirs.yaml': noWiki });
  github.hold();
  const before = github.requests;
  const refreshing = profiles.refresh();
  await vi.waitFor(() => {
    expect(github.requests).toBeGreaterThan(before);
  });

  expect(await importAs(profiles, 'service')).toBeUndefined();
  github.release();
  await refreshing;
  await saved(profiles);

  expect(names(profiles)).toEqual(['base', 'service', 'theirs']);
  expect(Object.keys(github.files()).sort()).toEqual([
    'profiles/base.yaml',
    'profiles/service.yaml',
    'profiles/theirs.yaml',
  ]);
});

test('a save GitHub refuses says why, keeps the import, and goes through when tried again', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));

  expect(await importAs(profiles, 'service')).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBe("GitHub can't be reached.");
  });
  expect(profiles.savingToGitHub.value).toBe(false);
  expect(names(profiles)).toEqual(['base', 'service']);

  github.refuse(undefined);
  await profiles.refresh();
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('a change after a failed save shows as saving again, with what failed before', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });

  github.refuse(undefined);
  github.hold();
  await importAs(profiles, 'site');
  expect(profiles.savingToGitHub.value).toBe(true);
  expect(profiles.savesToGitHub.value?.changes.map(({ file }) => file)).toEqual(['service.yaml', 'site.yaml']);

  github.release();
  await saved(profiles);
  expect(Object.keys(github.files())).toHaveLength(3);
});

test('what a closed tab had yet to save is listed at once on the next visit, and saved', async () => {
  const { github, profiles } = await opened();
  github.refuse(new Error("GitHub can't be reached."));
  await importAs(profiles, 'service');
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.problem).toBeDefined();
  });

  github.refuse(undefined);
  github.hold();
  const nextVisit = visit(github);
  const refreshing = nextVisit.refresh();
  await vi.waitFor(() => {
    expect(names(nextVisit)).toEqual(['base', 'service']);
  });
  expect(nextVisit.savingToGitHub.value).toBe(true);

  github.release();
  await refreshing;
  expect(nextVisit.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('a name another browser took meanwhile is a choice between the two, and replaces neither before it', async () => {
  const { github, profiles } = await opened();
  github.write({ 'profiles/service.yaml': noWiki });

  expect(await importAs(profiles, 'service')).toBeUndefined();
  await vi.waitFor(() => {
    expect(profiles.savesToGitHub.value?.conflicts).toEqual(['service.yaml']);
  });
  expect(profiles.savesToGitHub.value?.changes).toEqual([]);
  expect(profiles.savingToGitHub.value).toBe(false);
  expect(github.files()['profiles/service.yaml']).toBe(noWiki);
  expect(await files.readFile(`${profiles.folder.value}/service.yaml`, 'utf8')).toBe(issues);

  await profiles.keep('local');
  expect(profiles.savesToGitHub.value).toBeUndefined();
  expect(github.files()['profiles/service.yaml']).toBe(issues);
});

test('a profile deleted right after it is imported waits for the save, and leaves GitHub without it', async () => {
  const { github, profiles } = await opened();
  await importAs(profiles, 'service');
  const service = profiles.listings.value.find((listing) => listing.name === 'service')!;

  expect(await profiles.remove([service])).toBeUndefined();

  expect(names(profiles)).toEqual(['base']);
  expect(Object.keys(github.files())).toEqual(['profiles/base.yaml']);
  expect(profiles.savesToGitHub.value).toBeUndefined();
});

test('a save behind an open profile that brings nothing in keeps what is selected in it', async () => {
  const { github, profiles } = await opened();
  await profiles.create({ name: 'mine', folder: '', start: { kind: 'empty' }, ownerType: undefined });
  await saved(profiles);
  const loading = vi.spyOn(profiles.editor.value!, 'load');

  github.hold();
  await importAs(profiles, 'service');
  const loadsBeforeTheSync = loading.mock.calls.length;
  github.release();
  await saved(profiles);

  expect(loading.mock.calls.length).toBe(loadsBeforeTheSync);
});

test('profiles kept in the browser alone are saved nowhere else', async () => {
  const profiles = new Profiles(
    new FakeGitRepository(),
    { read: () => undefined, write: () => undefined },
    () => undefined,
  );
  await profiles.refresh();
  expect(await importAs(profiles, 'service')).toBeUndefined();
  expect(profiles.sync.value).toEqual({ status: 'none' });
  expect(profiles.savesToGitHub.value).toBeUndefined();
});
