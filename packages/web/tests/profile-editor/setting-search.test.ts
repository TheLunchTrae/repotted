import { expect, test } from 'vitest';

import { ProfileEditor } from '../../src/app/profile-editor/profile-editor.js';
import { settingSections } from '../../src/app/profile-editor/setting-fields.js';
import {
  matchesSearch,
  searchSynonymsBySettingPath,
  searchWords,
} from '../../src/app/profile-editor/setting-search.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { field, opened as openedFrom, write } from '../support/profile-editor.js';

const fields = settingSections.flatMap((section) => section.groups.flatMap((group) => group.fields));

function find(query: string): string[] {
  const words = searchWords(query);
  return fields.filter((item) => matchesSearch(item, words)).map((item) => item.path.join('.'));
}

async function opened(text: string): Promise<ProfileEditor> {
  await mkdir('/profiles', { recursive: true });
  await writeFile('/profiles/web.yaml', text);
  const editor = new ProfileEditor('/profiles/web.yaml');
  await editor.load();
  return editor;
}

function found(editor: ProfileEditor): string[] {
  return editor.found.value.flatMap((group) => group.rows.map((row) => row.field.path.join('.')));
}

test('every other name belongs to a setting the editor has', () => {
  expect(
    Object.keys(searchSynonymsBySettingPath).filter((path) => !fields.some((item) => item.path.join('.') === path)),
  ).toEqual([]);
});

test('a setting is found by the start of each word typed, in its label, key, or other names', () => {
  for (const query of ['allow_squash', 'squash allow', 'squ', 'single commit']) {
    expect(find(query)).toContain('merge.allow_squash_merge');
  }
  expect(find('dco')).toEqual(['repository.web_commit_signoff_required']);
  // A word typed must start a word, so the middle of one finds nothing.
  expect(find('uash')).toEqual([]);
  expect(find('   ')).toHaveLength(fields.length);
});

test('a search for a setting finds the options under it, and a tab or group name finds its settings', () => {
  expect(find('has_pull_requests')).toContain('repository.pull_request_creation_policy');
  expect(find('pages')).toEqual(
    expect.arrayContaining(fields.filter((item) => item.section === 'pages').map((item) => item.path.join('.'))),
  );
});

test('a found option shows under the setting it belongs to, which is not counted', async () => {
  const editor = await opened('repository:\n  has_pull_requests: true\n');

  editor.search('who can create');

  expect(editor.filtering.value).toBe(true);
  expect(found(editor)).toEqual(['repository.has_pull_requests', 'repository.pull_request_creation_policy']);
  expect(editor.foundCount.value).toBe(1);
  expect(editor.found.value[0]).toMatchObject({ tab: 'Repository' });

  editor.clearFilters();
  expect(editor.filtering.value).toBe(false);
  expect(editor.query.value).toBe('');
});

test('one filter at a time shows what is managed, unsaved, or drafted, and a row stays while it is edited', async () => {
  const editor = await opened(
    'repository:\n  has_wiki: false\n  has_issues: true\ndrafts:\n  repository:\n    has_projects: true\n',
  );
  await editor.set(field('repository.has_issues'), false);

  editor.showOnly('unsaved');
  expect(found(editor)).toEqual(['repository.has_issues']);

  // Reset leaves the row where it is: what is found changes only with the search or a filter.
  await editor.reset(field('repository.has_issues'));
  expect(found(editor)).toEqual(['repository.has_issues']);
  editor.search('wiki');
  expect(found(editor)).toEqual([]);

  editor.showOnly('managed');
  editor.search('');
  expect(found(editor)).toEqual(['repository.has_issues', 'repository.has_projects', 'repository.has_wiki']);

  editor.showOnly('drafts');
  expect(found(editor)).toEqual(['repository.has_projects']);
  // A change over the draft keeps the setting among the drafts.
  await editor.set(field('repository.has_projects'), false);
  editor.search('proj');
  expect(found(editor)).toEqual(['repository.has_projects']);
});

