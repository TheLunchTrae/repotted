import path from 'node:path';

import { describe, expect, onTestFinished, test } from 'vitest';

import {
  exportProfile,
  oneTimeSettings,
  readProfileImport,
  withBundledInside,
} from '../../src/profiles/profile-export.js';
import { parseProfile, resolveProfile } from '../../src/profiles/profile.js';
import { temporaryFolder } from '../support/temporary-folder.js';

const { directory: folder, write } = await temporaryFolder();

await write(
  'definitions/ruleset/main.yaml',
  'kind: ruleset\nrulesets:\n  - name: Main\n    enforcement: active\n  - name: Main\n    draft: true\n    enforcement: evaluate\n',
);
await write(
  'definitions/ruleset/tags.yaml',
  'kind: ruleset\nowner_type: organization\nrulesets: [{ name: Tags, enforcement: active, target: tag }]\n',
);
await write(
  'definitions/environment/production.yaml',
  'kind: environment\nenvironments: [{ name: production, wait_timer: 15 }]\n',
);
await write(
  'definitions/actions-policy/release.yaml',
  'kind: actions-policy\nactions_policies: [{ name: Release, enforcement: active, rules: [{ type: restrict_action_events, parameters: { allowed_events: [release] } }] }]\n',
);
const consumer = await write(
  'apps/service.yaml',
  [
    '# Service defaults',
    'references:',
    '  rulesets:',
    '    - ../definitions/ruleset/main.yaml',
    '    - ../definitions/ruleset/tags.yaml',
    '  environments:',
    '    - ../definitions/environment/production.yaml',
    '  actions_policies:',
    '    - ../definitions/actions-policy/release.yaml',
    'repository:',
    '  delete_branch_on_merge: true',
    'rulesets:',
    '  - name: Extra',
    '    enforcement: disabled',
    '  - name: Tags',
    '    enforcement: disabled',
    '  - name: Main',
    '    draft: true',
    '    enforcement: disabled',
    'environments:',
    '  - name: Staging',
    '',
  ].join('\n'),
);

describe('an exported profile', () => {
  test('imports somewhere without its definitions and resolves as it did', async () => {
    const exported = await exportProfile(consumer);
    const imported = readProfileImport(exported);
    expect(imported.bundled.map((item) => [item.name, item.kind])).toEqual([
      ['main', 'ruleset'],
      ['tags', 'ruleset'],
      ['production', 'environment'],
      ['release', 'actions-policy'],
    ]);
    const before = await resolveProfile(consumer);
    const { directory: elsewhere } = await temporaryFolder(onTestFinished);
    const after = await parseProfile(withBundledInside(imported), elsewhere);
    expect(after.profile).toEqual(before.profile);
    expect(after.drafts).toEqual(before.drafts);
    expect(after.references).toBeUndefined();
  });

  test('keeps its own text, with its references, when the definitions stay reusable', async () => {
    const imported = readProfileImport(await exportProfile(consumer));
    expect(imported.text).toContain('# Service defaults');
    const elsewhere = path.join(folder, 'apps');
    expect((await parseProfile(imported.text, elsewhere)).profile).toEqual((await resolveProfile(consumer)).profile);
  });

  test('without references is the file as saved', async () => {
    const text = '# Plain\nrepository: { has_wiki: false }\n';
    expect(await exportProfile(await write('plain.yaml', text))).toBe(text);
  });

  test('names no choice for its definitions', async () => {
    expect(readProfileImport(await exportProfile(consumer)).keepBundled).toBeUndefined();
  });

  test('refuses a reference that cannot be read', async () => {
    const broken = await write('broken.yaml', 'references: { rulesets: [./missing.yaml] }\n');
    await expect(exportProfile(broken)).rejects.toThrow('Cannot read reusable definition ./missing.yaml');
  });

  test('refuses a definition that is not valid YAML, by its reference', async () => {
    await write('not-yaml.yaml', 'kind: ruleset\nrulesets: [{ name: Main\n');
    const broken = await write('broken-definition.yaml', 'references: { rulesets: [./not-yaml.yaml] }\n');
    await expect(exportProfile(broken)).rejects.toThrow('The reusable definition ./not-yaml.yaml is not valid YAML');
  });

  test('keeps the comments of the definitions it carries, reusable or written in', async () => {
    const definition = [
      '# Shared by every app',
      '',
      '# A ruleset',
      'kind: ruleset',
      'rulesets:',
      '  # Guards main',
      '  - name: Main # the default branch',
      '    enforcement: active',
      '# Ask the platform team first',
      '',
    ].join('\n');
    await write('commented.yaml', definition);
    const file = await write('commented-profile.yaml', 'references: { rulesets: [./commented.yaml] }\n');

    const imported = readProfileImport(await exportProfile(file));

    expect(imported.bundled[0]?.text).toBe(definition);
    expect(withBundledInside(imported)).toBe(
      'rulesets:\n  # Guards main\n  - name: Main # the default branch\n    enforcement: active\n',
    );
  });

  test('carries a definition whose parts share YAML anchors', async () => {
    await write(
      'anchored.yaml',
      'kind: ruleset\nrulesets:\n  - { name: Main, rules: &rules [{ type: deletion }] }\n  - { name: Main, draft: true, rules: *rules }\n',
    );
    const file = await write(
      'anchored-profile.yaml',
      'references: { rulesets: [./anchored.yaml] }\nrepository: { has_wiki: &rules false, has_projects: *rules }\n',
    );
    const before = await resolveProfile(file);

    const after = await parseProfile(withBundledInside(readProfileImport(await exportProfile(file))), folder);

    expect(after.profile).toEqual(before.profile);
    expect(after.drafts).toEqual(before.drafts);
  });
});

