import { type OwnerType, resolveProfile } from '@repotted/core';
import { expect, test } from 'vitest';

import { stagedStore } from '../../src/app/apply/apply.js';
import { readFile, writeFile } from '../../src/engine/files.js';
import { field, opened, row, write } from '../support/profile-editor.js';

const file = '/profiles/web.yaml';
const organization = `owner_type: organization
repository:
  allow_forking: true
  has_wiki: false
actions:
  access_level: organization
rulesets:
  - name: Pushes
    target: push
    enforcement: active
    rules:
      - type: file_path_restriction
        parameters:
          restricted_file_paths: [".github/**"]
drafts:
  pages:
    public: true
`;

test('a profile shows only the settings and choices owners of its type have, and marks who alone has the rest', async () => {
  const personal = await opened({ 'web.yaml': 'owner_type: user\nrepository:\n  has_wiki: false\n' });
  expect(personal.ownerType.value).toBe('user');
  expect(row(personal, 'repository.allow_forking')).toBeUndefined();
  expect(row(personal, 'pages.public')).toBeUndefined();
  expect(row(personal, 'actions.access_level')?.optionsOffered.map((option) => option.value)).toEqual(['none', 'user']);
  expect(personal.settingsHiddenForOwnerTypeCount.value).toBeGreaterThan(5);

  const org = await opened({ 'web.yaml': organization });
  expect(row(org, 'repository.allow_forking')).toMatchObject({ value: true, ownerTag: undefined });
  expect(row(org, 'pages.public')).toMatchObject({ ownerTag: 'Enterprise Cloud' });
  expect(row(org, 'actions.access_level')?.optionsOffered.map((option) => option.value)).toEqual([
    'none',
    'organization',
  ]);
  expect(org.settingsHiddenForOwnerTypeCount.value).toBe(0);

  const any = await opened({ 'web.yaml': 'repository:\n  has_wiki: false\n' });
  expect(any.ownerType.value).toBeUndefined();
  expect(row(any, 'repository.allow_forking')).toMatchObject({ ownerTag: 'Organizations' });
  expect(row(any, 'repository.has_wiki')).toMatchObject({ ownerTag: undefined });
  expect(row(any, 'actions.access_level')?.optionsOffered).toHaveLength(3);
});

test('changing the type says what it leaves not managed, then leaves exactly that', async () => {
  const editor = await opened({ 'web.yaml': organization });

  expect(editor.ownerLeaving('user')).toEqual([
    'Allow forking',
    'Accessible from',
    'Ruleset Pushes',
    'Who can see the site (draft)',
  ]);
  expect(editor.ownerLeaving('any')).toEqual([]);

  await editor.changeOwnerType(write, 'user');

  expect(editor.saveError.value).toBeUndefined();
  const saved = await resolveProfile(file);
  expect(saved.profile).toEqual({ owner_type: 'user', repository: { has_wiki: false } });
  expect(saved.drafts).toEqual({});
  expect(editor.ownerType.value).toBe('user');
  expect(row(editor, 'repository.allow_forking')).toBeUndefined();

  await editor.changeOwnerType(write, 'any');
  expect((await resolveProfile(file)).profile).toEqual({ repository: { has_wiki: false } });
});

test('the type waits for unsaved changes, and for a file that changed since it was shown', async () => {
  const editor = await opened({ 'web.yaml': organization });

  await editor.set(field('repository.has_wiki'), true);
  expect(editor.canChangeOwnerType.value).toBe(false);
  await editor.changeOwnerType(write, 'user');
  expect(await readFile(file, 'utf8')).toBe(organization);

  await editor.resetAll();
  const elsewhere = organization.replace(
    '  has_wiki: false\n',
    '  has_wiki: false\nsecurity:\n  code_quality_setup:\n    state: configured\n',
  );
  await writeFile(file, elsewhere);
  await editor.changeOwnerType(write, 'user');

  expect(editor.saveError.value).toContain('changed since it was shown');
  expect(await readFile(file, 'utf8')).toBe(elsewhere);
  // The editor shows the file as it is now, so the list is right for the next try.
  expect(editor.ownerLeaving('user')).toHaveLength(5);
});

test("a type from a definition it references is that definition's to change, and one that sets what a type lacks stops the change", async () => {
  const typed = await opened({
    'base.yaml': 'kind: ruleset\nowner_type: organization\nrulesets: [{ name: Main }]\n',
    'web.yaml': 'references: { rulesets: [base.yaml] }\nrepository:\n  has_wiki: false\n',
  });
  expect(typed.ownerType.value).toBe('organization');
  expect(typed.ownerTypeFrom.value).toBe('base.yaml');

  const text = 'references: { rulesets: [base.yaml] }\nrepository:\n  has_wiki: false\n';
  const editor = await opened({
    'base.yaml': 'kind: ruleset\nrulesets: [{ name: Pushes, target: push }]\n',
    'web.yaml': text,
  });
  expect(editor.ownerTypeFrom.value).toBeUndefined();

  await editor.changeOwnerType(write, 'user');

  expect(editor.saveError.value).toContain('base.yaml');
  expect(await readFile(file, 'utf8')).toBe(text);
  expect(editor.ownerType.value).toBeUndefined();
});

test("a referenced definition's type holds even when the file repeats it, so the change is left to the definition", async () => {
  const text = 'owner_type: organization\nreferences: { rulesets: [base.yaml] }\n';
  const editor = await opened({
    'base.yaml': 'kind: ruleset\nowner_type: organization\nrulesets: [{ name: Main }]\n',
    'web.yaml': text,
  });

  expect(editor.ownerTypeFrom.value).toBe('base.yaml');
  await editor.changeOwnerType(write, 'any');

  expect(await readFile(file, 'utf8')).toBe(text);
});

