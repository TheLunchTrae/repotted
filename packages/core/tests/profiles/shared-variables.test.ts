import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, onTestFinished, test } from 'vitest';
import { parse } from 'yaml';

import { readProfileForEditing } from '../../src/profiles/editing.js';
import {
  exportProfile,
  oneTimeSettings,
  readProfileImport,
  withBundledInside,
} from '../../src/profiles/profile-export.js';
import {
  declaredReferences,
  editProfile,
  environmentsAsWritten,
  listProfiles,
  parseProfile,
  resolveProfile,
  resolveProfilesTogether,
  withRewrittenReferences,
} from '../../src/profiles/profile.js';
import { isRecord } from '../../src/shared/records.js';
import { createStagedApply, editStagedApply, saveStagedEdits } from '../../src/staging/staged.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory: folder, write } = await temporaryFolder();

function variable(name: string, value: string, more = ''): string {
  return `kind: variable\n${more}variables: [{ name: ${name}, value: '${value}' }]\n`;
}

const team = await write('definitions/variable/TEAM.yaml', variable('TEAM', 'shared'));
const key = await write('definitions/variable/KEY.yaml', variable('KEY', 'key'));
const production = await write(
  'definitions/environment/production.yaml',
  [
    'kind: environment',
    'environments:',
    '  - name: production',
    '    wait_timer: 5',
    '    references: { variables: [../variable/TEAM.yaml, ../variable/KEY.yaml] }',
    '    variables:',
    "      - { name: OWN, value: 'own' } # only here",
    "      - { name: team, value: 'typed' }",
    '',
  ].join('\n'),
);
const service = await write(
  'apps/service.yaml',
  [
    'references:',
    '  environments: [../definitions/environment/production.yaml]',
    '  variables: [../definitions/variable/TEAM.yaml]',
    'environments:',
    '  - name: preview',
    '    references: { variables: [../definitions/variable/TEAM.yaml] }',
    '',
  ].join('\n'),
);
const productionVariables = [
  { name: 'team', value: 'typed' },
  { name: 'KEY', value: 'key' },
  { name: 'OWN', value: 'own' },
];
const previewVariables = [{ name: 'TEAM', value: 'shared' }];

describe('shared variables', () => {
  test('reach the repository and the environments that reference them, where a typed one wins', async () => {
    const resolved = await resolveProfile(service);

    expect(resolved.profile).toEqual({
      variables: [{ name: 'TEAM', value: 'shared' }],
      environments: [
        { name: 'production', wait_timer: 5, variables: productionVariables },
        { name: 'preview', variables: previewVariables },
      ],
    });
    expect(resolved.chain.toSorted()).toEqual([service, production, team, key].toSorted());
    expect(resolved.sources.variables).toEqual({ TEAM: team });
    expect((await resolveProfile(production)).profile.variables).toBeUndefined();
  });

  test('that change change every profile that uses them', async () => {
    const shared = await write('changing/TEAM.yaml', variable('TEAM', 'before'));
    const user = await write(
      'changing/app.yaml',
      'environments: [{ name: production, references: { variables: [./TEAM.yaml] } }]\n',
    );
    const before = await resolveProfile(user);
    expect((await resolveProfile(user)).profile).toBe(before.profile);

    await write('changing/TEAM.yaml', variable('TEAM', 'after'));

    expect((await resolveProfile(user)).profile.environments).toEqual([
      { name: 'production', variables: [{ name: 'TEAM', value: 'after' }] },
    ]);
    expect(shared).toBe(before.chain[1]);
  });

  test('of an environment go when a later profile replaces it whole', async () => {
    const later = await write(
      'later.yaml',
      "environments: [{ name: Production, variables: [{ name: A, value: '1' }] }]\n",
    );

    const together = await resolveProfilesTogether([production, later]);

    expect(together.profile.environments).toEqual([{ name: 'Production', variables: [{ name: 'A', value: '1' }] }]);
    expect(together.linked_environments).toBeUndefined();
  });

  test.each([
    ['./missing.yaml', 'Cannot read reusable definition'],
    ['./definitions/environment/production.yaml', 'is not a reusable variables definition'],
    ['./definitions/variable/TEAM.yaml, ./definitions/variable/../variable/TEAM.yaml', 'referenced more than once'],
    ['./definitions/variable/TEAM.yaml, ./team-too.yaml', 'variables target "team" is supplied by both'],
  ])('that an environment cannot take name the file and the place: %s', async (references, message) => {
    await write('team-too.yaml', variable('team', 'x'));
    const file = await write(
      'broken.yaml',
      `environments:\n  - { name: draft, draft: true }\n  - { name: qa, references: { variables: [${references}] } }\n`,
    );

    const failure: unknown = await resolveProfile(file).catch((error: unknown) => error);

    expect(String(failure)).toContain(message);
    expect(failure).toMatchObject({
      problems: [
        {
          file,
          path: ['environments', 1, 'references', 'variables', references.includes(',') ? 1 : 0],
        },
      ],
    });
    const listed = (await listProfiles(folder)).find((listing) => listing.name === 'broken');
    expect(listed?.references).toContain(path.resolve(folder, references.split(', ')[0] ?? ''));
  });

  test('named under a section that is not theirs are refused rather than dropped', async () => {
    const file = await write('misspelled.yaml', 'environments: [{ name: qa, references: { variable: [./a.yaml] } }]\n');
    await expect(resolveProfile(file)).rejects.toThrow('Unrecognized key: "variable"');
  });

  test('for another owner type than the profile are refused', async () => {
    await write('org.yaml', variable('ORG', 'x', 'owner_type: organization\n'));
    const file = await write(
      'user.yaml',
      'owner_type: user\nenvironments: [{ name: qa, references: { variables: [./org.yaml] } }]\n',
    );
    await expect(resolveProfile(file)).rejects.toThrow('which is for organizations');
  });

  test('describe one variable a file', async () => {
    const file = await write(
      'two.yaml',
      "kind: variable\nvariables: [{ name: A, value: '1' }, { name: B, value: '2' }]\n",
    );
    await expect(resolveProfile(file)).rejects.toThrow('must describe exactly one target name');
  });
});

