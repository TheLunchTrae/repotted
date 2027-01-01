import { copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

import { parsePlan, profileFileJsonSchema } from '@repotted/core';

import { type GitHub, GitHubError, responseError } from '../../core/src/github/client.js';
import { FakeGitRepository } from '../../core/tests/support/fake-git.js';
import {
  answered,
  everyPermission,
  FakeFleet,
  FakeGitHub,
  gitHubAnswering,
  installedAccount,
  liveEnvironment,
  liveRuleset,
} from '../../core/tests/support/fake-github.js';
import { temporaryFolder } from '../../core/tests/support/temporary-folder.js';
import { installUrl, NotSignedInError } from '../src/auth/sign-in.js';
import { type Io, run } from '../src/commands.js';

const examples = path.join(import.meta.dirname, '../../../examples');
const { directory } = await temporaryFolder();
const fixtures = path.join(import.meta.dirname, 'fixtures');

interface Result {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

async function cliWith(github: GitHub, overrides: Partial<Io>, ...argv: string[]): Promise<Result> {
  let out = '';
  let err = '';
  const io: Io = {
    version: '0.0.0',
    env: {},
    github: () => Promise.resolve(github),
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    interactive: false,
    confirm: () => Promise.resolve(false),
    signIn: () => Promise.reject(new Error('no sign-in in this test')),
    signOut: () => Promise.reject(new Error('no sign-out in this test')),
    ...overrides,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function cli(github: GitHub, ...argv: string[]): Promise<Result> {
  return cliWith(github, {}, ...argv);
}

function document(result: Result): unknown {
  const parsed: unknown = JSON.parse(result.out);
  return parsed;
}

// Holds a document `--json` prints to its fixture, so a change to what scripts
// read from the CLI shows in review as a change to the file. Placeholders stand
// in for this test's folder and each key of `names`, such as a random id, so
// the file is the same on every machine.
async function fixture(name: string, result: Result, names: Record<string, string> = {}): Promise<void> {
  const roots = Object.entries({ ...names, [directory]: '<tests>', [path.resolve(examples)]: '<examples>' }).sort(
    ([a], [b]) => b.length - a.length,
  );
  const value: unknown = JSON.parse(result.out, (_key, value: unknown) => {
    if (typeof value !== 'string') {
      return value;
    }
    const root = roots.find(([prefix]) => value === prefix || value.startsWith(`${prefix}${path.sep}`));
    return root === undefined ? value : `${root[1]}${value.slice(root[0].length).replaceAll(path.sep, '/')}`;
  });
  await expect(`${JSON.stringify(value, null, 2)}\n`).toMatchFileSnapshot(path.join(fixtures, `${name}.json`));
}

async function savePlan(github: FakeGitHub, name: string): Promise<string> {
  const file = path.join(directory, name);
  const planned = await cli(github, 'plan', 'lunch/app', '--profile', path.join(examples, 'base.yaml'), '--out', file);
  expect(planned.code).toBe(0);
  return file;
}

function rateLimited(): Error {
  return responseError(403, { message: 'API rate limit exceeded for user ID 7.' }, { 'x-ratelimit-remaining': '0' });
}

describe('apply', () => {
  test('captures a selected ruleset and refuses its saved plan after the shared definition changes', async () => {
    const github = new FakeGitHub({
      rulesets: [
        { id: 1, name: 'Main', target: 'branch', enforcement: 'active', bypass_actors: [], rules: [] },
        { id: 2, name: 'Release', target: 'tag', enforcement: 'evaluate', bypass_actors: [], rules: [] },
      ],
    });
    const definition = path.join(directory, 'captured-ruleset.yaml');
    expect(
      (await cli(github, 'capture', 'lunch/app', '--kind', 'ruleset', '--name', 'Release', '--output', definition))
        .code,
    ).toBe(0);
    expect(parse(await readFile(definition, 'utf8'))).toEqual({
      kind: 'ruleset',
      owner_type: 'organization',
      rulesets: [{ name: 'Release', target: 'tag', enforcement: 'evaluate', bypass_actors: [], rules: [] }],
    });
    await writeFile(definition, 'kind: ruleset\nrulesets: [{ name: Release, enforcement: active }]\n');
    const consumer = path.join(directory, 'ruleset-consumer.yaml');
    await writeFile(consumer, 'references: { rulesets: [captured-ruleset.yaml] }\n');
    const saved = path.join(directory, 'ruleset-plan.json');
    expect((await cli(github, 'plan', 'lunch/app', '--profile', consumer, '--out', saved)).code).toBe(0);
    await writeFile(definition, 'kind: ruleset\nrulesets: [{ name: Release, enforcement: disabled }]\n');
    const applied = await cli(github, 'apply', saved, '--yes', '--json');
    expect(applied.code).toBe(1);
    expect(document(applied)).toMatchObject({ error: { kind: 'stale_plan' } });
    expect(github.writes).toEqual([]);
  });

  test('refuses to write without a terminal or --yes', async () => {
    const github = new FakeGitHub();
    const file = await savePlan(github, 'no-terminal.json');

    const result = await cli(github, 'apply', file);

    expect(result.code).toBe(2);
    expect(result.err).toContain('apply asks before it writes');
    expect(github.writes).toEqual([]);
  });

  test('asks to apply one change in the singular', async () => {
    const github = new FakeGitHub();
    const profile = path.join(directory, 'one-change.yaml');
    const file = path.join(directory, 'one-change.json');
    await writeFile(profile, 'repository: { has_wiki: false }\n');
    await cli(github, 'plan', 'lunch/app', '--profile', profile, '--out', file);
    const questions: string[] = [];
    const confirm = (question: string): Promise<boolean> => {
      questions.push(question);
      return Promise.resolve(false);
    };

    expect((await cliWith(github, { interactive: true, confirm }, 'apply', file)).code).toBe(1);

    expect(questions).toEqual(['Apply 1 change to lunch/app? [y/N] ']);
  });

  test.each([
    { name: 'text that is not JSON', text: 'hello', problem: 'is not valid JSON' },
    { name: 'JSON that is no plan', text: '{ "a": 1 }', problem: '→ at repository' },
    { name: 'a batch plan with parts missing', text: '{ "plans": [] }', problem: '→ at batch' },
  ])('names a plan file that holds $name, and what is wrong with it', async ({ text, problem }) => {
    const file = path.join(directory, 'not-a-plan.json');
    await writeFile(file, text);

    const result = await cli(new FakeGitHub(), 'apply', file, '--yes');

    expect(result.code).toBe(1);
    expect(result.err).toContain(
      `${file} is not a plan this version of Repotted can apply. Plan again with repotted plan --out.\n`,
    );
    expect(result.err).toContain(problem);
  });

  test('refuses a plan that version 0.2.0 saved, which has no list of skipped drafts', async () => {
    const github = new FakeGitHub();
    const file = await savePlan(github, 'older.json');
    const plan = parsePlan(JSON.parse(await readFile(file, 'utf8')));
    await writeFile(file, JSON.stringify({ ...plan, skipped: undefined }));

    const result = await cli(github, 'apply', file, '--yes');

    expect(result.code).toBe(1);
    expect(result.err).toContain('Plan again with repotted plan --out.\n');
    expect(result.err).toContain('→ at skipped');
    expect(github.writes).toEqual([]);
  });

  test.each([
    {
      args: ['capture', 'lunch/app', '--kind', 'rulesets'],
      message: '--kind is actions-policy, ruleset, environment, or variable',
    },
    {
      args: ['capture', 'lunch/app', '--name', 'Main'],
      message: '--name needs --kind to select a reusable definition.',
    },
    { args: ['capture', 'app'], message: 'Expected a repository as owner/name, got "app"' },
    { args: ['plan', 'app', '--profile', 'any.yaml'], message: 'Expected a repository as owner/name, got "app"' },
    { args: ['stage', 'any.yaml', '--new', 'app'], message: 'Expected a repository as owner/name, got "app"' },
    { args: ['sync', 'any', '--repository', 'app'], message: 'Expected a repository as owner/name, got "app"' },
    {
      args: ['plan', 'lunch/app', '--profile', 'any.yaml', '--authoritative', 'ruleset'],
      message:
        '--authoritative is autolinks, actions_policies, rulesets, environments, variables, or labels, each given once at most',
    },
    {
      args: ['stage', 'any.yaml', '--authoritative', 'labels', '--authoritative', 'labels'],
      message:
        '--authoritative is autolinks, actions_policies, rulesets, environments, variables, or labels, each given once at most',
    },
    {
      args: ['stage', 'any.yaml', '--set', 'made-up-value-0123'],
      message: '--set takes key=value, as in repository.has_wiki=false',
    },
    {
      args: ['capture', 'lunch/app', '--kind', 'ruleset'],
      message: '--kind needs --name, the name on GitHub of what to capture.',
    },
    {
      args: ['stage', 'any-batch', '--batch'],
      message: '--batch needs --new or --join for each repository to start with.',
    },
    {
      args: ['plan', 'lunch/app', '--profile', 'rulesets.yaml', '--profile', 'labels.yaml'],
      message: 'plan takes one --profile. To apply several together, give them to stage, then plan that.',
    },
    { args: ['toString'], message: 'Unknown command: toString' },
    { args: ['__proto__'], message: 'Unknown command: __proto__' },
  ])('refuses as misuse: $message', async ({ args, message }) => {
    const result = await cli(new FakeGitHub(), ...args, '--json');

    expect(document(result)).toEqual({ error: { kind: 'usage', message } });
    expect(result.code).toBe(2);
  });

  test('without a command, prints the usage as misuse', async () => {
    const result = await cli(new FakeGitHub());

    expect(result).toMatchObject({ code: 2, out: '' });
    expect(result.err).toContain('Usage: repotted <command>');
  });

  test('--help lists full ownership for plan and stage', async () => {
    const { out } = await cli(new FakeGitHub(), '--help');
    const from = (start: string, end: string): string => out.slice(out.indexOf(start), out.indexOf(end));

    expect(from('  plan <owner/repo>', '  apply <')).toContain('[--authoritative section]...');
    expect(from('  stage <file> [--set', '  stage <folder> --batch')).toContain('[--authoritative section]...');
  });

  test('writes nothing when the prompt is declined', async () => {
    const github = new FakeGitHub();
    const file = await savePlan(github, 'declined.json');

    const result = await cliWith(github, { interactive: true, confirm: () => Promise.resolve(false) }, 'apply', file);

    expect(result.code).toBe(1);
    expect(result.err).toBe('Nothing applied.\n');
    expect(github.writes).toEqual([]);
  });
});

describe('--json', () => {
  test('captures an environment definition by its target name without writing GitHub', async () => {
    const github = new FakeGitHub({
      environments: [liveEnvironment('Production', { wait_timer: 15 })],
    });
    const result = await cli(github, 'capture', 'lunch/app', '--kind', 'environment', '--name', 'production', '--json');
    expect(result.code).toBe(0);
    expect(document(result)).toMatchObject({
      profile: { kind: 'environment', environments: [{ name: 'Production', wait_timer: 15 }] },
    });
    expect(github.writes).toEqual([]);
  });

  test('captures one variable as a definition that a plan applies', async () => {
    const github = new FakeGitHub({ variables: [{ name: 'TEAM', value: 'A1' }] });
    const file = path.join(directory, 'TEAM.yaml');

    const captured = await cli(github, 'capture', 'lunch/app', '--kind', 'variable', '--name', 'team', '-o', file);

    expect(captured).toMatchObject({ code: 0, err: `Wrote ${file}\n` });
    expect(await readFile(file, 'utf8')).toBe('kind: variable\nvariables:\n  - name: TEAM\n    value: A1\n');
    github.state.variables = [];
    const planned = await cli(github, 'plan', 'lunch/app', '--profile', file);
    expect(planned.out).toContain('+ create variable "TEAM"\n      value: unset -> "A1"');
  });

  test('plans, saves and applies with nothing but JSON on stdout', async () => {
    const github = new FakeGitHub();
    const profile = path.join(directory, 'one-change-per-section.yaml');
    await writeFile(
      profile,
      `repository: { has_projects: false }
merge: { allow_merge_commit: false }
actions: { default_workflow_permissions: read }
rulesets:
  - name: Main
    bypass_actors: [{ actor_id: 5, actor_type: RepositoryRole, bypass_mode: exempt }]
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }
    rules: [{ type: pull_request, parameters: { required_approving_review_count: 1 } }]
`,
    );
    const file = path.join(directory, 'plan.json');

    const planned = await cli(github, 'plan', 'lunch/app', '--profile', profile, '--out', file, '--json');
    expect(planned).toMatchObject({ code: 0, err: '' });
    expect(document(planned)).toEqual(JSON.parse(await readFile(file, 'utf8')));
    expect(github.writes).toEqual([]);
    await fixture('plan', planned);

    const applied = await cli(github, 'apply', file, '--yes', '--json');
    expect(applied).toMatchObject({ code: 0, err: '' });
    const { changes } = parsePlan(document(planned));
    expect(document(planned)).toHaveProperty('changes', changes);
    expect(document(applied)).toEqual({ repository: 'lunch/app', applied: changes });
  });

  test('captures a repository as its profile and warnings', async () => {
    const github = new FakeGitHub().fail(
      'GET /repos/lunch/app/environments',
      answered(403, 'Resource not accessible by integration'),
    );

    const result = await cli(github, 'capture', 'lunch/app', '--json');

    expect(result).toMatchObject({ code: 0, err: '' });
    await fixture('capture', result);
    expect((await cli(github, 'capture', 'lunch/app')).err).toBe(
      'warning: Skipped environments: GitHub refused to read environments (Resource not accessible by integration); that needs the Actions read permission\n',
    );
  });

  test('captures into a file and prints the same profile', async () => {
    const file = path.join(directory, 'captured.yaml');

    const result = await cli(new FakeGitHub(), 'capture', 'lunch/app', '--output', file, '--json');

    expect(result).toMatchObject({ code: 0, err: '' });
    expect(document(result)).toMatchObject({ repository: 'lunch/app', profile: { repository: { has_wiki: true } } });
    expect(await readFile(file, 'utf8')).toBe((await cli(new FakeGitHub(), 'capture', 'lunch/app')).out);
  });

  test('reports a stale plan with what the repository needs now, and writes nothing', async () => {
    const github = new FakeGitHub();
    const profile = path.join(directory, 'wiki-and-projects.yaml');
    await writeFile(profile, 'repository: { has_wiki: false, has_projects: false }\n');
    const file = path.join(directory, 'stale.json');
    await cli(github, 'plan', 'lunch/app', '--profile', profile, '--out', file, '--json');
    github.state.repository = { ...github.state.repository, has_projects: false };

    const result = await cli(github, 'apply', file, '--yes', '--json');

    expect(result.code).toBe(1);
    await fixture('apply-stale', result);
    expect(github.writes).toEqual([]);
  });

  test('reports a write that fails partway with the changes made and the one that failed', async () => {
    const planner = new FakeGitHub();
    const file = await savePlan(planner, 'partial.json');
    const changes = parsePlan(JSON.parse(await readFile(file, 'utf8'))).changes;
    expect(changes.length).toBeGreaterThan(2);

    const github = new FakeGitHub().fail(
      'PUT /repos/lunch/app/actions/permissions/workflow',
      new GitHubError(500, 'Server Error'),
    );

    const result = await cli(github, 'apply', file, '--yes', '--json');

    expect(result).toMatchObject({ code: 1, err: '' });
    expect(changes[2]?.target).toBe('workflow permissions');
    expect(document(result)).toMatchObject({
      error: { kind: 'apply_failed', applied: changes.slice(0, 2), failed: changes[2] },
    });
    await fixture('apply-partway', result);
  });

  test('marks a write that fails on a rate limit as one', async () => {
    const file = await savePlan(new FakeGitHub(), 'limited.json');

    const result = await cli(new FakeGitHub().fail(/^(?!GET )/u, rateLimited()), 'apply', file, '--yes', '--json');

    expect(document(result)).toMatchObject({ error: { kind: 'apply_failed', reason: null, rate_limited: true } });
  });

  test('marks the changes the App may not make, in the plan and its text', async () => {
    const github = new FakeGitHub({
      account: installedAccount({ administration: 'read' }),
    });
    const profile = path.join(directory, 'wiki.yaml');
    await writeFile(profile, 'repository: { has_wiki: false }\n');

    const planned = await cli(github, 'plan', 'lunch/app', '--profile', profile, '--json');
    await fixture('plan-locked', planned);
    expect((await cli(github, 'plan', 'lunch/app', '--profile', profile)).out).toContain(
      '~ update repository settings (locked: Needs Administration write)',
    );
  });

  test("gives GitHub's reason for a write it refuses for good", async () => {
    const file = await savePlan(new FakeGitHub(), 'refused.json');
    const refusing = new FakeGitHub().fail(
      /^(?!GET )/u,
      responseError(403, {
        message: 'Resource not accessible by integration',
        documentation_url: 'https://docs.github.com/rest/repos/repos#update-a-repository',
      }),
    );

    const result = await cli(refusing, 'apply', file, '--yes', '--json');

    expect(document(result)).toMatchObject({
      error: { kind: 'apply_failed', applied: [], reason: 'Needs Administration write' },
    });
    await fixture('apply-failed', result);
    // Only text output links GitHub's docs, after the failure.
    expect(JSON.stringify(document(result))).not.toContain('docs.github.com');
    expect((await cli(refusing, 'apply', file, '--yes')).err).toMatch(
      /^Failed to update repository settings after 0 of the plan's changes: Resource not accessible by integration\n.*\nSee https:\/\/docs\.github\.com\/rest\/repos\/repos#update-a-repository\n$/su,
    );
  });

  test("links GitHub's docs after a failure in text, and leaves them out of JSON", async () => {
    const github = new FakeGitHub().fail(
      /^/u,
      responseError(404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest/repos/repos' }),
    );

    expect(await cli(github, 'capture', 'lunch/app')).toMatchObject({
      code: 1,
      err: 'repotted: Not Found\nSee https://docs.github.com/rest/repos/repos\n',
    });
    expect(document(await cli(github, 'capture', 'lunch/app', '--json'))).toEqual({
      error: { kind: 'error', message: 'Not Found' },
    });
  });

  test('reports failures and misuse as JSON errors with their exit codes', async () => {
    const github = new FakeGitHub();
    const file = await savePlan(github, 'unconfirmed.json');

    const unconfirmed = await cli(github, 'apply', file, '--json');
    expect(unconfirmed.code).toBe(2);
    expect(document(unconfirmed)).toEqual({ error: { kind: 'usage', message: 'apply --json needs --yes.' } });
    expect(github.writes).toEqual([]);

    const malformed = await cli(github, 'plan', 'lunch/app', '--json=true');
    expect(malformed).toMatchObject({ code: 2, err: '' });
    expect(document(malformed)).toMatchObject({ error: { kind: 'usage' } });

    const missing = await cli(github, 'plan', 'lunch/app', '--profile', path.join(directory, 'none.yaml'), '--json');
    expect(missing.code).toBe(1);
    expect(document(missing)).toMatchObject({ error: { kind: 'error' } });
    expect(missing.err).toBe('');
  });
});

describe('batch', () => {
  async function batchPlace(): Promise<{ profile: string; folder: string }> {
    const root = await mkdtemp(path.join(directory, 'batch-'));
    const profile = path.join(root, 'profile.yaml');
    await writeFile(profile, 'repository: { has_wiki: false }\n');
    return { profile, folder: path.join(root, 'batch') };
  }

  function startBatch(
    github: GitHub,
    { profile, folder }: { profile: string; folder: string },
    repositories: readonly string[],
    ...options: string[]
  ): Promise<Result> {
    const members = repositories.flatMap((repository) => ['--new', repository]);
    return cli(github, 'stage', folder, '--batch', ...members, '--profile', profile, ...options);
  }

  test('starts a batch, leaves a value out everywhere, plans each repository and applies them one at a time', async () => {
    const { profile, folder } = await batchPlace();
    const fakes = [new FakeGitHub({}, 'lunch/app'), new FakeGitHub({}, 'lunch/web')];
    const github = new FakeFleet(fakes);

    const started = await startBatch(github, { profile, folder }, ['lunch/app', 'lunch/web'], '--json');
    expect(started).toMatchObject({ code: 0, err: '' });
    const id = /"id":"([^"]+)"/u.exec(started.out)?.[1];
    expect(id).toBeDefined();
    const names = { [path.dirname(folder)]: '<batch>', [id ?? '']: '<id>' };
    await fixture('batch', started, names);

    const edited = await cli(
      github,
      'stage',
      folder,
      '--repo',
      'lunch/web',
      '--set',
      'repository.has_projects=false',
      '--json',
    );
    expect(document(edited)).toMatchObject({
      repository: 'lunch/web',
      profile: { repository: { has_projects: false } },
    });
    const everywhere = await cli(github, 'stage', folder, '--exclude', 'repository.has_wiki', '--everywhere', '--json');
    await fixture('batch-everywhere', everywhere, names);

    const plans = path.join(folder, '..', 'plans.json');
    const planned = await cli(github, 'plan', '--staged', folder, '--out', plans, '--json');
    expect(planned.code).toBe(0);
    await fixture('batch-plan', planned, names);

    const applied = await cli(github, 'apply', plans, '--yes', '--json');
    expect(applied.code).toBe(0);
    await fixture('batch-apply', applied, names);
    expect(fakes.map((fake) => fake.writes)).toEqual([
      [],
      [{ method: 'PATCH', path: '/repos/lunch/web', body: { has_projects: false } }],
    ]);
    // The batch ended with its last repository.
    await expect(stat(folder)).rejects.toHaveProperty('code', 'ENOENT');
  });

  test('says in text how each repository went, and exits 1 when one did not finish', async () => {
    const { profile, folder } = await batchPlace();
    const laterProfile = path.join(path.dirname(folder), 'later.yaml');
    await writeFile(laterProfile, 'repository: { has_issues: false }\n');
    const app = new FakeGitHub({}, 'lunch/app');
    const github = new FakeFleet([app]);
    const started = await startBatch(
      github,
      { profile, folder },
      ['lunch/app', 'lunch/gone'],
      '--profile',
      laterProfile,
    );
    expect(started.err).toContain(`from ${profile}, then ${laterProfile}`);
    const plans = path.join(folder, 'plans.json');

    const planned = await cli(github, 'plan', '--staged', folder, '--out', plans);
    expect(planned.code).toBe(1);
    expect(planned.out).toContain('lunch/app: 1 change');
    expect(planned.err).toContain('lunch/gone could not be planned: Not Found');

    const left = await cli(github, 'stage', folder, '--leave-out', 'lunch/gone');
    expect(left.out).toBe('lunch/app\nlunch/gone (left out)\n');

    app.fail('PATCH /repos/lunch/app', answered(422, 'Validation failed'));
    const confirmed: string[] = [];
    const failed = await cliWith(
      github,
      {
        interactive: true,
        confirm: (question) => {
          confirmed.push(question);
          return Promise.resolve(true);
        },
      },
      'apply',
      plans,
    );
    expect(confirmed).toEqual(['Apply 1 change to 1 repository, one at a time? [y/N] ']);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('lunch/app: Failed to update');
    expect(failed.err).toContain(
      `1 repository did not finish. Review what is left with: repotted plan --staged ${folder}`,
    );

    const discarded = await cli(github, 'stage', folder, '--discard', '--json');
    expect(document(discarded)).toEqual({ discarded: folder, warnings: [] });
  });

  test.each([false, true])('discards a damaged batch and reports the file kept (json: %s)', async (json) => {
    const { profile, folder } = await batchPlace();
    const github = new FakeGitHub();
    const started = await startBatch(github, { profile, folder }, ['lunch/app', 'lunch/web']);
    expect(started.code).toBe(0);
    const file = path.join(folder, 'lunch', 'web.yaml');
    const damaged = 'apply_to: lunch/other\n';
    await writeFile(file, damaged);

    const discarded = await cli(github, 'stage', folder, '--discard', ...(json ? ['--json'] : []));

    expect(discarded.code).toBe(0);
    const message = `${file} applies to lunch/other, not lunch/web, so Repotted leaves it as it is`;
    if (json) {
      expect(document(discarded)).toEqual({
        discarded: folder,
        warnings: [{ repository: 'lunch/web', file, message }],
      });
      expect(discarded.err).toBe('');
    } else {
      expect(discarded.err).toContain(`Removed the batch in ${folder}.`);
      expect(discarded.err).toContain(`warning: lunch/web: ${message}\n`);
    }
    expect(await readFile(file, 'utf8')).toBe(damaged);
    await expect(stat(path.join(folder, 'batch.yaml'))).rejects.toHaveProperty('code', 'ENOENT');
    await expect(stat(path.join(folder, 'lunch', 'app.yaml'))).rejects.toHaveProperty('code', 'ENOENT');
    expect(github.writes).toEqual([]);
  });

  test('marks a write of a batch that fails on a rate limit as one', async () => {
    const { profile, folder } = await batchPlace();
    const github = new FakeGitHub();
    await startBatch(github, { profile, folder }, ['lunch/app']);
    const plans = path.join(folder, '..', 'limited-plans.json');
    await cli(github, 'plan', '--staged', folder, '--out', plans);
    github.fail(/^(?!GET )/u, rateLimited());

    const batch = await cli(github, 'apply', plans, '--yes', '--json');

    expect(document(batch)).toMatchObject({ results: [{ status: 'apply_failed', reason: null, rate_limited: true }] });
  });

  test('applies only the repositories named, stops after a failure when asked, and takes one out', async () => {
    const { profile, folder } = await batchPlace();
    const fakes = ['app', 'web', 'api'].map((name) => new FakeGitHub({}, `lunch/${name}`));
    const github = new FakeFleet(fakes);
    await startBatch(github, { profile, folder }, ['lunch/app', 'lunch/web', 'lunch/api']);
    const plans = path.join(folder, '..', 'plans.json');
    await cli(github, 'plan', '--staged', folder, '--out', plans);

    const missing = await cli(github, 'apply', plans, '--yes', '--only', 'lunch/none');
    expect(missing).toMatchObject({ code: 1, out: '' });
    expect(missing.err).toContain('no plan for lunch/none');

    fakes[0]?.fail('PATCH /repos/lunch/app', answered(422, 'Validation failed'));
    const stopped = await cli(
      github,
      'apply',
      plans,
      '--yes',
      '--only',
      'lunch/app',
      '--only',
      'LUNCH/web',
      '--stop-on-failure',
      '--json',
    );
    expect(stopped.code).toBe(1);
    await fixture('batch-apply-stopped', stopped, { [path.dirname(folder)]: '<batch>' });
    expect(fakes.map((fake) => fake.writes.length)).toEqual([1, 0, 0]);

    const taken = await cli(github, 'stage', folder, '--repo', 'lunch/api', '--discard', '--json');
    expect(document(taken)).toMatchObject({
      repository: 'lunch/api',
      file: path.join(folder, 'lunch', 'api.yaml'),
      kept: false,
      batch: { members: [{ repository: 'lunch/app' }, { repository: 'lunch/web' }] },
    });
    const profiled = await cli(github, 'stage', folder, '--discard', '--profile', profile);
    expect(profiled.code).toBe(2);
    const everywhere = await cli(
      github,
      'stage',
      folder,
      '--exclude',
      'repository.has_wiki',
      '--everywhere',
      '--save-to-profile',
    );
    expect(everywhere.code).toBe(2);
  });

  test('refuses options that belong to the other kind of staged apply', async () => {
    const { profile, folder } = await batchPlace();
    const github = new FakeGitHub();
    const file = path.join(folder, '..', 'one.yaml');

    const several = await cli(github, 'stage', file, '--new', 'lunch/app', '--new', 'lunch/web', '--json');
    expect(several.code).toBe(2);
    expect(document(several)).toMatchObject({ error: { kind: 'usage' } });
    expect(several.out).toContain('--batch');
    const joined = await cli(github, 'stage', file, '--new', 'lunch/app', '--join', file);
    expect(joined.err).toContain('--join is for a batch folder');

    await mkdir(folder);
    expect((await cli(github, 'stage', folder)).err).toContain('holds no batch');
    await startBatch(github, { profile, folder }, ['lunch/app']);
    const unnamed = await cli(github, 'stage', folder, '--set', 'repository.has_wiki=true');
    expect(unnamed.code).toBe(2);
    expect(unnamed.err).toContain('--repo');
    const profiled = await cli(github, 'stage', folder, '--new', 'lunch/web', '--profile', profile);
    expect(profiled.err).toContain('--profile needs --batch');
    const named = await cli(github, 'plan', 'lunch/app', '--staged', folder);
    expect(named.code).toBe(2);

    const single = await savePlan(github, 'single-for-batch-options.json');
    const onlyOne = await cli(github, 'apply', single, '--yes', '--only', 'lunch/app');
    expect(onlyOne.err).toContain('--only and --stop-on-failure are for a batch plan');
  });
});

describe('action commands', () => {
  const limited = responseError(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
  const github = gitHubAnswering({
    '/users/actions': { login: 'actions', type: 'Organization' },
    '/repos/Github/CodeQL-Action': { full_name: 'github/codeql-action', archived: false },
    '/repos/Github/CodeQL-Action/git/ref/tags/v3': { ref: 'refs/tags/v3' },
    '/repos/Github/CodeQL-Action/contents/init?ref=v3': [],
    '/repos/octo-org/deploy': { full_name: 'octo-org/deploy', archived: false },
    '/repos/octo-org/old-deploy': { full_name: 'octo-org/old-deploy', archived: true },
    '/repos/octo-org/limited': limited,
    '/search/repositories?q=setup%20dotnet%20archived%3Afalse&sort=stars&order=desc&per_page=10': {
      items: [
        { full_name: 'actions/setup-dotnet', description: 'Set up .NET', stargazers_count: 1140 },
        { full_name: 'dotnet/sdk', description: null, stargazers_count: 320 },
      ],
    },
    '/repos/actions/setup-dotnet/contents/': [{ name: 'action.yml', type: 'file' }],
    '/repos/dotnet/sdk/contents/': [{ name: 'README.md', type: 'file' }],
  });

  test('check-actions says what each pattern matches, as JSON or as lines', async () => {
    const patterns = [
      'actions/*',
      'Github/CodeQL-Action/init@v3',
      'octo-org/deploy@v9',
      'octo-org/deplyo@*',
      '!octo-org/old-deploy@*',
      'space-org*/*',
      'octo org/tools',
    ];

    const checked = await cli(github, 'check-actions', ...patterns, '--json');
    expect(checked).toMatchObject({ code: 1, err: '' });
    await fixture('check-actions', checked);

    const atTheLimit = await cli(github, 'check-actions', 'octo-org/limited', '--json');
    expect(atTheLimit).toMatchObject({ code: 1, err: '' });
    await fixture('check-actions-limited', atTheLimit);

    const lines = await cli(github, 'check-actions', 'actions/*', '!octo-org/old-deploy@*', '*');
    expect(lines).toEqual({
      code: 0,
      out: [
        'actions/*: any repository from actions, an organization',
        '!octo-org/old-deploy@*: blocks octo-org/old-deploy, archived',
        '*: matches every action',
        '',
      ].join('\n'),
      err: '',
    });
    expect(await cli(github, 'check-actions')).toMatchObject({ code: 2 });
  });

  test('find-actions lists repositories and their action files, as JSON or as lines', async () => {
    const found = await cli(github, 'find-actions', 'setup', 'dotnet', '--json');
    expect(found).toMatchObject({ code: 0, err: '' });
    await fixture('find-actions', found);

    expect(await cli(github, 'find-actions', 'setup dotnet')).toMatchObject({
      code: 0,
      out: 'actions/setup-dotnet (1.1k stars, action.yml): Set up .NET\ndotnet/sdk (320 stars, no action.yml at the top)\n',
    });
    expect(await cli(github, 'find-actions')).toMatchObject({ code: 2 });
  });

  test('a rate limit fails with its message, and says in JSON that it is one', async () => {
    const search = gitHubAnswering({
      '/search/repositories?q=setup%20archived%3Afalse&sort=stars&order=desc&per_page=10': limited,
    });

    const failed = await cli(search, 'find-actions', 'setup', '--json');
    expect(failed.code).toBe(1);
    await fixture('find-actions-limited', failed);
    expect(await cli(search, 'find-actions', 'setup')).toMatchObject({
      code: 1,
      err: 'repotted: API rate limit exceeded\n',
    });
  });
});

describe('account commands', () => {
  const { pages: _pages, ...everyPermissionButPages } = everyPermission;
  const account = { ...installedAccount(everyPermissionButPages), name: 'Lunch' };
  const signedOut = {
    github: () => Promise.reject(new NotSignedInError('Not signed in to GitHub. Run repotted login.')),
  };

  test('repos lists what the App reaches, as JSON or as lines', async () => {
    const github = new FakeGitHub({ account });

    const listed = await cli(github, 'repos', '--json');
    expect(listed).toMatchObject({ code: 0, err: '' });
    await fixture('repos', listed);

    expect(await cli(github, 'repos')).toMatchObject({
      code: 0,
      out: 'lunch/app (private)\n',
      err: "The Repotted App on lunch doesn't have the Pages permission yet. Repotted can't read or change what needs it until an owner of lunch accepts it: https://github.com/settings/installations/1\n",
    });
  });

  test('repos says why a list is empty', async () => {
    const none = await cli(new FakeGitHub({ account: { ...account, installations: [] } }), 'repos');
    expect(none).toMatchObject({ code: 0, out: '' });
    expect(none.err).toContain('not installed on any repositories');

    const suspended = new GitHubError(403, 'This installation has been suspended');
    const refused = await cli(new FakeGitHub({ account }).fail(/installations\/1\/repositories/u, suspended), 'repos');
    expect(refused).toMatchObject({
      code: 0,
      out: '',
      err: "GitHub won't list the repositories of lunch, so they're left out: This installation has been suspended. An owner of lunch can check the App's installation: https://github.com/settings/installations/1\n",
    });

    const admin = await cli(new FakeGitHub({ account: { login: 'lunch', name: null, repositories: [] } }), 'repos');
    expect(admin.err).toBe('This token administers no repositories.\n');
  });

  test('a missing or rejected sign-in fails with its own kind', async () => {
    const missing = await cliWith(new FakeGitHub(), signedOut, 'repos', '--json');
    expect(missing).toMatchObject({ code: 1, err: '' });
    expect(document(missing)).toEqual({
      error: { kind: 'signed_out', message: 'Not signed in to GitHub. Run repotted login.' },
    });

    const rejected = await cli(
      new FakeGitHub({ account }).fail(/^/u, new GitHubError(401, 'Bad credentials')),
      'repos',
      '--json',
    );
    expect(rejected.code).toBe(1);
    expect(document(rejected)).toEqual({ error: { kind: 'signed_out', message: 'Bad credentials' } });

    // A passing problem, such as a refresh that could not reach GitHub, may clear on the next try.
    const passing = await cliWith(
      new FakeGitHub(),
      {
        github: () =>
          Promise.reject(new NotSignedInError('Could not refresh. Not signed in.', ['Could not refresh.'], false)),
      },
      'repos',
      '--json',
    );
    expect(document(passing)).toMatchObject({ error: { kind: 'error' } });

    const refused = new FakeGitHub({ account }).fail(
      /^/u,
      new GitHubError(403, 'Resource not accessible by integration'),
    );
    expect(document(await cli(refused, 'repos', '--json'))).toMatchObject({ error: { kind: 'error' } });
  });

  test('logout removes the sign-in and says whether there was one', async () => {
    const removed = await cliWith(new FakeGitHub(), { signOut: () => Promise.resolve(true) }, 'logout', '--json');
    expect(removed).toMatchObject({ code: 0, err: '' });
    await fixture('logout', removed);

    const none = await cliWith(new FakeGitHub(), { signOut: () => Promise.resolve(false) }, 'logout', '--json');
    expect(document(none)).toEqual({ removed: false });

    expect(await cliWith(new FakeGitHub(), { signOut: () => Promise.resolve(true) }, 'logout')).toMatchObject({
      code: 0,
      out: 'Signed out.\n',
    });
  });

  test('status treats a token GitHub rejects as signed out', async () => {
    const github = new FakeGitHub({ account }).fail('GET /user', new GitHubError(401, 'Bad credentials'));

    const result = await cli(github, 'status', '--json');

    expect(result).toMatchObject({ code: 1, err: '' });
    await fixture('status-rejected', result);

    const fromVariable = await cliWith(github, { env: { GH_TOKEN: 'token' } }, 'status', '--json');
    expect(document(fromVariable)).toEqual({
      signed_in: false,
      reason: 'rejected',
      message: 'GitHub rejected the token in GH_TOKEN.',
      problems: [],
      token_variable: 'GH_TOKEN',
      install_url: installUrl,
    });
  });

  test('status names the account, or says it is signed out with exit 1', async () => {
    const signedIn = await cli(new FakeGitHub({ account }), 'status', '--json');
    expect(signedIn).toMatchObject({ code: 0, err: '' });
    await fixture('status', signedIn);

    const otherApp = await cliWith(
      new FakeGitHub({ account }),
      { env: { REPOTTED_GITHUB_CLIENT_ID: 'Iv1.other' } },
      'status',
      '--json',
    );
    expect(document(otherApp)).toMatchObject({ signed_in: true, install_url: null });

    const out = await cliWith(new FakeGitHub(), signedOut, 'status', '--json');
    expect(out).toMatchObject({ code: 1, err: '' });
    expect(document(out)).toEqual({
      signed_in: false,
      reason: 'not_signed_in',
      message: 'Not signed in to GitHub. Run repotted login.',
      problems: [],
      token_variable: null,
      install_url: installUrl,
    });
  });

  test('status passes on why a sign-in could not be read', async () => {
    const problem = 'Could not read the OS keychain: locked.';
    const result = await cliWith(
      new FakeGitHub(),
      { github: () => Promise.reject(new NotSignedInError(`${problem} Not signed in to GitHub.`, [problem])) },
      'status',
      '--json',
    );

    expect(document(result)).toMatchObject({ signed_in: false, reason: 'not_signed_in', problems: [problem] });
  });

  const code = {
    deviceCode: 'device',
    userCode: 'ABCD-1234',
    verificationUri: 'https://github.com/login/device',
    pollIntervalSeconds: 5,
    expiresAtEpochMilliseconds: Date.UTC(2026, 0, 1),
  };

  test('login --json prints the code, then the outcome, one JSON document per line', async () => {
    const entered = Promise.withResolvers<undefined>();
    let printed = '';

    const result = await cliWith(
      new FakeGitHub(),
      {
        signIn: () => Promise.resolve({ code, finished: entered.promise }),
        out: (text) => {
          printed += text;
          // The code is out before the user has entered it.
          entered.resolve(undefined);
        },
      },
      'login',
      '--json',
    );

    expect(result).toMatchObject({ code: 0, err: '' });
    await expect(printed).toMatchFileSnapshot(path.join(fixtures, 'login.jsonl'));
  });

  test('login --json ends with an error line when the sign-in fails after the code', async () => {
    const result = await cliWith(
      new FakeGitHub(),
      { signIn: () => Promise.resolve({ code, finished: Promise.reject(new Error('The code expired.')) }) },
      'login',
      '--json',
    );

    expect(result).toMatchObject({ code: 1, err: '' });
    const lines = result.out
      .trimEnd()
      .split('\n')
      .map((line): unknown => JSON.parse(line));
    expect(lines[0]).toMatchObject({ event: 'code' });
    expect(lines[1]).toEqual({ event: 'error', error: { kind: 'error', message: 'The code expired.' } });
  });

  test('login prints the code on stderr and where to install the App once signed in', async () => {
    const result = await cliWith(
      new FakeGitHub(),
      { signIn: () => Promise.resolve({ code, finished: Promise.resolve() }) },
      'login',
    );

    expect(result.code).toBe(0);
    expect(result.err).toContain('open https://github.com/login/device and enter the code ABCD-1234');
    expect(result.out).toContain('Signed in.');
  });
});

describe('profile commands', () => {
  test('profile resolves a profile as JSON and saves edits to its file', async () => {
    const file = path.join(directory, 'base.yaml');
    await copyFile(path.join(examples, 'base.yaml'), file);

    const shown = await cli(new FakeGitHub(), 'profile', file, '--json');
    expect(shown).toMatchObject({ code: 0, err: '' });
    expect(document(shown)).toMatchObject({ chain: [file], sources: { repository: { has_projects: file } } });

    const edited = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--set',
      'repository.has_wiki=true',
      '--set',
      'merge.allow_squash_merge=true',
      '--set',
      'merge.squash_merge_commit_title=PR_TITLE',
      '--set',
      'merge.squash_merge_commit_message=PR_BODY',
      '--json',
    );
    expect(edited).toMatchObject({ code: 0, err: '' });
    expect(document(edited)).toMatchObject({
      profile: { repository: { has_wiki: true }, merge: { squash_merge_commit_title: 'PR_TITLE' } },
      sources: { repository: { has_wiki: file } },
    });
    expect(await readFile(file, 'utf8')).toContain('has_wiki: true');

    const removed = await cli(new FakeGitHub(), 'profile', file, '--unset', 'repository.has_wiki', '--json');
    expect(document(removed)).not.toHaveProperty('profile.repository.has_wiki');
    expect(await readFile(file, 'utf8')).not.toContain('has_wiki');
  });

  test('profile --preview shows what applies before and after the edits and saves nothing', async () => {
    const file = path.join(directory, 'preview.yaml');
    const text =
      'repository: { has_wiki: false }\nrulesets: [{ name: Main }]\ndrafts: { repository: { has_projects: true } }\n';
    await writeFile(file, text);

    const previewed = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--set',
      'repository.has_projects=true',
      '--unset',
      'drafts.repository.has_projects',
      '--drop-ruleset',
      'Main',
      '--preview',
      '--json',
    );
    expect(previewed).toMatchObject({ code: 0, err: '' });
    expect(document(previewed)).toEqual({
      before: 'repository:\n  has_wiki: false\nrulesets:\n  - name: Main\n',
      after: 'repository:\n  has_projects: true\n  has_wiki: false\n',
    });
    expect(await readFile(file, 'utf8')).toBe(text);

    const shown = await cli(new FakeGitHub(), 'profile', file, '--unset', 'repository.has_wiki', '--preview');
    expect(shown).toMatchObject({
      code: 0,
      out: 'rulesets:\n  - name: Main\n',
      err: `Preview only: ${file} is not saved\n`,
    });
  });

  test('profile renames a ruleset in place when its write follows its drop, and drops an environment', async () => {
    const file = path.join(directory, 'entries.yaml');
    await writeFile(
      file,
      'rulesets:\n  - name: Old # the main one\n    enforcement: active\n  - name: Tags\nenvironments: [{ name: -legacy }]\n',
    );

    const edited = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--drop-ruleset',
      'Old',
      '--ruleset',
      '{"name":"New","enforcement":"evaluate"}',
      '--drop-environment=-legacy',
      '--json',
    );

    expect(edited).toMatchObject({ code: 0, err: '' });
    expect(document(edited)).toMatchObject({ profile: { rulesets: [{ name: 'New' }, { name: 'Tags' }] } });
    expect(await readFile(file, 'utf8')).toBe(
      'rulesets:\n  - name: New # the main one\n    enforcement: evaluate\n  - name: Tags\n',
    );
  });

  test('profile writes, drafts and drops labels', async () => {
    const file = path.join(directory, 'labels.yaml');
    await writeFile(file, "labels: [{ name: bug, color: 'd73a4a' }, { name: old }]\n");

    const edited = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--label',
      '{"name":"Bug","color":"d73a4a","description":"Something is wrong"}',
      '--label',
      '{"name":"later","draft":true}',
      '--drop-label=OLD',
      '--json',
    );

    expect(edited).toMatchObject({ code: 0, err: '' });
    expect(document(edited)).toMatchObject({
      profile: { labels: [{ name: 'Bug', description: 'Something is wrong' }] },
      drafts: { labels: [{ name: 'later' }] },
    });

    const dropped = await cli(new FakeGitHub(), 'profile', file, '--drop-draft-label', 'later', '--json');
    expect(document(dropped)).not.toHaveProperty('drafts.labels.0');
    expect(await readFile(file, 'utf8')).not.toContain('later');
  });

  test('profile writes, drafts and drops variables', async () => {
    const file = path.join(directory, 'variables.yaml');
    await writeFile(file, "variables: [{ name: TEAM, value: '1' }, { name: OLD, value: '2' }]\n");

    const edited = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--variable',
      '{"name":"team","value":"3"}',
      '--variable',
      '{"name":"LATER","draft":true}',
      '--drop-variable=old',
      '--json',
    );
    expect(document(edited)).toMatchObject({
      profile: { variables: [{ name: 'team', value: '3' }] },
      drafts: { variables: [{ name: 'LATER' }] },
    });

    await cli(new FakeGitHub(), 'profile', file, '--drop-draft-variable', 'LATER');
    expect(await readFile(file, 'utf8')).not.toContain('LATER');
  });

  test('profile saves a draft, finishes it when its write follows its drop, and plan skips drafts', async () => {
    const file = path.join(directory, 'drafts.yaml');
    await writeFile(file, 'repository: { has_wiki: false }\n');

    const drafted = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--ruleset',
      '{"name":"Main","draft":true,"enforcement":"maybe"}',
      '--set',
      'drafts.repository.has_issues=false',
    );
    expect(drafted.code).toBe(0);
    expect(drafted.err).toContain('Drafts, left out of plans: repository.has_issues, ruleset "Main"');
    expect(drafted.err).toContain('warning: Draft ruleset "Main":');

    const planned = await cli(new FakeGitHub(), 'plan', 'lunch/app', '--profile', file, '--json');
    expect(document(planned)).toMatchObject({
      skipped: [
        { section: 'repository', target: 'has_issues' },
        { section: 'rulesets', target: 'Main' },
      ],
    });

    const finished = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--drop-draft-ruleset',
      'Main',
      '--ruleset',
      '{"name":"Main","enforcement":"evaluate"}',
      '--json',
    );
    expect(finished).toMatchObject({ code: 0, err: '' });
    expect(document(finished)).toMatchObject({
      profile: { rulesets: [{ name: 'Main', enforcement: 'evaluate' }] },
      drafts: { repository: { has_issues: false } },
      warnings: [],
    });
  });

  test('profile drops a draft environment and keeps the environment of the same name', async () => {
    const file = path.join(directory, 'draft-environments.yaml');
    await writeFile(file, 'environments: [{ name: npm, wait_timer: 1 }, { name: NPM, draft: true, wait_timer: 2 }]\n');

    const dropped = await cli(new FakeGitHub(), 'profile', file, '--drop-draft-environment', 'npm', '--json');
    expect(dropped.code).toBe(0);
    expect(document(dropped)).toMatchObject({ profile: { environments: [{ name: 'npm', wait_timer: 1 }] } });
    expect(document(dropped)).not.toHaveProperty('drafts.environments');
  });

  test('profile refuses a ruleset that is not an object with a name, as misuse', async () => {
    for (const text of ['[]', '{"enforcement":"active"}', 'Main']) {
      const result = await cli(
        new FakeGitHub(),
        'profile',
        path.join(examples, 'base.yaml'),
        '--ruleset',
        text,
        '--json',
      );

      expect(result.code).toBe(2);
      expect(document(result)).toMatchObject({ error: { kind: 'usage' } });
    }
  });

  test('profile refuses an edit without a value, as misuse', async () => {
    const result = await cli(
      new FakeGitHub(),
      'profile',
      path.join(examples, 'base.yaml'),
      '--set',
      'repository.has_wiki',
      '--json',
    );

    expect(result.code).toBe(2);
    expect(document(result)).toMatchObject({ error: { kind: 'usage' } });
  });

  test('profile changes the owner type on its own and leaves what the type lacks not managed', async () => {
    const file = path.join(directory, 'owner.yaml');
    await writeFile(file, 'owner_type: organization\nrepository: { allow_forking: true, has_wiki: false }\n');

    const shown = await cli(new FakeGitHub(), 'profile', file, '--json');
    expect(document(shown)).toMatchObject({
      owner_source: file,
      owner_changes: { user: ['repository.allow_forking'], organization: [] },
    });

    const mixed = await cli(
      new FakeGitHub(),
      'profile',
      file,
      '--owner-type',
      'user',
      '--unset',
      'repository.has_wiki',
    );
    expect(mixed.code).toBe(2);
    const previewed = await cli(new FakeGitHub(), 'profile', file, '--owner-type', 'user', '--preview');
    expect(previewed.code).toBe(2);
    expect(await readFile(file, 'utf8')).not.toContain('owner_type: user');
    const unknown = await cli(new FakeGitHub(), 'profile', file, '--owner-type', 'enterprise');
    expect(unknown.code).toBe(2);

    const changed = await cli(new FakeGitHub(), 'profile', file, '--owner-type', 'user');
    expect(changed).toMatchObject({ code: 0, err: `Saved ${file}\n` });
    expect(await readFile(file, 'utf8')).toBe('owner_type: user\nrepository: { has_wiki: false }\n');

    await cli(new FakeGitHub(), 'profile', file, '--owner-type', 'any');
    expect(await readFile(file, 'utf8')).toBe('repository: { has_wiki: false }\n');
  });

  test('refuses a misspelled key in every command that reads the file, before it reads or deletes anything', async () => {
    const file = path.join(directory, 'misspelled.yaml');
    const text = 'rulset: [{ name: Main }]\nrepository: { has_wiki: false }\n';
    await writeFile(file, text);
    const github = new FakeGitHub({ rulesets: [liveRuleset(1, 'Main')] });
    const staged = path.join(directory, 'misspelled-apply.yaml');

    for (const args of [
      ['plan', 'lunch/app', '--profile', file, '--authoritative', 'rulesets'],
      ['profile', file],
      ['profile', file, '--set', 'repository.has_wiki=true'],
      ['profile', file, '--set', 'repository.has_wiki=true', '--preview'],
      ['stage', staged, '--new', 'lunch/app', '--profile', file],
      ['stage', path.join(directory, 'misspelled-batch'), '--batch', '--new', 'lunch/app', '--profile', file],
    ]) {
      const result = await cli(github, ...args, '--json');
      expect(result.code, args.join(' ')).toBe(1);
      expect(JSON.stringify(document(result)), args.join(' ')).toContain(
        JSON.stringify(
          `${file} is not a valid profile:\n✖ Unrecognized key: "rulset". Did you mean "rulesets"?\n  → at rulset`,
        ),
      );
    }
    expect(github.calls).toEqual([]);
    expect(await readFile(file, 'utf8')).toBe(text);
    await expect(stat(staged)).rejects.toThrow('ENOENT');
  });

  test('plan refuses a profile for the other kind of owner', async () => {
    const file = path.join(directory, 'for-orgs.yaml');
    await writeFile(file, 'owner_type: organization\nrepository: { has_wiki: false }\n');

    const result = await cli(new FakeGitHub({ ownerType: 'User' }), 'plan', 'lunch/app', '--profile', file, '--json');

    expect(result.code).toBe(1);
    expect(document(result)).toMatchObject({ error: { kind: 'owner_mismatch' } });
  });

  test('profiles lists a folder as JSON', async () => {
    const result = await cli(new FakeGitHub(), 'profiles', examples, '--json');

    expect(result).toMatchObject({ code: 0, err: '' });
    expect(document(result)).toEqual({
      profiles: [
        {
          name: 'base',
          folder: '',
          file: path.join(examples, 'base.yaml'),
          problem: null,
          owner_type: null,
        },
        {
          name: 'repotted',
          folder: '',
          file: path.join(examples, 'repotted.yaml'),
          problem: null,
          owner_type: null,
        },
      ],
    });
  });

  test('profiles names subfolder profiles by their subfolder', async () => {
    const root = await mkdtemp(path.join(directory, 'profiles-'));
    await mkdir(path.join(root, 'team', 'apps'), { recursive: true });
    await writeFile(path.join(root, 'base.yaml'), 'repository: { has_issues: true }\n');
    await writeFile(path.join(root, 'team', 'oss.yaml'), 'owner_type: user\n');
    await writeFile(path.join(root, 'team', 'apps', 'web.yaml'), 'repository: { has_wiki: false }\n');

    const result = await cli(new FakeGitHub(), 'profiles', root);

    expect(result).toMatchObject({ code: 0, err: '' });
    expect(result.out).toBe('base\nteam/oss (for personal accounts)\nteam/apps/web\n');
  });
});

