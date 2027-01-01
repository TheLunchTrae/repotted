import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parse } from 'yaml';

import { type GitHub, GitHubError } from '../../../core/src/github/client.js';
import { FakeGitHub, installedAccount, liveEnvironment, liveRuleset } from '../../../core/tests/support/fake-github.js';
import { temporaryFolder } from '../../../core/tests/support/temporary-folder.js';
import { createServer } from '../../src/mcp/server.js';

const examples = path.join(import.meta.dirname, '../../../../examples');

async function connect(github: GitHub, readOnly = false, onClient: () => void = () => undefined): Promise<Client> {
  const server = await createServer({
    version: '0.0.0',
    github: () => {
      onClient();
      return Promise.resolve(github);
    },
    profileBaseDirectory: examples,
    readOnly,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content.map((item: unknown) =>
    typeof item === 'object' && item !== null && 'text' in item ? String(item.text) : '',
  );
  return { text: text.join('\n'), isError: result.isError === true };
}

describe('MCP server', () => {
  test('captures one named reusable ruleset and plans its direct application without unrelated sections', async () => {
    const github = new FakeGitHub({
      rulesets: [
        liveRuleset(1, 'Main'),
        { id: 2, name: 'Release', target: 'tag', enforcement: 'evaluate', bypass_actors: [], rules: [] },
      ],
    });
    const client = await connect(github);
    const captured = await call(client, 'capture', { repository: 'lunch/app', kind: 'ruleset', name: 'Release' });
    expect(captured.isError).toBe(false);
    expect(captured.text).toContain('kind: ruleset');
    expect(captured.text).toContain('name: Release');
    expect(captured.text).not.toContain('name: Main');
    const planned = await call(client, 'plan', {
      repository: 'lunch/app',
      profile: captured.text.replace('enforcement: evaluate', 'enforcement: active'),
    });
    expect(planned.isError).toBe(false);
    const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];
    expect((await call(client, 'apply', { plan_id: id })).isError).toBe(false);
    expect(github.writes.map((write) => write.path)).toEqual(['/repos/lunch/app/rulesets/2']);
    expect((await call(client, 'capture', { repository: 'lunch/app', kind: 'ruleset', name: 'Missing' })).isError).toBe(
      true,
    );
  });

  test('shows control and invisible characters as escapes, and keeps a warning a comment of the YAML', async () => {
    const github = new FakeGitHub({
      environments: [liveEnvironment('a\nb')],
      labels: [{ id: 1, name: 'ok', color: 'ededed', description: 'x\u009By', default: false }],
    });
    const client = await connect(github);
    const captured = await call(client, 'capture', { repository: 'lunch/app' });
    expect(captured.text).toContain(String.raw`# Skipped environment "a\nb"`);
    expect(parse(captured.text)).toMatchObject({ labels: [{ name: 'ok', description: 'x\u009By' }] });
    expect(captured.text).not.toContain('\u009B');

    const planned = await call(client, 'plan', {
      repository: 'lunch/app',
      profile: 'labels: [{ name: new, description: "x\\u202Ey" }]',
    });
    expect(planned.text).toContain(String.raw`description: unset -> "x\u202ey"`);
  });

  test('plans without writing, then applies that plan by its id', async () => {
    const github = new FakeGitHub();
    const client = await connect(github);

    const planned = await call(client, 'plan', { repository: 'lunch/app', profile_path: 'base.yaml' });
    expect(planned.isError).toBe(false);
    expect(github.writes).toEqual([]);
    const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];
    expect(id).toBeDefined();

    const applied = await call(client, 'apply', { plan_id: id });
    expect(applied).toEqual({ text: 'Applied 8 changes to lunch/app.', isError: false });

    const again = await call(client, 'plan', { repository: 'lunch/app', profile_path: 'base.yaml' });
    expect(again.text).toBe('lunch/app matches the profile.');
  });

  test('asks for a client on every call, so a refreshed token takes over', async () => {
    let clients = 0;
    const client = await connect(new FakeGitHub(), false, () => {
      clients += 1;
    });

    await call(client, 'capture', { repository: 'lunch/app' });
    await call(client, 'capture', { repository: 'lunch/app' });
    expect(clients).toBe(2);
  });

  test('marks the changes the App may not make', async () => {
    const github = new FakeGitHub({
      account: installedAccount({ administration: 'read' }),
    });
    const client = await connect(github);
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile: 'repository: { has_wiki: false }' });

    expect(planned.text).toContain('has_wiki: true -> false');
    expect(planned.text).toContain('(locked: Needs Administration write)');
  });

  test('lists the drafts a plan leaves out', async () => {
    const client = await connect(new FakeGitHub());
    const planned = await call(client, 'plan', {
      repository: 'lunch/app',
      profile: 'repository: { has_wiki: false }\nrulesets: [{ name: Later, draft: true }]',
    });

    expect(planned.text).toContain('· skip draft ruleset "Later"');
  });

  test('says which secrets a profile names are set or missing, and refuses a value without repeating it', async () => {
    const updated_at = '2026-11-02T08:30:00Z';
    const client = await connect(new FakeGitHub({ secrets: [{ name: 'DEPLOY_KEY', updated_at }] }));

    const planned = await call(client, 'plan', {
      repository: 'lunch/app',
      profile: 'secrets: [{ name: DEPLOY_KEY }, { name: NPM_TOKEN }]',
    });
    const withValue = await call(client, 'plan', {
      repository: 'lunch/app',
      profile: 'secrets: [{ name: NPM_TOKEN, value: made-up-value-0123 }]',
    });

    expect(planned.text).toContain('lunch/app matches the profile.');
    expect(planned.text).toContain('gh secret set NPM_TOKEN --repo lunch/app');
    expect(planned.text).toContain(
      `secrets: [{"name":"DEPLOY_KEY","state":"set","updated_at":"${updated_at}"},{"name":"NPM_TOKEN","state":"missing"}]`,
    );
    expect(planned.text).not.toContain('plan_id');
    expect(withValue.isError).toBe(true);
    expect(withValue.text).toContain('never its value');
    expect(withValue.text).not.toContain('made-up-value');
  });

  test('refuses a plan_id it did not hand out', async () => {
    const github = new FakeGitHub();
    const client = await connect(github);

    expect(await call(client, 'apply', { plan_id: 'made-up' })).toEqual({
      text: 'No plan has that plan_id. Call plan first.',
      isError: true,
    });
    expect(github.writes).toEqual([]);
  });

  test('keeps the plan when the sign-in fails at apply', async () => {
    let calls = 0;
    const client = await connect(new FakeGitHub(), false, () => {
      calls += 1;
      if (calls === 2) {
        throw new Error('The Repotted sign-in expired.');
      }
    });
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile: 'repository: { has_wiki: false }' });
    const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];

    expect(await call(client, 'apply', { plan_id: id })).toEqual({
      text: 'The Repotted sign-in expired.',
      isError: true,
    });
    expect((await call(client, 'apply', { plan_id: id })).isError).toBe(false);
  });

  test('applies a plan only once', async () => {
    const client = await connect(new FakeGitHub());
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile: 'repository: { has_wiki: false }' });
    const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];

    expect((await call(client, 'apply', { plan_id: id })).isError).toBe(false);
    expect((await call(client, 'apply', { plan_id: id })).isError).toBe(true);
  });

  test('applies a plan once even when two calls race', async () => {
    const github = new FakeGitHub();
    const client = await connect(github);
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile: 'rulesets: [{ name: Main }]' });
    const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];

    const results = await Promise.all([call(client, 'apply', { plan_id: id }), call(client, 'apply', { plan_id: id })]);
    expect(results.map((result) => result.isError).toSorted()).toEqual([false, true]);
    expect(github.state.rulesets).toHaveLength(1);
  });

  test('reads one at a time for each of several applies sent together', async () => {
    const fake = new FakeGitHub();
    const open = { now: 0, most: 0 };
    const github: GitHub = {
      async request(method, requestPath, body) {
        open.now += 1;
        open.most = Math.max(open.most, open.now);
        await new Promise(setImmediate);
        open.now -= 1;
        return fake.request(method, requestPath, body);
      },
    };
    const client = await connect(github);
    const profile = 'repository: { has_wiki: false }\nrulesets: [{ name: Old, absent: true }]\nlabels: []\n';
    const planned = await Promise.all([1, 2, 3].map(() => call(client, 'plan', { repository: 'lunch/app', profile })));
    open.most = 0;
    await Promise.all(planned.map(({ text }) => call(client, 'apply', { plan_id: /plan_id: (\S+)/u.exec(text)?.[1] })));
    expect(open.most).toBe(3);
  });

  test('refuses a plan the repository has drifted from', async () => {
    const github = new FakeGitHub();
    const client = await connect(github);
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile: 'repository: { has_wiki: false }' });
    github.state.repository['has_wiki'] = false;

    const applied = await call(client, 'apply', { plan_id: /plan_id: (\S+)/u.exec(planned.text)?.[1] });
    expect(applied.isError).toBe(true);
    expect(applied.text).toContain('changed since this plan was made');
    expect(github.writes).toEqual([]);
  });

  test('leaves out apply when read-only', async () => {
    const client = await connect(new FakeGitHub(), true);
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).toSorted()).toEqual(['capture', 'check_actions', 'find_actions', 'plan']);
  });

  test('returns a captured profile as YAML', async () => {
    const client = await connect(new FakeGitHub());
    const captured = await call(client, 'capture', { repository: 'lunch/app' });

    expect(captured.isError).toBe(false);
    expect(captured.text).toContain('delete_branch_on_merge: false');
  });

  test('checks action patterns and finds actions, in lines', async () => {
    const answers: Readonly<Record<string, unknown>> = {
      '/users/actions': { login: 'actions', type: 'Organization' },
      '/search/repositories?q=setup%20node%20archived%3Afalse&sort=stars&order=desc&per_page=10': {
        items: [{ full_name: 'actions/setup-node', description: 'Set up Node.js', stargazers_count: 4600 }],
      },
      '/repos/actions/setup-node/contents/': [{ name: 'action.yml', type: 'file' }],
    };
    const client = await connect({
      request: (_method, requested) =>
        requested in answers ? Promise.resolve(answers[requested]) : Promise.reject(new GitHubError(404, 'Not Found')),
    });

    expect(await call(client, 'check_actions', { patterns: ['actions/*', 'octo-org/deplyo@v1'] })).toEqual({
      text: 'actions/*: any repository from actions, an organization\nocto-org/deplyo@v1: no repository octo-org/deplyo you can see',
      isError: false,
    });
    expect(await call(client, 'find_actions', { query: 'setup node' })).toEqual({
      text: 'actions/setup-node (4.6k stars, action.yml): Set up Node.js',
      isError: false,
    });
    expect(await call(client, 'find_actions', { query: 'nothing' })).toMatchObject({ isError: true });
  });
});

