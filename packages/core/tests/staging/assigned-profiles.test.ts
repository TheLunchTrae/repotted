import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { applyPlan, StalePlanError } from '../../src/plan/apply.js';
import {
  createStagedApply,
  editStagedApply,
  planStagedApply,
  resolveStagedApply,
  saveStagedEdits,
} from '../../src/staging/staged.js';
import { FakeGitHub, liveRuleset } from '../support/fake-github.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory, write } = await temporaryFolder();

function at(name: string): string {
  return path.join(directory, name);
}

afterEach(async () => {
  await Promise.all((await readdir(directory)).map((name) => rm(at(name), { recursive: true })));
});

/** A staged apply of the first profile alone, to a repository that uses all of them in the order given. */
async function applyOfFirst(texts: Readonly<Record<string, string>>): Promise<string> {
  const files = Object.keys(texts).map(at);
  for (const [name, text] of Object.entries(texts)) {
    await write(name, text);
  }
  await createStagedApply(at('staged.yaml'), 'lunch/app', files.slice(0, 1));
  await editStagedApply(at('staged.yaml'), [{ assignedProfiles: files }]);
  return at('staged.yaml');
}

const ruleset = (enforcement: string): string =>
  `rulesets: [{ name: Main, target: branch, enforcement: ${enforcement}, rules: [{ type: deletion }] }]\n`;

test('leaves out what another of the repository’s profiles overrides, and says which one', async () => {
  const staged = await applyOfFirst({
    'base.yaml': `repository: { has_wiki: false, has_projects: false }\n${ruleset('active')}`,
    'loose.yaml': `repository: { has_wiki: true }\n${ruleset('disabled')}`,
  });

  const planned = await planStagedApply(new FakeGitHub(), staged);

  expect(planned.staged.profile).toEqual({ repository: { has_projects: false }, rulesets: [] });
  expect(planned.staged.sources.repository).toEqual({ has_projects: at('base.yaml') });
  expect(planned.staged.sources.rulesets).toEqual({});
  expect(planned.plan.changes.flatMap((change) => change.fields.map((field) => field.field))).toEqual(['has_projects']);
  expect(planned.overridden.map(({ key, overridden_by: by }) => [key, by])).toEqual([
    ['repository.has_wiki', at('loose.yaml')],
    ['rulesets/Main', at('loose.yaml')],
  ]);
});

test('a one-off edit applies over every profile, so it is not left out', async () => {
  const staged = await applyOfFirst({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'loose.yaml': 'repository: { has_wiki: true }\n',
  });
  await editStagedApply(staged, [{ path: ['repository', 'has_wiki'], value: false }]);

  const planned = await planStagedApply(new FakeGitHub(), staged);

  expect(planned.staged.profile.repository).toEqual({ has_wiki: false });
  expect(planned.overridden).toEqual([]);
});

