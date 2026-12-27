import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { repositoryFoldersKey } from '../../src/app/preferences/preference-changes.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { type ProfileListing, Profiles } from '../../src/app/profiles/profiles.js';
import { addableVariables, addVariables, addVariableToEach } from '../../src/app/repositories/add-variables.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { readFile } from '../../src/engine/files.js';
import { memory } from '../support/preferences.js';
import { entry } from '../support/profile-editor.js';
import { listed, writeFiles } from '../support/profile-files.js';

const library = 'definitions/variable';
const team = `${library}/TEAM.yaml`;
const key = `${library}/KEY.yaml`;
const environment = 'definitions/environment/production.yaml';
const untilReviewed = 'Nothing changes on GitHub until you review an apply.';

async function opened() {
  await writeFiles({
    [team]: 'kind: variable\nvariables: [{ name: TEAM, value: t }]\n',
    [key]: 'kind: variable\nvariables: [{ name: KEY, value: k }]\n',
    [`${library}/BROKEN.yaml`]: 'kind: variable\nvariables: [{ name: BROKEN }]\n',
    [environment]:
      'kind: environment\nenvironments:\n  - name: production\n    wait_timer: 5\n    variables: [{ name: team, value: typed }]\n',
    'base.yaml': '',
  });
  const github = new FakeGitHub();
  const browser = memory({
    [repositoryFoldersKey]: [{ name: 'Apps', repositories: ['lunch/app'], profiles: ['base.yaml', team] }],
  });
  const preferences = new SharedPreferences(github, browser, () => undefined);
  const repositories = new Repositories(github, { login: 'lunch', name: null }, preferences, browser, () => undefined);
  const profiles = new Profiles(github, browser, () => undefined);
  await profiles.refresh();
  const assignments = new RepositoryProfiles(preferences, profiles);
  const both: ProfileListing[] = [listed(profiles, 'TEAM'), listed(profiles, 'KEY')];
  return { browser, both, profiles, kept: { repositories, assignments, profiles } };
}

test('only a variable that can be read is offered', async () => {
  const { profiles } = await opened();

  expect(addableVariables(profiles).map(({ name }) => name)).toEqual(['KEY', 'TEAM']);
});

test('a folder gets the variables it lacks, and says which it had', async () => {
  const { browser, both, kept } = await opened();

  expect(await addVariables({ kind: 'folder', name: 'Apps' }, both, kept)).toEqual({
    done: { message: 'Added KEY to Apps.', detail: `It already had TEAM. ${untilReviewed}` },
  });
  expect(browser.kept[repositoryFoldersKey]).toEqual([
    { name: 'Apps', repositories: ['lunch/app'], profiles: ['base.yaml', team, key] },
  ]);
  expect(await addVariables({ kind: 'folder', name: 'Apps' }, both, kept)).toEqual({
    done: { message: 'Apps already has TEAM and KEY.' },
  });
});

test('a repository gets them in its own list, without those its folder gives', async () => {
  const { browser, both, kept } = await opened();

  expect(await addVariables({ kind: 'repository', name: 'lunch/app' }, both, kept)).toEqual({
    done: { message: 'Added KEY to lunch/app.', detail: `It already had TEAM. ${untilReviewed}` },
  });
  expect(browser.kept[repositoryProfilesKey]).toEqual({ 'lunch/app': { profiles: [key] } });
  expect(await addVariables({ kind: 'repository', name: 'lunch/api' }, both, kept)).toEqual({
    done: { message: 'Added 2 variables to lunch/api.', detail: untilReviewed },
  });
});

test('an environment links them, except one whose name it has a value for', async () => {
  const { both, profiles, kept } = await opened();
  const place = { kind: 'environment', environment: listed(profiles, 'production') } as const;

  expect(await addVariables(place, both, kept)).toEqual({
    done: { message: 'Added KEY to production.', detail: `It already had TEAM. ${untilReviewed}` },
  });
  expect(parse(await readFile(`/profiles/browser/${environment}`, 'utf8'))).toEqual({
    kind: 'environment',
    environments: [
      {
        name: 'production',
        wait_timer: 5,
        variables: [{ name: 'team', value: 'typed' }],
        references: { variables: ['../variable/KEY.yaml'] },
      },
    ],
  });
});

test('an environment with unsaved changes is left as it is', async () => {
  const { both, profiles, kept } = await opened();
  await profiles.select(listed(profiles, 'production'));
  const editor = profiles.editor.value!;
  const production = entry(editor, 'environments', 'production');
  await editor.changeEntry(production, { ...production.entry, wait_timer: 9 });
  const place = { kind: 'environment', environment: listed(profiles, 'production') } as const;

  expect(await addVariables(place, both, kept)).toEqual({
    problem: "production has changes that aren't saved. Save or reset them first.",
  });
});

test('one variable goes to each selected repository that lacks it', async () => {
  const { browser, both, kept } = await opened();
  const [variable] = both;
  const names = ['lunch/app', 'lunch/api', 'lunch/docs'];

  expect(await addVariableToEach(names, variable!, kept)).toEqual({
    done: { message: 'Added TEAM to 2 repositories.', detail: `1 already had it. ${untilReviewed}` },
  });
  expect(browser.kept[repositoryProfilesKey]).toEqual({
    'lunch/api': { profiles: [team] },
    'lunch/docs': { profiles: [team] },
  });
  expect(await addVariableToEach(names, variable!, kept)).toEqual({
    done: { message: 'Every selected repository already has TEAM.' },
  });
});

test('says why when the browser refuses the change', async () => {
  const { browser, both, kept } = await opened();
  browser.refuses = true;

  expect(await addVariables({ kind: 'folder', name: 'Apps' }, both, kept)).toHaveProperty('problem');
});
