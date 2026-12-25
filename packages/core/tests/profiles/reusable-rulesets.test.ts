import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parse } from 'yaml';

import { parseRepo } from '../../src/github/client.js';
import { applyPlan } from '../../src/plan/apply.js';
import { createPlan } from '../../src/plan/plan.js';
import { editProfile, resolveProfile, resolveProfilesTogether } from '../../src/profiles/profile.js';
import { FakeGitHub } from '../support/fake-github.js';

const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'repotted-ruleset-')));
const repo = parseRepo('lunch/app');

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function write(name: string, text: string): Promise<string> {
  const file = path.join(directory, name);
  await writeFile(file, text);
  return file;
}

describe('reusable rulesets', () => {
  test('direct and referenced application update the same target and preserve unrelated configuration', async () => {
    const definition = await write('main.yaml', 'kind: ruleset\nrulesets: [{ name: Main, enforcement: evaluate }]\n');
    const consumer = await write('service.yaml', 'references: { rulesets: [main.yaml] }\n');
    const github = new FakeGitHub({
      rulesets: [
        {
          id: 7,
          name: 'Main',
          target: 'branch',
          enforcement: 'active',
          bypass_actors: [{ actor_id: 42, actor_type: 'Integration', bypass_mode: 'always' }],
          conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
          rules: [{ type: 'deletion' }],
        },
        { id: 8, name: 'Release', target: 'tag', enforcement: 'active', bypass_actors: [], rules: [] },
      ],
    });
    const direct = await createPlan(github, repo, (await resolveProfile(definition)).profile);
    const referenced = await createPlan(github, repo, (await resolveProfile(consumer)).profile);

    expect(referenced.changes).toEqual(direct.changes);
    expect(direct.changes.map((change) => change.request)).toEqual([
      {
        method: 'PUT',
        path: '/repos/lunch/app/rulesets/7',
        body: {
          name: 'Main',
          target: 'branch',
          enforcement: 'evaluate',
          bypass_actors: [{ actor_id: 42, actor_type: 'Integration', bypass_mode: 'always' }],
          conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
          rules: [{ type: 'deletion' }],
        },
      },
    ]);
    const otherSections = { ...github.state, rulesets: undefined };
    await applyPlan(github, direct);
    expect({ ...github.state, rulesets: undefined }).toEqual(otherSections);
    expect(github.state.rulesets.map((ruleset) => ruleset.name).sort()).toEqual(['Main', 'Release']);
    expect((await createPlan(github, repo, (await resolveProfile(definition)).profile)).changes).toEqual([]);
  });

  test('uses references after earlier profiles and inline entries after references without flattening edits', async () => {
    const base = await write('base.yaml', 'rulesets: [{ name: Main, rules: [{ type: creation }] }]\n');
    const shared = await write(
      'shared.yaml',
      'kind: ruleset\nrulesets: [{ name: Main, rules: [{ type: deletion }] }]\n',
    );
    const consumer = await write('layered.yaml', 'references: { rulesets: [shared.yaml] }\n');
    expect((await resolveProfilesTogether([base, consumer])).sources.rulesets['Main']).toBe(shared);
    expect((await resolveProfilesTogether([base, consumer])).profile.rulesets).toEqual([
      { name: 'Main', rules: [{ type: 'deletion' }] },
    ]);
    await editProfile(consumer, [{ path: ['repository', 'has_wiki'], value: false }]);
    expect(parse(await readFile(consumer, 'utf8'))).toMatchObject({ references: { rulesets: ['shared.yaml'] } });
    await writeFile(
      consumer,
      'references: { rulesets: [shared.yaml] }\nrulesets: [{ name: Main, enforcement: disabled }]\n',
    );
    expect((await resolveProfilesTogether([base, consumer])).profile.rulesets).toEqual([
      { name: 'Main', enforcement: 'disabled' },
    ]);
  });

  test('keeps a same-target draft beside the applying definition and preserves references while editing it', async () => {
    const file = await write('draft-ruleset.yaml', 'kind: ruleset\nrulesets: [{ name: Main, enforcement: active }]\n');
    const consumer = await write('draft-consumer.yaml', 'references: { rulesets: [draft-ruleset.yaml] }\n');
    await editProfile(file, [
      { list: 'rulesets', name: 'Main', draft: true, entry: { name: 'Main', draft: true, enforcement: 'later' } },
    ]);
    const resolved = await resolveProfile(consumer);
    expect(resolved.profile.rulesets).toEqual([{ name: 'Main', enforcement: 'active' }]);
    expect(resolved.drafts.rulesets).toEqual([{ name: 'Main', draft: true, enforcement: 'later' }]);
    await expect(
      editProfile(file, [{ list: 'rulesets', name: 'Another', draft: true, entry: { name: 'Another', draft: true } }]),
    ).rejects.toThrow(/one target/u);
  });

  test.each([
    'kind: ruleset\nrulesets: []\n',
    'kind: ruleset\nrulesets: [{ name: Main }, { name: Release }]\n',
    'kind: ruleset\nrulesets: [{ name: Main }]\nrepository: { has_wiki: false }\n',
  ])('rejects a definition that does not describe exactly one ruleset: %s', async (text) => {
    const file = await write(`invalid-${text.length}.yaml`, text);
    await expect(resolveProfile(file)).rejects.toThrow(/ruleset/u);
  });
});
