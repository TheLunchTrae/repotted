import { h, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { type FakeAccount, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { PanelSecrets } from '../../src/views/repositories/repository-secrets.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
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

interface PanelFiles {
  readonly text?: string;
  readonly read?: 'checked' | 'listed' | 'not at all';
}

async function panelOf(
  name: string,
  configRepository: string,
  { text = 'environments: [{ name: store, secrets: [{ name: ASC_KEY }] }]\n', read = 'checked' }: PanelFiles = {},
): Promise<FakeNode> {
  await writeFiles({ 'base.yaml': text });
  const github = new FakeGitHub({ account });
  const browser = memory({
    [repositoryProfilesKey]: { 'lunch/app': { profiles: ['base.yaml'] }, 'lunch/api': { profiles: ['base.yaml'] } },
  });
  const preferences = new SharedPreferences(github, browser, () => undefined);
  const profiles = new Profiles(github, browser, () => undefined);
  const assignments = new RepositoryProfiles(preferences, profiles);
  const repositories = new Repositories(github, { login: 'lunch', name: null }, preferences, browser, () => undefined);
  await repositories.load();
  if (read !== 'not at all') {
    await profiles.refresh();
  }
  if (read === 'checked') {
    await assignments.check();
  }
  const readsBefore = github.calls.length;
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(() => {
    render(null, parent);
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
  expect(github.calls).toHaveLength(readsBefore);
  return body;
}

test.each([
  ['private', 'lunch/app', 'a public', 'lunch/api', true],
  ['private', 'lunch/app', 'a private', 'lunch/app', false],
  ['private', 'lunch/app', 'an unlisted', 'lunch/gone', false],
  ['public', 'lunch/api', 'a public', 'lunch/api', false],
])(
  'the secrets of a %s repository with its profiles in %s say who can see the names',
  async (_visibility, name, _configVisibility, configRepository, warns) => {
    const { text } = await panelOf(name, configRepository);

    expect(text).toContain('In environment storeASC_KEYbase');
    expect(text.includes('Anyone can see these names.')).toBe(warns);
  },
);

test("an environment's list takes its name from its heading, whatever the environment is called", async () => {
  const body = await panelOf('lunch/app', 'lunch/app', {
    text: 'environments: [{ name: App Store Publish, secrets: [{ name: ASC_KEY }] }]\n',
  });
  const [list] = body.all((element) => element.localName === 'ul');
  const labeledBy = list?.attributes.get('aria-labelledby');

  expect(labeledBy).toMatch(/^\S+$/u);
  expect(body.all((element) => element.attributes.get('id') === labeledBy).map((element) => element.text)).toEqual([
    'In environment App Store Publish',
  ]);
});

test.each(['not at all', 'listed'] as const)(
  'secrets are not said to be missing from profiles that are read %s',
  async (read) => {
    const { text } = await panelOf('lunch/app', 'lunch/app', { text: '{}\n', read });

    expect(text).toContain('Reading your profiles…');
    expect(text).not.toContain('List the secrets it needs');
  },
);

test('profiles that are read and list no secrets offer only to list some', async () => {
  const { text } = await panelOf('lunch/app', 'lunch/app', { text: '{}\n' });

  expect(text).toBe('List the secrets it needs');
});