describe('schema', () => {
  test('prints a JSON Schema that accepts the profiles Repotted reads and refuses others', async () => {
    const schema = profileFileJsonSchema();
    const result = await cli(new FakeGitHub(), 'schema', '--json');
    expect(result).toMatchObject({ code: 0, err: '' });
    expect(document(result)).toEqual(schema);
    expect(JSON.parse((await cli(new FakeGitHub(), 'schema')).out)).toEqual(schema);

    const validator = new AjvJsonSchemaValidator();
    expect(validator.getValidator({ $ref: 'http://json-schema.org/draft-07/schema#' })(schema).valid).toBe(true);
    const accepts = (profile: unknown): boolean => validator.getValidator(schema)(profile).valid;
    for (const name of ['base.yaml', 'repotted.yaml']) {
      expect(accepts(parse(await readFile(path.join(examples, name), 'utf8'))), name).toBe(true);
    }
    // Each entry branch leaves out the marking key of the others.
    expect(
      accepts({
        pages: { absent: true },
        rulesets: [
          { name: 'Old', absent: true },
          { name: 'Later', draft: true, enforcement: 'maybe' },
          { name: 'Main' },
        ],
      }),
    ).toBe(true);
    expect(accepts({ rulesets: [{ name: 'Old', absent: true, enforcement: 'active' }] })).toBe(true);
    expect(accepts({ pages: { absent: true, cname: 'docs.example.com' } })).toBe(true);
    expect(accepts({ rulset: [{ name: 'Main' }] })).toBe(false);
    expect(accepts({ repository: { has_wikii: true } })).toBe(false);
    expect(accepts({ rulesets: [{ name: 'Main', enforcment: 'active' }] })).toBe(false);
    expect(accepts({ rulesets: [{ name: 'Old', absent: true, enforcment: 'active' }] })).toBe(false);
    expect(accepts({ environments: [{ name: 'npm', draft: false }] })).toBe(false);
    expect(accepts({ secrets: [{ name: 'NPM_TOKEN' }, { name: 'LATER', draft: true }] })).toBe(true);
    expect(accepts({ secrets: [{ name: 'NPM_TOKEN', value: 'x' }] })).toBe(false);
    expect(accepts({ secrets: [{ name: 'NPM_TOKEN', absent: true }] })).toBe(false);
    expect(accepts({ repository: { has_wiki: 'yes' } })).toBe(false);
    expect(accepts({ security: { code_quality_setup: { runner_type: 'large' } } })).toBe(false);
    expect(accepts({ autolinks: [{ key_prefix: 'JIRA-', url_template: 'https://jira.example.com/' }] })).toBe(false);
  });
});

