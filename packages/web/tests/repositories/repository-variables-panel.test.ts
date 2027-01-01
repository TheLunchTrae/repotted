import { h, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories, type Repository } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { repositoryProfilesKey } from '../../src/app/repositories/saved-assignments.js';
import { VariablesOnGitHub } from '../../src/app/repositories/variables-on-github.js';
import { PanelVariables } from '../../src/views/repositories/repository-variables.js';
import { type FakeNode, stubDocument } from '../support/fake-document.js';
import { memory } from '../support/preferences.js';
import { writeFiles } from '../support/profile-files.js';

const repository: Repository = {
  full_name: 'lunch/app',
  private: false,
  owner_type: null,
  topics: [],
  pushed_at: null,
  archived: false,
};

function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

async function opened(assignment: Readonly<Record<string, unknown>>) {
  await writeFiles({ 'base.yaml': 'variables: [{ name: TEAM, value: t }]\n' });
  const github = new FakeGitHub({
    variables: [
      { name: 'TEAM', value: 'old' },
      { name: 'REGION', value: 'eu' },
      { name: 'STAGE', value: 'beta' },
    ],
  });
  const browser = memory({ [repositoryProfilesKey]: { 'lunch/app': assignment } });
  const preferences = new SharedPreferences(github, browser, () => undefined);
  const profiles = new Profiles(github, browser, () => undefined);
  const assignments = new RepositoryProfiles(preferences, profiles);
  const onGitHub = new VariablesOnGitHub(github, () => undefined);
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(async () => {
    render(null, parent);
    await pageDrawn();
    vi.unstubAllGlobals();
  });
  render(
    h(PanelVariables, {
      repository,
      repositories: new Repositories(github, { login: 'lunch', name: null }, preferences, browser, () => undefined),
      profiles,
      assignments,
      onGitHub,
      onEdit: () => undefined,
      onMakeShared: () => undefined,
    }),
    parent,
  );
  const toggle = (): FakeNode | undefined =>
    body.all((element) => element.localName === 'button' && element.attributes.has('aria-expanded'))[0];
  return { body, profiles, assignments, onGitHub, toggle };
}

test('the variables of a repository are said to be read until every profile it uses is', async () => {
  const { body, profiles, assignments } = await opened({ profiles: ['base.yaml'] });
  expect(body.text).toContain('Reading your profiles…');

  await profiles.refresh();
  await pageDrawn();
  expect(body.text).toContain('Reading your profiles…');
  expect(body.text).not.toContain('None yet.');

  await assignments.check();
  await pageDrawn();
  expect(body.text).toContain('TEAMt');
  expect(body.text).not.toContain('Reading your profiles…');
});

test('the button that shows the variables only on GitHub stays, so it keeps the focus', async () => {
  const { body, profiles, assignments, onGitHub, toggle } = await opened({ profiles: ['base.yaml'] });
  await profiles.refresh();
  await assignments.check();
  await pageDrawn();
  const button = toggle();
  expect([button?.text, button?.attributes.get('aria-expanded')]).toEqual(['Show variables only on GitHub', 'false']);

  const reading = onGitHub.read('lunch/app');
  await pageDrawn();
  expect(toggle()).toBe(button);
  await reading;
  await pageDrawn();
  expect(toggle()).toBe(button);
  expect([button?.text, button?.attributes.get('aria-expanded')]).toEqual(['Hide variables only on GitHub', 'true']);
  expect(body.text).toContain('2 more variables are only on GitHub. Repotted leaves them alone.');

  onGitHub.close();
  await pageDrawn();
  expect(toggle()).toBe(button);
  expect(button?.attributes.get('aria-expanded')).toBe('false');
});

test('with full ownership of variables, those only on GitHub are said to be deleted by an apply', async () => {
  const { body, profiles, assignments, onGitHub } = await opened({
    profiles: ['base.yaml'],
    authoritative: ['variables'],
  });
  await profiles.refresh();
  await assignments.check();
  await onGitHub.read('lunch/app');
  await pageDrawn();

  expect(body.text).toContain('This repository has full section ownership of Variables, so an apply deletes them.');
  expect(body.text).not.toContain('leaves them alone');
});