test('drafts that stop managing an entry are written in once, by the name GitHub matches', async () => {
  await write(
    'definitions/environment/staging.yaml',
    'kind: environment\nenvironments: [{ name: Staging }]\ndrafts: { unset: [environments/staging] }\n',
  );
  const file = await write(
    'apps/unsets.yaml',
    'references: { environments: [../definitions/environment/staging.yaml] }\ndrafts: { unset: [environments/STAGING] }\n',
  );
  const before = await resolveProfile(file);
  const after = await parseProfile(withBundledInside(readProfileImport(await exportProfile(file))), folder);
  expect(after.drafts).toEqual(before.drafts);
  expect(after.profile).toEqual(before.profile);
});

test('drafts that stop managing an entry are written in where the profile has none', async () => {
  await write(
    'definitions/environment/production-only.yaml',
    'kind: environment\nenvironments: [{ name: production }]\ndrafts: { unset: [environments/staging] }\n',
  );
  const file = await write(
    'apps/no-drafts.yaml',
    'references: { environments: [../definitions/environment/production-only.yaml] }\n',
  );
  const before = await resolveProfile(file);
  const after = await parseProfile(withBundledInside(readProfileImport(await exportProfile(file))), folder);
  expect(before.drafts).toEqual({ unset: ['environments/staging'] });
  expect(after.drafts).toEqual(before.drafts);
});

test('a definition’s unset of a name the profile drafts inline is left out, since one file cannot hold both', async () => {
  await write(
    'definitions/environment/qa.yaml',
    'kind: environment\nenvironments: [{ name: QA }]\ndrafts: { unset: [environments/qa] }\n',
  );
  const file = await write(
    'apps/qa.yaml',
    'references: { environments: [../definitions/environment/qa.yaml] }\nenvironments: [{ name: qa, draft: true, wait_timer: 5 }]\n',
  );
  const before = await resolveProfile(file);
  const after = await parseProfile(withBundledInside(readProfileImport(await exportProfile(file))), folder);
  expect(after.drafts).toEqual({ environments: before.drafts.environments });
  expect(after.profile).toEqual(before.profile);
});