test('a found setting that a change hides leaves the one above it to change back, and the count follows', async () => {
  const editor = await opened('repository:\n  has_pull_requests: true\n');
  editor.search('who can create');

  await editor.set(field('repository.has_pull_requests'), false);

  expect(found(editor)).toEqual(['repository.has_pull_requests']);
  expect(editor.foundCount.value).toBe(0);

  await editor.set(field('repository.has_pull_requests'), true);
  expect(found(editor)).toEqual(['repository.has_pull_requests', 'repository.pull_request_creation_policy']);
  expect(editor.foundCount.value).toBe(1);
});

test('a setting hidden for the value of the one above it is not found', async () => {
  const editor = await opened('repository:\n  has_pull_requests: false\n');

  editor.search('who can create');

  expect(found(editor)).toEqual([]);
  expect(editor.foundSummary.value).toBe('No settings match “who can create”.');
});

test('a save or a discard finds again, so what it settled leaves the filter', async () => {
  const editor = await opened('repository:\n  has_wiki: false\ndrafts:\n  repository:\n    has_projects: true\n');
  await editor.set(field('repository.has_wiki'), true);
  editor.showOnly('unsaved');
  expect(found(editor)).toEqual(['repository.has_wiki']);

  await editor.save(write, 'draft');
  expect(found(editor)).toEqual([]);

  editor.showOnly('drafts');
  expect(found(editor)).toEqual(['repository.has_projects', 'repository.has_wiki']);
  await editor.discardDraft(write);
  expect(found(editor)).toEqual([]);
  expect(editor.foundSummary.value).toBe('No settings match this filter.');
});

test('with nothing found, the message says why and where else to look, and an emptied search shows the tabs', async () => {
  const editor = await opened('repository:\n  has_wiki: false\n');
  await editor.addEntry('labels', { name: 'bug' });

  editor.showOnly('unsaved');
  expect(editor.foundSummary.value).toContain(
    'Unsaved changes to Actions policies, rulesets, environments, variables, secret names, and labels',
  );
  // Punctuation alone is no word, so the filter is why nothing was found.
  editor.search('-');
  expect(editor.foundSummary.value).toContain('this filter');

  editor.showOnly(undefined);
  expect(editor.filtering.value).toBe(false);
  editor.search('wiki');
  expect(editor.foundSummary.value).toBe('1 setting found.');
  editor.search('');
  expect(editor.filtering.value).toBe(false);
});

test("a one-time apply's filter shows what it changes, saved to the apply or not", async () => {
  const editor = await openedFrom(
    {
      'base.yaml': 'repository:\n  has_projects: true\n  has_issues: true\n',
      'apply.yaml': 'apply_to: lunch/app\nextends: base.yaml\nrepository:\n  has_wiki: false\n',
    },
    'apply.yaml',
  );
  await editor.set(field('repository.has_issues'), false);

  editor.showOnly('changed');

  expect(found(editor)).toEqual(['repository.has_issues', 'repository.has_wiki']);
  await editor.reset(field('repository.has_issues'));
  await editor.set(field('repository.has_wiki'), undefined);
  await editor.save(write);
  expect(found(editor)).toEqual([]);
  expect(editor.foundSummary.value).toBe('Nothing is changed.');

  await editor.addEntry('labels', { name: 'bug' });
  expect(editor.foundSummary.value).toBe('1 entry changed.');
  expect(editor.changedEntriesFound.value.map(({ nameNowOrBefore }) => nameNowOrBefore)).toEqual(['bug']);
  editor.search('docs');
  expect(editor.foundSummary.value).toBe('Nothing that is changed matches “docs”.');
});

test('a fresh read finds again, and keeps a shown setting whose change is not saved', async () => {
  const editor = await opened('repository:\n  has_pull_requests: true\n  has_wiki: true\n');
  editor.search('who can create');
  await editor.set(field('repository.has_pull_requests'), false);

  await writeFile('/profiles/web.yaml', 'repository:\n  has_pull_requests: true\n');
  await editor.load();

  expect(found(editor)).toEqual(['repository.has_pull_requests']);

  await editor.reset(field('repository.has_pull_requests'));
  editor.search('wiki');
  editor.showOnly('managed');
  expect(found(editor)).toEqual([]);
});