describe('the references of environments', () => {
  test('are declared with the rest, each once, drafts included', async () => {
    expect(declaredReferences(await readFile(service, 'utf8'))).toEqual([
      '../definitions/environment/production.yaml',
      '../definitions/variable/TEAM.yaml',
    ]);
    expect(
      declaredReferences('environments: [{ name: a, draft: true, references: { variables: [./b.yaml, 3] } }]\n'),
    ).toEqual(['./b.yaml']);
  });

  test('are rewritten in place when files move', async () => {
    const text = await readFile(production, 'utf8');
    const moved = withRewrittenReferences(text, (reference) => reference.replace('../variable/', '../variable/ios/'));
    expect(moved).toContain('../variable/ios/TEAM.yaml, ../variable/ios/KEY.yaml');
    expect(moved).toContain('# only here');
    expect(withRewrittenReferences(text, (reference) => reference)).toBe(text);
  });

  test('stay with an environment written whole, and go from the profile’s folder when another file has them', async () => {
    const resolved = await resolveProfile(service);
    expect(environmentsAsWritten(resolved)).toEqual([
      {
        name: 'production',
        wait_timer: 5,
        references: { variables: ['../definitions/variable/TEAM.yaml', '../definitions/variable/KEY.yaml'] },
        variables: [
          { name: 'OWN', value: 'own' },
          { name: 'team', value: 'typed' },
        ],
      },
      { name: 'preview', references: { variables: ['../definitions/variable/TEAM.yaml'] } },
    ]);

    const copy = await write('apps/copy.yaml', await readFile(service, 'utf8'));
    const [first] = environmentsAsWritten(resolved).filter(isRecord);
    await editProfile(copy, [{ list: 'environments', name: 'production', entry: first }]);

    expect((await resolveProfile(copy)).profile.environments).toEqual(resolved.profile.environments);
    expect((await resolveProfile(copy)).sources.environments['production']).toBe(copy);
  });

  test('are kept by an edit of anything else and by the read for editing', async () => {
    const copy = await write('apps/tidied.yaml', `${await readFile(service, 'utf8')}unknown: 1\n`);
    await editProfile(copy, [{ path: ['repository', 'has_wiki'], value: false }]);
    expect(declaredReferences(await readFile(copy, 'utf8'))).toEqual(
      declaredReferences(await readFile(service, 'utf8')),
    );

    const broken = await write(
      'apps/unread.yaml',
      'references: { variables: [./none.yaml] }\nenvironments: [{ name: qa, references: { variables: [./none.yaml] } }]\n',
    );
    const editable = await readProfileForEditing(broken);
    expect(editable.references).toEqual({ variables: ['./none.yaml'] });
    expect(environmentsAsWritten(editable)).toEqual([{ name: 'qa', references: { variables: ['./none.yaml'] } }]);
  });

  test('of a one-off edit are saved to the profile from its own folder', async () => {
    const profile = await write('apps/saved-to.yaml', 'environments: [{ name: qa }]\n');
    const staged = path.join(path.dirname(await write('applies/lunch/other.txt', '')), 'app.yaml');
    await createStagedApply(staged, 'lunch/app', [profile]);
    await editStagedApply(staged, [
      {
        list: 'environments',
        name: 'qa',
        entry: { name: 'qa', references: { variables: ['../../definitions/variable/TEAM.yaml'] } },
      },
      { list: 'variables', name: 'A', entry: { name: 'A', value: '1' } },
    ]);
    await saveStagedEdits(staged);

    expect(parse(await readFile(profile, 'utf8'))).toEqual({
      environments: [{ name: 'qa', references: { variables: ['../definitions/variable/TEAM.yaml'] } }],
      variables: [{ name: 'A', value: '1' }],
    });
  });
});