test('MCP plans no profile on a network share', async () => {
  const github = new FakeGitHub();
  const client = await connect(github);

  for (const file of ['//files/team/base.yaml', String.raw`\\files\team\base.yaml`]) {
    const planned = await call(client, 'plan', { repository: 'lunch/app', profile_path: file });
    expect(planned).toMatchObject({ isError: true, text: expect.stringContaining('network share') as unknown });
  }
  expect(
    await call(client, 'plan', { repository: 'lunch/app', profile_path: path.join(examples, 'base.yaml') }),
  ).toMatchObject({ isError: false });
});

test('MCP re-resolves a shared policy supplied through inline YAML before applying', async () => {
  const { write } = await temporaryFolder(onTestFinished);
  const policy = await write(
    'trusted.yaml',
    'kind: actions-policy\nactions_policies: [{ name: Release, enforcement: active }]',
  );
  const github = new FakeGitHub();
  const client = await connect(github);
  const planned = await call(client, 'plan', {
    repository: 'lunch/app',
    profile: `references:\n  actions_policies: [${path.relative(examples, policy)}]\n`,
  });
  expect(planned.isError).toBe(false);
  const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];
  expect(id).toBeDefined();
  await writeFile(policy, 'kind: actions-policy\nactions_policies: [{ name: Release, enforcement: disabled }]');
  const result = await call(client, 'apply', { plan_id: id });
  expect(result.isError).toBe(true);
  expect(result.text).toContain('changed since this plan');
  expect(github.writes).toEqual([]);
  expect((await call(client, 'apply', { plan_id: id })).text).toContain('No plan has that plan_id');
  await client.close();
});

