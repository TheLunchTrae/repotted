import { h, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { type FakeAccount, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { PanelSecrets } from '../../src/views/repositories/repository-secrets.js';
import { stubDocument } from '../support/fake-document.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const listed = [
  { full_name: 'lunch/app', private: true, archived: false, permissions: { admin: true }, topics: [], pushed_at: null },
  {
    full_name: 'lunch/api',
    private: false,
    archived: false,
    permissions: { admin: true },
    topics: [],
    pushed_at: null,
  },
];
const account: FakeAccount = {
  login: 'lunch',
  name: null,
  repositories: listed,
  installations: [{ id: 1, account: 'lunch', selection: 'all', permissions: {}, repositories: listed }],
};

async function panelTextOf(name: string, configRepository: string): Promise<string> {
  await writeFiles({ 'base.yaml': 'environments: [{ name: store, secrets: [{ name: ASC_KEY }] }]\n' });
  const github = new FakeGitHub({ account });
  const browser = memory({
    [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml'] }, 'lunch/api': { profiles: ['base.yaml'] } },
  });
  const preferences = new SharedPreferences(github, browser, () => undefined);
  const profiles = new Profiles(github, browser, () => undefined);
  const assignments = new RepositoryProfiles(preferences, profiles);
  const repositories = new Repositories(github, { login: 'lunch', name: null }, preferences, browser, () => undefined);
  await repositories.load();
  await profiles.refresh();
  await assignments.check();
  const readsBefore = github.calls.length;
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const repository = repositories.list.value?.repositories.find((item) => item.full_name === name);
  if (repository === undefined) {
    throw new Error(`${name} isn't in the list.`);
  }
  render(
    h(PanelSecrets, {
      repository,
      repositories,
      profiles: Object.assign(Object.create(profiles), {
        source: { value: { kind: 'repository', repository: configRepository, path: '' } },
      }),
      assignments,
      onEditOwnSettings: () => undefined,
    }),
    parent,
  );
  const { text } = body;
  render(null, parent);
  expect(github.calls).toHaveLength(readsBefore);
  return text;
}

test.each([
  ['private', 'lunch/app', 'a public', 'lunch/api', true],
  ['private', 'lunch/app', 'a private', 'lunch/app', false],
  ['private', 'lunch/app', 'an unlisted', 'lunch/gone', false],
  ['public', 'lunch/api', 'a public', 'lunch/api', false],
])(
  'the secrets of a %s repository with its profiles in %s say who can see the names',
  async (_visibility, name, _configVisibility, configRepository, warns) => {
    const text = await panelTextOf(name, configRepository);

    expect(text).toContain('In environment storeASC_KEYbase');
    expect(text.includes('Anyone can see these names.')).toBe(warns);
  },
);