test('full ownership in an apply of one profile keeps what the repository’s other profiles supply', async () => {
  const github = new FakeGitHub({
    rulesets: [
      liveRuleset(1, 'Main', { enforcement: 'evaluate' }),
      liveRuleset(2, 'Tags', { enforcement: 'evaluate' }),
      liveRuleset(3, 'Legacy', { enforcement: 'evaluate' }),
    ],
    labels: [
      { id: 1, name: 'defect', color: 'd73a4a', description: null, default: false },
      { id: 2, name: 'stale', color: 'cccccc', description: null, default: false },
    ],
  });
  const staged = await applyOfFirst({
    'base.yaml': ruleset('active'),
    'loose.yaml': `rulesets: [{ name: Main, enforcement: evaluate }, { name: Tags, enforcement: active }]\nlabels: [{ name: bug, renamed_from: [defect] }]\n`,
  });
  await editStagedApply(staged, [{ authoritative: ['rulesets', 'labels'] }]);

  const { plan } = await planStagedApply(github, staged);

  expect(plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual(['delete Legacy', 'delete stale']);
});

test('a profile that is not among the assigned ones applies whole, and ownership still keeps what those supply', async () => {
  await write('extra.yaml', `repository: { has_wiki: false, has_projects: false }\n${ruleset('active')}`);
  await write('loose.yaml', 'repository: { has_wiki: true }\nrulesets: [{ name: Tags, enforcement: active }]\n');
  await createStagedApply(at('staged.yaml'), 'lunch/app', [at('extra.yaml')]);
  await editStagedApply(at('staged.yaml'), [{ assignedProfiles: [at('loose.yaml')] }, { authoritative: ['rulesets'] }]);
  const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Tags'), liveRuleset(2, 'Legacy')] });

  const planned = await planStagedApply(github, at('staged.yaml'));

  expect(planned.staged.profile.repository).toEqual({ has_wiki: false, has_projects: false });
  expect(planned.overridden).toEqual([]);
  expect(planned.plan.changes.map((change) => `${change.action} ${change.target}`)).toEqual([
    'update repository settings',
    'create Main',
    'delete Legacy',
  ]);

  await editStagedApply(at('staged.yaml'), [{ path: ['repository', 'has_wiki'], value: true }]);
  await saveStagedEdits(at('staged.yaml'));
  expect(await readFile(at('extra.yaml'), 'utf8')).toContain('has_wiki: true');
});

test('a plan is stale once another of the repository’s profiles overrides more of it', async () => {
  const github = new FakeGitHub();
  const staged = await applyOfFirst({
    'base.yaml': 'repository: { has_wiki: false, has_projects: false }\n',
    'loose.yaml': 'repository: { has_wiki: true }\n',
  });
  const { plan } = await planStagedApply(github, staged);
  await writeFile(at('loose.yaml'), 'repository: { has_wiki: true, has_projects: true }\n');

  await expect(applyPlan(github, plan)).rejects.toBeInstanceOf(StalePlanError);
});

test('is refused while another of the repository’s profiles can’t be read', async () => {
  const staged = await applyOfFirst({ 'base.yaml': 'repository: { has_wiki: false }\n', 'loose.yaml': '{}\n' });
  await rm(at('loose.yaml'));

  await expect(resolveStagedApply(staged)).rejects.toThrow('loose.yaml');
});

test('an apply of every profile together names what a later one overrides, except what a warning names', async () => {
  await writeFile(at('base.yaml'), `repository: { has_wiki: false }\n${ruleset('active')}`);
  await writeFile(at('loose.yaml'), 'repository: { has_wiki: true }\nrulesets: [{ name: Main, absent: true }]\n');
  await createStagedApply(at('staged.yaml'), 'lunch/app', [at('base.yaml'), at('loose.yaml')]);

  const planned = await planStagedApply(new FakeGitHub(), at('staged.yaml'));

  expect(planned.overridden.map(({ key }) => key)).toEqual(['repository.has_wiki']);
  expect(planned.plan.warnings.map((warning) => warning.message)).toContain(
    'loose.yaml removes the ruleset "Main" that base.yaml adds, since later profiles override earlier ones',
  );
});

test('edits that a later profile sets too are not saved to the profile, where they would stop applying', async () => {
  const file = await applyOfFirst({
    'base.yaml': 'repository: { has_wiki: false }\n',
    'docs.yaml': 'repository: { has_wiki: true }\n',
  });
  await editStagedApply(file, [{ path: ['repository', 'has_wiki'], value: false }]);

  await expect(saveStagedEdits(file)).rejects.toThrow('docs.yaml applies after it, sets it too and wins');

  await editStagedApply(file, [
    { path: ['repository', 'has_wiki'], value: undefined },
    { path: ['repository', 'has_issues'], value: false },
  ]);
  await saveStagedEdits(file);
  expect(await readFile(at('base.yaml'), 'utf8')).toContain('has_issues: false');
});