describe('sync', () => {
  test('prints the sync as JSON and exits 1 while a file is in conflict', async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': '# base\n' });
    const folder = await mkdtemp(path.join(directory, 'sync-'));
    await writeFile(path.join(folder, 'base.yaml'), '# mine\n');

    const conflicted = await cli(github, 'sync', folder, '--repository', 'lunch/config', '--json');
    const settled = await cli(github, 'sync', folder, '--prefer', 'local', '--only', 'base.yaml', '--json');

    expect(conflicted).toMatchObject({ code: 1, err: '' });
    expect(settled.code).toBe(0);
    await fixture('sync-conflict', conflicted);
    await fixture('sync', settled);
    expect(github.files()).toEqual({ 'base.yaml': '# mine\n' });
  });

  test("names a file whose secrets aren't only names, which stays here, and exits 1", async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': '# base\n' });
    const folder = await mkdtemp(path.join(directory, 'sync-'));
    await writeFile(path.join(folder, 'app.yaml'), 'secrets: [{ name: KEY, value: made-up-value-0123 }]\n');

    const result = await cli(github, 'sync', folder, '--repository', 'lunch/config');
    const asJson = await cli(github, 'sync', folder, '--json');

    expect(result.code).toBe(1);
    expect(result.err).toBe(
      "app.yaml wasn't sent to GitHub because of its secrets: A profile holds a secret's name, never its value, so name is all an entry can have.\n",
    );
    expect(asJson.code).toBe(1);
    expect(document(asJson)).toMatchObject({ pushed: [], refused: [{ file: 'app.yaml' }] });
    expect(github.files()).toEqual({ 'base.yaml': '# base\n' });
  });

  test("links GitHub's docs after a sync GitHub refused", async () => {
    const github = new FakeGitRepository();
    github.write({ 'base.yaml': '# base\n' });
    const folder = await mkdtemp(path.join(directory, 'sync-'));
    await cli(github, 'sync', folder, '--repository', 'lunch/config', '--json');
    await writeFile(path.join(folder, 'base.yaml'), '# mine\n');
    github.refuseWrites = responseError(403, {
      message: 'Resource not accessible by integration',
      documentation_url: 'https://docs.github.com/rest/git/refs',
    });

    const result = await cli(github, 'sync', folder);

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^repotted: Repotted cannot reach the profiles in lunch\/config: .*\n/u);
    expect(result.err).toMatch(/\nSee https:\/\/docs\.github\.com\/rest\/git\/refs\n$/u);
  });

  test('refuses a side other than local or remote, as misuse', async () => {
    const result = await cli(new FakeGitRepository(), 'sync', directory, '--prefer', 'mine', '--json');

    expect(result.code).toBe(2);
    expect(document(result)).toMatchObject({ error: { kind: 'usage' } });
    const alone = await cli(new FakeGitRepository(), 'sync', directory, '--only', 'a.yaml', '--json');
    expect(alone.code).toBe(2);
  });
});