describe('an imported file', () => {
  test('refuses a carried definition the profile does not reference', () => {
    expect(() => readProfileImport('bundled:\n  ./main.yaml: { kind: ruleset, rulesets: [{ name: Main }] }\n')).toThrow(
      "which the profile doesn't reference",
    );
  });

  test('refuses a carried definition of another kind than its reference', () => {
    expect(() =>
      readProfileImport(
        'references: { rulesets: [./prod.yaml] }\nbundled:\n  ./prod.yaml: { kind: environment, environments: [{ name: prod }] }\n',
      ),
    ).toThrow('./prod.yaml is not a reusable rulesets definition');
  });

  test('refuses a definition that carries others', () => {
    expect(() => readProfileImport('kind: ruleset\nrulesets: []\nbundled: {}\n')).toThrow('cannot carry others');
  });

  const carrying =
    'references: { environments: [./prod.yaml] }\nbundled:\n  ./prod.yaml: { kind: environment, environments: [{ name: prod }] }\n';

  test.each(['reusable', 'inside'] as const)('can ask to keep its definitions %s', async (choice) => {
    const imported = readProfileImport(`keep_bundled: ${choice}\n${carrying}`);
    expect(imported.keepBundled).toBe(choice);
    expect(imported.text).toBe(readProfileImport(carrying).text);
    expect((await parseProfile(withBundledInside(imported), folder)).profile).toEqual({
      environments: [{ name: 'prod' }],
    });
  });

  test.each(['\n', '\r\n'])('keeps the comment above keep_bundled and its line endings (%j)', (lineEnd) => {
    const text = [
      '# Shared by every app',
      'keep_bundled: inside',
      '',
      'bundled:',
      '  ./prod.yaml: { kind: environment, environments: [{ name: prod }] }',
      'references:',
      '  environments:',
      '    - ./prod.yaml',
      '',
    ].join(lineEnd);
    const imported = readProfileImport(text);
    expect(withBundledInside(imported)).toMatch(/^# Shared by every app\r?\nenvironments:/u);
    expect(imported.text).toBe(
      ['# Shared by every app', 'references:', '  environments:', '    - ./prod.yaml', ''].join(lineEnd),
    );
  });

  test.each(['library', 'true', ''])('refuses a keep_bundled that is not a choice (%s)', (choice) => {
    expect(() => readProfileImport(`keep_bundled: ${choice}\n${carrying}`)).toThrow(
      "The file's keep_bundled must be one of reusable, inside",
    );
  });

  test('that carries no definitions imports without its keep_bundled', () => {
    const imported = readProfileImport('keep_bundled: reusable\nrepository: { has_wiki: false }\n');
    expect(imported.text).toBe('repository: { has_wiki: false }\n');
    expect(imported.bundled).toEqual([]);
  });

  test('refuses a definition with a keep_bundled', () => {
    expect(() => readProfileImport('kind: ruleset\nrulesets: []\nkeep_bundled: inside\n')).toThrow(
      'A reusable definition cannot set keep_bundled',
    );
  });
});

test('a ruleset GitHub exported reads as a ruleset definition without GitHub’s own fields', async () => {
  const exported = JSON.stringify({
    id: 42,
    name: 'Protect main',
    target: 'branch',
    source_type: 'Repository',
    source: 'lunch/app',
    enforcement: 'active',
    conditions: { ref_name: { exclude: [], include: ['~DEFAULT_BRANCH'] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
  });
  const imported = readProfileImport(exported);
  expect(imported.kind).toBe('ruleset');
  const resolved = await parseProfile(imported.text, folder);
  expect(resolved.profile.rulesets).toEqual([
    {
      name: 'Protect main',
      target: 'branch',
      enforcement: 'active',
      conditions: { ref_name: { exclude: [], include: ['~DEFAULT_BRANCH'] } },
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
      bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
    },
  ]);
});

describe('the settings of an import for a one-time apply', () => {
  test('write in the definitions an exported profile carries and leave its drafts out', async () => {
    const { settings, leftOutDrafts } = oneTimeSettings(readProfileImport(await exportProfile(consumer)));
    expect(leftOutDrafts).toBe(true);
    expect(settings['references']).toBeUndefined();
    expect(settings['owner_type']).toBe('organization');
    expect(settings['rulesets']).toEqual([
      { name: 'Main', enforcement: 'active' },
      { name: 'Tags', enforcement: 'disabled' },
      { name: 'Extra', enforcement: 'disabled' },
    ]);
    expect(settings['environments']).toEqual([{ name: 'production', wait_timer: 15 }, { name: 'Staging' }]);
    expect(settings['actions_policies']).toEqual([expect.objectContaining({ name: 'Release', enforcement: 'active' })]);
  });

  test('of a definition are its entries, without its kind', () => {
    expect(oneTimeSettings(readProfileImport('kind: environment\nenvironments: [{ name: prod }]\n'))).toEqual({
      settings: { environments: [{ name: 'prod' }] },
      leftOutDrafts: false,
    });
  });

  test('refuse references the file does not carry, since nothing saved can supply them', () => {
    expect(() =>
      oneTimeSettings(readProfileImport('references: { rulesets: [./main.yaml] }\nrepository: { has_wiki: false }\n')),
    ).toThrow('references ./main.yaml without carrying it');
  });

  test.each(['{ rulesets: [] }', '{}', '[]'])('take references that name nothing: %s', (references) => {
    expect(
      oneTimeSettings(readProfileImport(`references: ${references}\nrepository: { has_wiki: false }\n`)).settings,
    ).toEqual({ repository: { has_wiki: false } });
  });

  test.each(['./main.yaml', '{ rulesets: ./main.yaml }', '[./main.yaml]'])(
    'refuse references that are not lists by section: %s',
    (references) => {
      expect(() =>
        oneTimeSettings(readProfileImport(`references: ${references}\nrepository: { has_wiki: false }\n`)),
      ).toThrow('references ./main.yaml without carrying it');
    },
  );

  test('refuse a definition that sets more than its own section, as its library would', () => {
    expect(() =>
      oneTimeSettings(
        readProfileImport('kind: environment\nenvironments: [{ name: prod }]\nrepository: { has_wiki: false }\n'),
      ),
    ).toThrow('environment definitions may only set that section (environments)');
  });

  test('refuse a profile that extends another, which a one-time apply would otherwise apply too', () => {
    expect(() => oneTimeSettings(readProfileImport('extends: ./base.yaml\nrepository: { has_wiki: false }\n'))).toThrow(
      'A profile cannot extend another',
    );
  });

  test('refuse a file of drafts alone, which would apply nothing', () => {
    expect(() =>
      oneTimeSettings(
        readProfileImport('drafts: { repository: { has_wiki: false } }\nlabels: [{ name: bug, draft: true }]\n'),
      ),
    ).toThrow('only drafts');
  });
});
