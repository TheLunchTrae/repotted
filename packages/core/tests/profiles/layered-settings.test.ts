import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, expect, test } from 'vitest';

import { layerSettings } from '../../src/profiles/layered-settings.js';

const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-layers-')));

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function layers(texts: Readonly<Record<string, string>>): Promise<string[]> {
  for (const [name, text] of Object.entries(texts)) {
    await writeFile(path.join(directory, name), text);
  }
  return Object.keys(texts).map((name) => path.join(directory, name));
}

async function overriddenIn(texts: Readonly<Record<string, string>>): Promise<string[]> {
  return (await layerSettings(await layers(texts))).overridden.map(
    ({ key, profile, overridden_by: overriding }) => `${key}: ${path.basename(profile)} < ${path.basename(overriding)}`,
  );
}

test('a setting is overridden by the last profile that sets it, and only when the repository gets another value', async () => {
  expect(
    await overriddenIn({
      'first.yaml': 'repository: { has_wiki: false, has_projects: false, has_issues: true }\n',
      'second.yaml': 'repository: { has_wiki: true, has_projects: false }\n',
      'third.yaml': 'repository: { has_wiki: true }\n',
    }),
  ).toEqual(['repository.has_wiki: first.yaml < third.yaml']);
});

test('settings in a group are told apart, and lists and entries are overridden whole', async () => {
  expect(
    await overriddenIn({
      'lockdown.yaml':
        'actions: { selected_actions: { verified_allowed: false, patterns_allowed: [a/b@*] } }\nenvironments: [{ name: Prod, wait_timer: 5 }]\nlabels: [{ name: bug, color: ff0000 }]\n',
      'mod.yaml':
        'actions: { selected_actions: { patterns_allowed: [a/b@*, c/d@*] } }\nenvironments: [{ name: prod, wait_timer: 10 }]\nlabels: [{ name: bug, color: ff0000 }]\n',
    }),
  ).toEqual([
    'actions.selected_actions.patterns_allowed: lockdown.yaml < mod.yaml',
    'environments/prod: lockdown.yaml < mod.yaml',
  ]);
});

test('a Pages site a later profile turns off, and one that replaces that, name the later profile', async () => {
  expect(
    await overriddenIn({ 'site.yaml': 'pages: { build_type: workflow }\n', 'none.yaml': 'pages: { absent: true }\n' }),
  ).toEqual(['pages.build_type: site.yaml < none.yaml']);
  expect(
    await overriddenIn({ 'none.yaml': 'pages: { absent: true }\n', 'site.yaml': 'pages: { build_type: workflow }\n' }),
  ).toEqual(['pages.absent: none.yaml < site.yaml']);
});

test('a definition a profile references counts as that profile', async () => {
  expect(
    (
      await overriddenIn({
        'main.yaml': 'kind: ruleset\nrulesets: [{ name: Main, enforcement: active }]\n',
        'base.yaml': 'references: { rulesets: [./main.yaml] }\n',
        'loose.yaml': 'rulesets: [{ name: Main, enforcement: disabled }]\n',
      })
    ).filter((line) => line.includes('base.yaml')),
  ).toEqual(['rulesets/Main: base.yaml < loose.yaml']);
});