describe('stage', () => {
  test('starts a staged apply, edits and exclusions over its profile, and applies the reviewed plan', async () => {
    const profile = path.join(directory, 'staged-base.yaml');
    await writeFile(profile, 'repository: { has_wiki: false, has_issues: false }\n');
    const file = path.join(directory, 'staged.yaml');
    const github = new FakeGitHub();

    const started = await cli(github, 'stage', file, '--new', 'lunch/app', '--profile', profile, '--json');
    expect(started).toMatchObject({ code: 0, err: '' });
    await fixture('stage', started);

    const edited = await cli(
      github,
      'stage',
      file,
      '--set',
      'repository.has_projects=false',
      '--exclude',
      'repository.has_issues',
      '--json',
    );
    expect(document(edited)).toMatchObject({
      profile: { repository: { has_wiki: false, has_projects: false } },
      exclude: ['repository.has_issues'],
    });

    const planFile = path.join(directory, 'staged-plan.json');
    const planned = await cli(github, 'plan', 'lunch/app', '--staged', file, '--out', planFile, '--json');
    expect(planned.code).toBe(0);
    // The document says what the plan applies and what leaves each change out; the plan file is the plan alone.
    expect(await readFile(planFile, 'utf8')).not.toContain('exclusions');
    await fixture('staged-plan', planned);
    const applied = await cli(github, 'apply', planFile, '--yes', '--json');
    expect(applied.code).toBe(0);
    expect(github.writes).toEqual([
      { method: 'PATCH', path: '/repos/lunch/app', body: { has_wiki: false, has_projects: false } },
    ]);
    expect(await readFile(profile, 'utf8')).toBe('repository: { has_wiki: false, has_issues: false }\n');

    const discarded = await cli(github, 'stage', file, '--discard', '--json');
    expect(discarded.code).toBe(0);
    expect(await readFile(file, 'utf8').catch(() => 'gone')).toBe('gone');
  });

  test('refuses a plan for another repository than the staged apply names', async () => {
    const file = path.join(directory, 'staged-other.yaml');
    await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app', '--set', 'repository.has_wiki=false');

    const github = new FakeGitHub();
    const result = await cli(github, 'plan', 'lunch/other', '--staged', file);
    expect(result.code).toBe(2);
    expect(result.err).toContain('applies to lunch/app');
    expect(github.calls).toEqual([]);
  });

  test('plans a staged apply for its repository named in any case', async () => {
    const file = path.join(directory, 'staged-case.yaml');
    await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app');

    const result = await cli(new FakeGitHub(), 'plan', 'Lunch/App', '--staged', file, '--json');
    expect(result.code).toBe(0);
    expect(document(result)).toMatchObject({ repository: 'lunch/app' });
  });

  test('leaves no file behind when the edits of a start fail, so it can start again', async () => {
    const file = path.join(directory, 'staged-failed-start.yaml');

    const failed = await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app', '--set', 'repository.no_such=1');
    expect(failed.code).not.toBe(0);
    await expect(stat(file)).rejects.toHaveProperty('code', 'ENOENT');
    const started = await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app');
    expect(started.code).toBe(0);
  });

  test('names the drafts of its profile, which its plan leaves out', async () => {
    const profile = path.join(directory, 'staged-drafts-base.yaml');
    await writeFile(profile, 'repository: { has_wiki: false }\ndrafts:\n  repository: { has_projects: false }\n');
    const file = path.join(directory, 'staged-drafts.yaml');

    const started = await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app', '--profile', profile);
    expect(started.err).toContain('Drafts of its profile, left out: repository.has_projects');
    const planned = await cli(new FakeGitHub(), 'plan', '--staged', file, '--json');
    expect(JSON.parse(planned.out)).toMatchObject({ skipped: [{ section: 'repository', target: 'has_projects' }] });
  });

  test('starts from several profiles, given in the order they apply', async () => {
    const node = path.join(directory, 'staged-layer-node.yaml');
    const docs = path.join(directory, 'staged-layer-docs.yaml');
    await writeFile(node, 'repository: { has_wiki: false, has_issues: false }\n');
    await writeFile(docs, 'repository: { has_wiki: true }\n');
    const file = path.join(directory, 'staged-layers.yaml');

    const started = await cli(new FakeGitHub(), 'stage', file, '--new', 'lunch/app', '--profile', node, '-p', docs);

    expect(started.code).toBe(0);
    expect(started.err).toContain(`from ${node}, then ${docs}`);
    expect(started.out).toBe('repository:\n  has_issues: false\n  has_wiki: true\n');
  });
});