describe('one-off edits of an apply that also takes shared variables', () => {
  const editsOver = async (name: string, profiles: readonly string[], edited: string): Promise<string> => {
    const staged = path.join(path.dirname(await write('applies/lunch/other.txt', '')), `${name}.yaml`);
    await createStagedApply(staged, 'lunch/app', profiles);
    await editStagedApply(staged, [{ list: 'variables', name: edited, entry: { name: edited, value: '1' } }]);
    return staged;
  };

  test('are saved to the one profile, never to a variable', async () => {
    const profile = await write('apps/beside-variables.yaml', 'repository: { has_wiki: false }\n');
    await saveStagedEdits(await editsOver('beside', [profile, team, key], 'A'));

    expect(parse(await readFile(profile, 'utf8'))).toEqual({
      repository: { has_wiki: false },
      variables: [{ name: 'A', value: '1' }],
    });
    await expect(editsOver('alone', [team], 'TEAM').then(saveStagedEdits)).rejects.toThrow(
      'starts from shared variables alone, so it has no profile to save edits to',
    );
  });

  test('are not saved to a profile that a shared variable applies after and overrides', async () => {
    const profile = await write('apps/overridden.yaml', '');

    await expect(editsOver('overridden', [profile, team], 'TEAM').then(saveStagedEdits)).rejects.toThrow(
      'applies after it, sets it too and wins',
    );
  });
});

describe('an exported file', () => {
  test('carries the variables its environments need, those of reusable environments included', async () => {
    const exported = await exportProfile(service);
    const imported = readProfileImport(exported);
    expect(imported.bundled.map((item) => [item.reference, item.kind])).toEqual([
      ['../definitions/environment/production.yaml', 'environment'],
      ['../definitions/variable/TEAM.yaml', 'variable'],
      ['../definitions/variable/KEY.yaml', 'variable'],
    ]);

    const { directory: elsewhere } = await temporaryFolder(onTestFinished);
    const inside = withBundledInside(imported);
    expect(declaredReferences(inside)).toEqual([]);
    expect(inside).toContain('# only here');
    expect((await parseProfile(inside, elsewhere)).profile).toEqual((await resolveProfile(service)).profile);
    expect(oneTimeSettings(imported).settings).toEqual((await resolveProfile(service)).profile);
  });

  test('of a reusable environment carries its variables too, and writes none of them as the repository’s', async () => {
    const imported = readProfileImport(await exportProfile(production));

    expect(imported.kind).toBe('environment');
    expect(imported.bundled.map((item) => item.name)).toEqual(['TEAM', 'KEY']);
    expect((await parseProfile(withBundledInside(imported), folder)).profile).toEqual({
      environments: [{ name: 'production', wait_timer: 5, variables: productionVariables }],
    });
  });

  test('that carries no file for an environment’s variable cannot be applied once', () => {
    expect(() =>
      oneTimeSettings(readProfileImport('environments: [{ name: qa, references: { variables: [./a.yaml] } }]\n')),
    ).toThrow('references ./a.yaml without carrying it');
  });
});

test('a resolved profile warns of variables that look like secrets, drafts included, without their values', async () => {
  const token = ['npm', 'a1'.repeat(18)].join('_');
  const file = await write(
    'secrets.yaml',
    [
      'variables:',
      `  - { name: A, value: ${token} }`,
      `  - { name: B, draft: true, value: ${token} }`,
      'environments:',
      `  - { name: qa, variables: [{ name: C, value: ${token} }] }`,
      '',
    ].join('\n'),
  );

  const { warnings } = await resolveProfile(file);

  expect(warnings.map((warning) => warning.replace(/ looks like .*$/u, ''))).toEqual([
    'Variable "C" of environment "qa"',
    'Variable "A"',
    'Draft variable "B"',
  ]);
  expect(warnings.join('\n')).not.toContain(token);
});

test('an environment named like a built-in property is written as it is', async () => {
  const file = await write(
    'apps/built-in.yaml',
    [
      'environments:',
      '  - { name: constructor, wait_timer: 5 }',
      '  - { name: linked, references: { variables: [../definitions/variable/TEAM.yaml] } }',
      '',
    ].join('\n'),
  );
  expect(environmentsAsWritten(await resolveProfile(file))).toEqual([
    { name: 'constructor', wait_timer: 5 },
    { name: 'linked', references: { variables: ['../definitions/variable/TEAM.yaml'] } },
  ]);
});

test('variables are written into environments that share their references through a YAML anchor', async () => {
  const file = await write(
    'apps/anchored.yaml',
    [
      'environments:',
      '  - { name: first, references: &shared { variables: [../definitions/variable/TEAM.yaml] } }',
      '  - { name: second, references: *shared }',
      '',
    ].join('\n'),
  );
  const inside = parse(withBundledInside(readProfileImport(await exportProfile(file)))) as unknown;
  expect(inside).toEqual({
    environments: [
      { name: 'first', variables: [{ name: 'TEAM', value: 'shared' }] },
      { name: 'second', variables: [{ name: 'TEAM', value: 'shared' }] },
    ],
  });
});