test('a type from any one of several definitions is left to that definition', async () => {
  const text = 'owner_type: organization\nreferences: { rulesets: [typed.yaml, plain.yaml] }\n';
  const editor = await opened({
    'typed.yaml': 'kind: ruleset\nowner_type: organization\nrulesets: [{ name: Main }]\n',
    'plain.yaml': 'kind: ruleset\nrulesets: [{ name: Tags }]\n',
    'web.yaml': text,
  });

  expect(editor.ownerTypeFrom.value).toBe('typed.yaml');
  await editor.changeOwnerType(write, 'any');

  expect(await readFile(file, 'utf8')).toBe(text);
});

test('a change to a setting the new type lacks, made while the type change waits, goes with its row', async () => {
  const editor = await opened({ 'web.yaml': 'owner_type: organization\nrepository:\n  has_wiki: false\n' });
  const held = Promise.withResolvers<undefined>();

  const changing = editor.changeOwnerType(async (work) => {
    await held.promise;
    await work();
  }, 'user');
  await editor.set(field('repository.allow_forking'), true);
  await editor.set(field('repository.has_wiki'), true);
  held.resolve(undefined);
  await changing;

  expect(editor.saveError.value).toBeUndefined();
  expect(editor.ownerType.value).toBe('user');
  expect(editor.unsavedChangesProblem.value).toBeUndefined();
  expect(row(editor, 'repository.has_wiki')).toMatchObject({ value: true, unsaved: true });
  expect(editor.canSave.value).toBe(true);
});

test('a type change stops when the draft it would act on is not the one shown', async () => {
  const text = 'owner_type: organization\nrepository:\n  has_wiki: false\n';
  const editor = await opened({ 'web.yaml': text });
  const elsewhere = `${text}drafts:\n  repository:\n    has_issues: false\n`;
  await writeFile(file, elsewhere);

  await editor.changeOwnerType(write, 'user');

  expect(editor.saveError.value).toContain('draft changed elsewhere');
  expect(await readFile(file, 'utf8')).toBe(elsewhere);
});

function openedForRepositories(
  files: Readonly<Record<string, string>>,
  owner: OwnerType | undefined,
): ReturnType<typeof opened> {
  return opened(files, 'web.yaml', { ...stagedStore, ownerTypeOfRepositories: () => owner });
}

test('an apply to personal repositories offers nothing that only organizations have, and says nothing of it', async () => {
  const editor = await openedForRepositories({ 'web.yaml': 'apply_to: trae/site\n' }, 'user');

  expect(row(editor, 'repository.has_wiki')).toBeDefined();
  for (const path of ['repository.allow_forking', 'pages.public', 'security.code_quality_setup.state']) {
    expect(row(editor, path)).toBeUndefined();
  }
  expect(row(editor, 'actions.access_level')?.optionsOffered.map((option) => option.value)).toEqual(['none', 'user']);
  expect(editor.offersWhatOnlyOrganizationsHave.value).toBe(false);
  expect(editor.settingsHiddenForOwnerTypeCount.value).toBe(0);
  editor.search('allow forking');
  expect(editor.foundCount.value).toBe(0);
});

test('an apply to repositories of an organization, or of both kinds of owner, offers what organizations have', async () => {
  const files = { 'web.yaml': 'apply_to: lunch/app\n' };
  const organizations = await openedForRepositories(files, 'organization');
  expect(row(organizations, 'repository.allow_forking')).toMatchObject({ ownerTag: undefined });
  expect(row(organizations, 'actions.access_level')?.optionsOffered.map((option) => option.value)).toEqual([
    'none',
    'organization',
  ]);
  expect(organizations.offersWhatOnlyOrganizationsHave.value).toBe(true);

  const both = await openedForRepositories(files, undefined);
  expect(row(both, 'repository.allow_forking')).toMatchObject({ ownerTag: 'Organizations' });
  expect(row(both, 'actions.access_level')?.optionsOffered).toHaveLength(3);
});

test('an apply to a personal repository still shows what it already sets, until that is taken out', async () => {
  const editor = await openedForRepositories(
    {
      'web.yaml':
        'apply_to: trae/site\nrepository: { allow_forking: true, has_wiki: false }\nactions: { access_level: organization }\n',
    },
    'user',
  );
  expect(row(editor, 'repository.allow_forking')).toMatchObject({ value: true, ownerTag: 'Organizations' });
  expect(row(editor, 'actions.access_level')?.optionsOffered).toHaveLength(3);
  await editor.choose(field('actions.access_level'), 'none');
  expect(row(editor, 'actions.access_level')?.optionsOffered).toHaveLength(3);

  await editor.set(field('repository.allow_forking'), undefined);
  expect(row(editor, 'repository.allow_forking')).toMatchObject({ unsaved: true });
  await editor.save(write);
  expect(row(editor, 'repository.allow_forking')).toBeUndefined();
  expect(row(editor, 'actions.access_level')?.optionsOffered).toHaveLength(2);
  expect(row(editor, 'repository.has_wiki')).toMatchObject({ value: false });
});

test('an apply to a personal repository shows what its profile for any owner sets', async () => {
  const editor = await openedForRepositories(
    { 'web.yaml': 'apply_to: trae/site\nextends: base.yaml\n', 'base.yaml': 'repository: { allow_forking: true }\n' },
    'user',
  );
  expect(row(editor, 'repository.allow_forking')).toMatchObject({ value: true, source: 'base.yaml' });
  expect(row(editor, 'pages.public')).toBeUndefined();
});