describe('secret names', () => {
  const updated_at = '2026-11-02T08:30:00Z';

  test('a plan says which are missing and how to set them, and is saved and read as JSON with every one', async () => {
    const github = new FakeGitHub({ secrets: [{ name: 'DEPLOY_KEY', updated_at }] });
    const file = path.join(directory, 'secrets.yaml');
    const out = path.join(directory, 'secrets-plan.json');
    await writeFile(
      file,
      'secrets: [{ name: DEPLOY_KEY }, { name: NPM_TOKEN }]\nenvironments: [{ name: app store, secrets: [{ name: SIGNING_KEY }] }]\n',
    );
    const missing = [
      '  ? missing secrets, which Repotted leaves for you to set:',
      '      gh secret set NPM_TOKEN --repo lunch/app',
      '      SIGNING_KEY in the environment "app store"',
    ].join('\n');

    const planned = await cli(github, 'plan', 'lunch/app', '--profile', file, '--out', out);
    const asJson = await cli(github, 'plan', 'lunch/app', '--profile', file, '--json');
    const applied = await cli(github, 'apply', out, '--yes');

    expect(planned.out).toContain(missing);
    await fixture('plan-secrets', asJson);
    expect(applied.code).toBe(0);
    expect(applied.out).toContain(missing);
    expect(github.writes.map((call) => call.path)).toEqual(['/repos/lunch/app/environments/app%20store']);
  });

  test('that are missing leave a batch in line, with each repository naming its own', async () => {
    const root = await mkdtemp(path.join(directory, 'secrets-batch-'));
    const profile = path.join(root, 'profile.yaml');
    const batch = path.join(root, 'batch');
    await writeFile(profile, 'secrets: [{ name: NPM_TOKEN }]\n');
    const fleet = new FakeFleet([
      new FakeGitHub({}, 'lunch/app'),
      new FakeGitHub({ secrets: [{ name: 'NPM_TOKEN', updated_at }] }, 'lunch/site'),
    ]);
    const members = ['--new', 'lunch/app', '--new', 'lunch/site'];
    await cli(fleet, 'stage', batch, '--batch', ...members, '--profile', profile);
    const out = path.join(root, 'plan.json');

    const planned = await cli(fleet, 'plan', '--staged', batch, '--out', out);
    const applied = await cli(fleet, 'apply', out, '--yes', '--json');

    expect(planned.out).toContain('gh secret set NPM_TOKEN --repo lunch/app');
    expect(planned.out).not.toContain('--repo lunch/site');
    expect(applied.code).toBe(0);
    expect(document(applied)).toMatchObject({ results: [{ status: 'in_line' }, { status: 'in_line' }] });
  });

  test('take no value, and an option that gives one does not repeat it', async () => {
    const pasted = 'made-up-value-0123';
    const file = path.join(directory, 'secret-value.yaml');
    await writeFile(file, '{}\n');
    const secrets = `"secrets":[{"name":"KEY","value":"${pasted}"}]`;

    for (const environment of [`{"name":"production",${secrets}}`, `{${secrets}}`]) {
      const result = await cli(new FakeGitHub(), 'profile', file, '--environment', environment);

      expect(result.code).not.toBe(0);
      expect(`${result.out}${result.err}`).not.toContain(pasted);
    }
    expect(await readFile(file, 'utf8')).toBe('{}\n');
  });
});