test('a plan refuses a misspelled key in profile text or a file, rather than deleting what it lists', async () => {
  const github = new FakeGitHub();
  const client = await connect(github);
  const profile = 'lables: [{ name: legacy }]\n';
  const { write } = await temporaryFolder(onTestFinished);
  const file = await write('misspelled.yaml', profile);

  for (const source of [{ profile }, { profile_path: path.relative(examples, file) }]) {
    const planned = await call(client, 'plan', { repository: 'lunch/app', authoritative: ['labels'], ...source });
    expect(planned.isError).toBe(true);
    expect(planned.text).toContain('Unrecognized key: "lables". Did you mean "labels"?');
  }
  expect(github.calls).toEqual([]);
  await client.close();
});

test('MCP ownership explicitly reviews pruning and refuses new live drift', async () => {
  const github = new FakeGitHub({
    labels: [{ id: 1, name: 'legacy', color: 'ffffff', description: null, default: false }],
  });
  const client = await connect(github);
  const planned = await call(client, 'plan', { repository: 'lunch/app', profile: '{}', authoritative: ['labels'] });
  expect(planned.isError).toBe(false);
  expect(planned.text).toContain('Full ownership: labels');
  const id = /plan_id: (\S+)/u.exec(planned.text)?.[1];
  github.state.labels.push({ id: 2, name: 'new', color: 'ffffff', description: null, default: false });
  const applied = await call(client, 'apply', { plan_id: id });
  expect(applied.isError).toBe(true);
  expect(applied.text).toContain('changed since');
  expect(github.writes).toEqual([]);
  await client.close();
});
