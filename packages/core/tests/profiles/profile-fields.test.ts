import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { documentText, tidiedProfileText } from '../../src/profiles/profile-fields.js';
import { yamlDocument } from '../../src/profiles/yaml-text.js';

test('cleanup removes unknown fields while retaining invalid known values, drafts, and open records', () => {
  const cleaned = tidiedProfileText(
    `# Keep the header.
unknown: ignored
repository:
  has_wiki: broken # Keep the invalid known value.
  has_wikki: true
actions:
  selected_actions: { verified_allowed: wrong, extra: false }
drafts:
  repository: { has_issues: later, made_up: true }
labels:
  - { name: unfinished, draft: true, color: invalid, extra: true }
rulesets:
  - name: Main
    rules: [{ type: future_rule, parameters: { future_parameter: true }, extra: true }]
    conditions: { future_condition: { extra: true } }
custom_properties: { arbitrary_name: [one, two] }
`.replaceAll('\n', '\r\n'),
  );
  expect(parse(cleaned)).toEqual({
    repository: { has_wiki: 'broken' },
    actions: { selected_actions: { verified_allowed: 'wrong' } },
    drafts: { repository: { has_issues: 'later' } },
    labels: [{ name: 'unfinished', draft: true, color: 'invalid' }],
    rulesets: [
      {
        name: 'Main',
        rules: [{ type: 'future_rule', parameters: { future_parameter: true } }],
        conditions: { future_condition: { extra: true } },
      },
    ],
    custom_properties: { arbitrary_name: ['one', 'two'] },
  });
  expect(cleaned).toContain('# Keep the header.\r\n');
  expect(cleaned).toContain('# Keep the invalid known value.\r\n');
  expect(cleaned.replaceAll('\r\n', '')).not.toContain('\n');
});

test('cleanup retains each use of shared YAML values even when its anchor is removed or pruned', () => {
  const cleaned = tidiedProfileText(`repository: &shared
  has_wiki: true
  allow_merge_commit: false
merge: *shared
unknown: &settings { has_issues: false }
drafts: { repository: *settings }
`);
  expect(parse(cleaned)).toEqual({
    repository: { has_wiki: true },
    merge: { allow_merge_commit: false },
    drafts: { repository: { has_issues: false } },
  });
});

test('cleanup keeps alias keys and complex or null keys in open records', () => {
  const alias = tidiedProfileText('unknown: &key has_wiki\nrepository:\n  ? *key\n  : true\n');
  expect(parse(alias)).toEqual({ repository: { has_wiki: true } });
  const text =
    'unknown: true\nhidden: &key one\ncustom_properties: { null: wrong }\nrulesets:\n  - name: Main\n    conditions:\n      ? [one, two]\n      : { future: true }\n      ? [*key, three]\n      : { future: true }\n';
  const before: unknown = parse(text);
  const after: unknown = parse(tidiedProfileText(text));
  if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) {
    throw new Error('Expected profile maps');
  }
  expect(Reflect.get(after, 'custom_properties')).toEqual(Reflect.get(before, 'custom_properties'));
  expect(Reflect.get(after, 'rulesets')).toEqual(Reflect.get(before, 'rulesets'));
});

test('tidying sets bypass actor IDs GitHub ignores even when no field is unknown', () => {
  const text =
    'rulesets:\n  - name: Main\n    bypass_actors:\n      - { actor_id: 7, actor_type: OrganizationAdmin, bypass_mode: always }\n';
  expect(tidiedProfileText(text)).toBe(text.replace('actor_id: 7', 'actor_id: 1'));
  expect(tidiedProfileText('repository: { has_wiki: true }\n')).toBe('repository: { has_wiki: true }\n');
});

test('cleanup removes references from an environment a profile deletes, which takes none', () => {
  const cleaned = tidiedProfileText(
    'environments:\n  - { name: old, absent: true, references: { rulesets: [x.yaml] } }\n',
  );
  expect(parse(cleaned)).toEqual({ environments: [{ name: 'old', absent: true }] });
});

test.each([
  ['labels:\n  # The main one\n\n  - name: bug\n', '\n  - name'],
  ['labels: # Shown first\n\n# The main one\n- name: bug\n', '\n- name'],
  ['a:\n  b:\n  - 1\nc:\n- 2\n', '\n  - 1\nc:\n- 2'],
])('lists stay indented as the first one is under its key: %j', (source, list) => {
  expect(documentText(yamlDocument(source), source)).toContain(list);
});

test('one long line does not delay writing a file', () => {
  const source = `name: "${':#'.repeat(200_000)}"\n`;
  const document = yamlDocument(source);
  const started = performance.now();
  expect(documentText(document, source)).toBe(source);
  expect(performance.now() - started).toBeLessThan(5000);
});