test('CLI ownership remains one-time and is saved with the reviewed plan', async () => {
  const file = path.join(directory, 'ownership.yaml');
  await writeFile(file, '{}\n');
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
  });
  const result = await cli(github, 'plan', 'lunch/app', '--profile', file, '--authoritative', 'labels', '--json');
  expect(result.code).toBe(0);
  expect(document(result)).toMatchObject({
    authoritative: ['labels'],
    changes: [{ action: 'delete', target: 'legacy' }],
  });
  expect(await readFile(file, 'utf8')).toBe('{}\n');
  expect(github.writes).toEqual([]);
});

describe('text a terminal would not show', () => {
  const hiddenName = 'a\nb\u001B\u009B';

  test('capture prints YAML with escapes that loads, and each warning on its line', async () => {
    const github = new FakeGitHub({
      environments: [liveEnvironment(hiddenName)],
      labels: [{ id: 1, name: 'ok', color: 'ededed', description: 'x\u202Ey 👩‍💻', default: false }],
    });
    const result = await cli(github, 'capture', 'lunch/app');

    expect(result.out).toContain(String.raw`description: "x\u202ey 👩‍💻"`);
    expect(parse(result.out)).toMatchObject({ labels: [{ name: 'ok', description: 'x\u202Ey 👩‍💻' }] });
    expect(result.err).toContain(String.raw`warning: Skipped environment "a\nb\u001b\u009b"`);
  });

  test('a plan, a list of profiles, a sync and a failure each keep to their lines', async () => {
    const { directory: folder, write } = await temporaryFolder();
    const odd = await write('odd\nname.yaml', 'labels: [{ name: ok }, { name: ok }]\n');
    const fine = await write('fine.yaml', 'labels: [{ name: ok, description: "x\\e\\u202Ey" }]\n');

    const planned = await cli(new FakeGitHub(), 'plan', 'lunch/app', '--profile', fine);
    expect(planned.out).toContain(String.raw`description: unset -> "x\u001b\u202ey"`);

    const listed = await cli(new FakeGitHub(), 'profiles', folder);
    expect(listed.out.split('\n')).toContain(String.raw`odd\nname (invalid)`);
    expect(listed.err).toContain(String.raw`odd\nname.yaml is not a valid profile`);

    const failed = await cli(new FakeGitHub(), 'plan', 'lunch/app', '--profile', odd);
    expect(failed.err).toContain(String.raw`odd\nname.yaml is not a valid profile`);

    const synced = new FakeGitRepository();
    synced.write({ 'fine.yaml': 'labels: [{ name: other }]\n' });
    const conflict = await cli(synced, 'sync', folder, '--repository', 'lunch/config');
    expect(conflict.err).toContain('fine.yaml changed here and on GitHub.');
  });

  test('--json stays JSON with the same values', async () => {
    const github = new FakeGitHub({
      labels: [{ id: 1, name: 'ok', color: 'ededed', description: 'x\u009By\u{E0041}', default: false }],
    });
    const result = await cli(github, 'capture', 'lunch/app', '--json');

    expect(result.out).toContain(String.raw`x\u009by\udb40\udc41`);
    expect(document(result)).toMatchObject({ profile: { labels: [{ description: 'x\u009By\u{E0041}' }] } });
  });

  test("GitHub's own words come through on their lines", async () => {
    const github = { request: () => Promise.reject(answered(500, 'first\nsecond\u001B[1m')) };
    expect((await cli(github, 'repos')).err).toContain('repotted: first\nsecond\\u001b[1m\n');
  });
});
