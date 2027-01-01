import { h, options, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { AddressedRepository } from '../../src/app/navigation/addressed-repository.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories, type Repository } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { VariablesOnGitHub } from '../../src/app/repositories/variables-on-github.js';
import { RepositoriesPage } from '../../src/views/repositories/repositories.js';
import { browser } from '../support/fake-browser.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
import { memory } from '../support/preferences.js';

const names = ['lunch/api', 'lunch/app', 'lunch/docs', 'trae/dotfiles', 'trae/site'];
/** Drawing a row reads whether its repository is archived, as drawing the details of an opened one does. */
const drawn = new Set<string>();

// Effects, and what cleans up after them, wait for a frame, which never comes here.
options.requestAnimationFrame = queueMicrotask;

function listed(name: string): Repository {
  return {
    full_name: name,
    private: false,
    owner_type: null,
    topics: [],
    pushed_at: null,
    get archived() {
      drawn.add(name);
      return false;
    },
  };
}

function repositoriesWithFolder(folder: readonly string[]): Repositories {
  const preferences = memory({ [repositoryFoldersKey]: [{ name: 'Lunch', repositories: folder }] });
  const github = new FakeGitHub();
  const shared = new SharedPreferences(github, preferences, () => undefined);
  const repositories = new Repositories(github, { login: 'trae', name: null }, shared, preferences, () => undefined);
  repositories.list.value = {
    source: 'admin',
    repositories: names.map(listed),
    missing_permissions: [],
    refused_installations: [],
  };
  return repositories;
}

function named(repositories: Repositories, name: string): Repository {
  const found = repositories.list.value?.repositories.find((repository) => repository.full_name === name);
  if (found === undefined) {
    throw new Error(`${name} isn't listed.`);
  }
  return found;
}

function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

async function rowsDrawnAfter(change: () => void): Promise<string[]> {
  drawn.clear();
  change();
  await pageDrawn();
  return names.filter((name) => drawn.has(name));
}

function openPage() {
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(async () => {
    render(null, parent);
    await pageDrawn();
    vi.unstubAllGlobals();
  });
  const rowsWhere = (matches: (row: FakeNode) => boolean): (string | undefined)[] =>
    body
      .all((element) => element.localName === 'li' && element.classes.includes('selectable-row'))
      .filter(matches)
      .map((row) => row.querySelector('button')?.attributes.get('data-repository'));
  return {
    show: (repositories: Repositories): void => {
      const profiles = new Profiles(
        new FakeGitHub(),
        { read: () => undefined, write: () => undefined },
        () => undefined,
      );
      const unused = (): never => {
        throw new Error('Nothing here starts an apply.');
      };
      render(
        h(RepositoriesPage, {
          repositories,
          address: new AddressedRepository(repositories, browser('/').router),
          profiles,
          assignments: new RepositoryProfiles(repositories.preferences, profiles),
          variablesOnGitHub: new VariablesOnGitHub(new FakeGitHub(), () => undefined),
          handlers: {
            onCapture: unused,
            onCompare: unused,
            onApply: unused,
            onApplyImport: unused,
            onApplyProfiles: unused,
            onBatch: unused,
            onBatchImport: unused,
            onReviewProfiles: unused,
            onEditOwnSettings: unused,
            onMakeShared: unused,
          },
        }),
        parent,
      );
    },
    selected: () => rowsWhere((row) => row.querySelector('input')?.attributes.get('checked') === 'true'),
    opened: () => rowsWhere((row) => row.querySelector('button')?.attributes.get('aria-pressed') === 'true'),
    hidden: () => rowsWhere((row) => row.classes.includes('selectable-row-hidden')),
    folderButton: () => body.all((element) => element.classes.includes('folder-select'))[0]?.text,
  };
}

test('selecting, opening or hiding a repository draws only its row again', async () => {
  const repositories = repositoriesWithFolder(['lunch/api', 'lunch/app', 'lunch/docs']);
  const api = named(repositories, 'lunch/api');
  const site = named(repositories, 'trae/site');
  const page = openPage();
  repositories.setShowHidden(true);
  expect(await rowsDrawnAfter(() => page.show(repositories))).toEqual(names);

  expect(await rowsDrawnAfter(() => repositories.select(api, true))).toEqual(['lunch/api']);
  expect(await rowsDrawnAfter(() => repositories.select(site, true))).toEqual(['trae/site']);
  expect(page.selected()).toEqual(['lunch/api', 'trae/site']);
  expect(await rowsDrawnAfter(() => repositories.deselectAll())).toEqual(['lunch/api', 'trae/site']);
  expect(page.selected()).toEqual([]);

  expect(await rowsDrawnAfter(() => repositories.open(api))).toEqual(['lunch/api']);
  expect(await rowsDrawnAfter(() => repositories.open(site))).toEqual(['lunch/api', 'trae/site']);
  expect(page.opened()).toEqual(['trae/site']);
  await rowsDrawnAfter(() => repositories.open(undefined));
  expect(page.opened()).toEqual([]);

  expect(await rowsDrawnAfter(() => repositories.hide([api]))).toEqual(['lunch/api']);
  expect(page.hidden()).toEqual(['lunch/api']);
});

test("a folder's button follows its selected repositories and one moved into it", async () => {
  const repositories = repositoriesWithFolder(['lunch/api', 'lunch/app']);
  const docs = named(repositories, 'lunch/docs');
  const page = openPage();
  await rowsDrawnAfter(() => page.show(repositories));
  expect(page.folderButton()).toBe('Select all');

  const inFolder = [named(repositories, 'lunch/api'), named(repositories, 'lunch/app')];
  await rowsDrawnAfter(() => repositories.selectEach(inFolder, true));
  expect(page.folderButton()).toBe('Deselect all');
  expect(await rowsDrawnAfter(() => repositories.moveToFolder([docs], 'Lunch'))).toEqual(['lunch/docs']);
  expect(page.folderButton()).toBe('Select all');
  await rowsDrawnAfter(() => repositories.select(docs, true));
  expect(page.folderButton()).toBe('Deselect all');
});

test("rows follow another account's repositories of the same names", async () => {
  const before = repositoriesWithFolder([]);
  const page = openPage();
  await rowsDrawnAfter(() => page.show(before));
  await rowsDrawnAfter(() => before.select(named(before, 'lunch/api'), true));

  const after = repositoriesWithFolder([]);
  await rowsDrawnAfter(() => page.show(after));
  expect(page.selected()).toEqual([]);
  await rowsDrawnAfter(() => after.select(named(after, 'lunch/app'), true));
  expect(page.selected()).toEqual(['lunch/app']);
});
