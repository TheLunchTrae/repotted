import { expect, test } from 'vitest';

import { joinProfileChanges } from '../../src/profiles/join-changes.js';

const before = `# Shared by every service
owner_type: organization
references:
  rulesets:
    - ../definitions/ruleset/Main.yaml
repository:
  # Docs live in the site
  has_wiki: false
  has_issues: true
actions:
  allowed_actions: selected
  selected_actions:
    verified_allowed: false
rulesets:
  - name: Release
    enforcement: active
    target: tag
labels:
  - name: bug
    color: d73a4a
  - name: old
    color: ffffff
`;

function join(
  ours: (text: string) => string,
  theirs: (text: string) => string,
  from = before,
  prefer?: 'ours' | 'theirs',
): string | undefined {
  return joinProfileChanges({ before: from, ours: ours(from), theirs: theirs(from) }, prefer);
}

function replacing(...changes: readonly (readonly [string, string])[]): (text: string) => string {
  return (text) =>
    changes.reduce((changed, [from, to]) => {
      expect(changed).toContain(from);
      return changed.replace(from, to);
    }, text);
}

const same = (text: string): string => text;

test('settings changed on each side are all kept, with the comments of the file they go into', () => {
  expect(
    join(
      replacing(['has_wiki: false', 'has_wiki: true'], ['verified_allowed: false', 'github_owned_allowed: true']),
      replacing(['has_issues: true', 'has_issues: false # moved to Linear'], ['  # Docs live', '  # The docs live']),
    ),
  ).toBe(
    replacing(
      ['has_wiki: false', 'has_wiki: true'],
      ['has_issues: true', 'has_issues: false # moved to Linear'],
      ['  # Docs live', '  # The docs live'],
      ['verified_allowed: false', 'github_owned_allowed: true'],
    )(before),
  );
});

test('a section emptied here goes, unless a setting in it changed there', () => {
  const withoutActions = replacing([
    'actions:\n  allowed_actions: selected\n  selected_actions:\n    verified_allowed: false\n',
    '',
  ]);
  expect(join(withoutActions, replacing(['has_wiki: false', 'has_wiki: true']))).toBe(
    replacing(['has_wiki: false', 'has_wiki: true'])(withoutActions(before)),
  );
  expect(join(withoutActions, replacing(['verified_allowed: false', 'verified_allowed: true']))).toBeUndefined();
});

test('entries added, changed and removed on each side are all kept', () => {
  const joined = join(
    replacing(
      ['color: d73a4a', 'color: "000000"'],
      ['  - name: old\n    color: ffffff\n', '  - name: ours\n    color: "111111"\n'],
    ),
    (text) =>
      `${replacing(['enforcement: active', 'enforcement: disabled'])(text)}  - name: theirs\n    color: "222222"\n`,
  );
  expect(joined).toContain('enforcement: disabled');
  expect(joined?.slice(joined.indexOf('labels:'))).toBe(
    'labels:\n  - name: bug\n    color: "000000"\n  - name: theirs\n    color: "222222"\n  - name: ours\n    color: "111111"\n',
  );
});

test('a draft of an entry is another entry than the one that applies', () => {
  const draft = '  - name: Release\n    draft: true\n    enforcement: evaluate\nlabels:\n';
  const joined = join(
    replacing(['labels:\n', draft]),
    replacing(['enforcement: active\n    target: tag', 'enforcement: disabled\n    target: tag']),
  );
  expect(joined).toContain('enforcement: disabled');
  expect(joined).toContain('draft: true');
});

test('references added on both sides are all kept', () => {
  const main = '    - ../definitions/ruleset/Main.yaml\n';
  expect(
    join(
      replacing([main, `${main}    - ../definitions/ruleset/Ours.yaml\n`]),
      replacing([main, '    - ../definitions/ruleset/Theirs.yaml\n']),
    ),
  ).toBe(
    replacing([main, '    - ../definitions/ruleset/Theirs.yaml\n    - ../definitions/ruleset/Ours.yaml\n'])(before),
  );
});

test('the same change on both sides is no conflict, and a file changed on one side is that side', () => {
  const change = replacing(['has_wiki: false', 'has_wiki: true']);
  expect(join(change, change)).toBe(change(before));
  expect(join(same, change)).toBe(change(before));
  expect(join(change, same)).toBe(change(before));
});

test.each([
  ['a setting', replacing(['has_wiki: false', 'has_wiki: true']), replacing(['  has_wiki: false\n', ''])],
  ['an entry', replacing(['color: d73a4a', 'color: "000000"']), replacing(['color: d73a4a', 'color: "111111"'])],
  [
    'an entry removed here',
    replacing(['  - name: old\n    color: ffffff\n', '']),
    replacing(['color: ffffff', 'color: "111111"']),
  ],
  [
    'an entry of the same name added',
    (text: string) => `${text}  - name: new\n    color: "000000"\n`,
    (text: string) => `${text}  - name: New\n    color: "111111"\n`,
  ],
])('%s changed differently on both sides can not be joined', (_name, ours, theirs) => {
  expect(join(ours, theirs)).toBeUndefined();
});

test('settings that are right on each side and wrong together can not be joined', () => {
  const merging = 'merge:\n  allow_squash_merge: true\n  allow_merge_commit: true\n  allow_rebase_merge: false\n';
  expect(
    join(
      replacing(['allow_squash_merge: true', 'allow_squash_merge: false']),
      replacing(['allow_merge_commit: true', 'allow_merge_commit: false']),
      merging,
    ),
  ).toBeUndefined();
});

test('a file that is not valid YAML, or that shares parts of itself, can not be joined', () => {
  const change = replacing(['has_wiki: false', 'has_wiki: true']);
  expect(join(change, () => 'repository: [\n')).toBeUndefined();
  expect(join(() => 'repository: [\n', change)).toBeUndefined();
  expect(
    join(change, replacing(['actions:\n', 'actions: &shared\n'], ['has_issues: true', 'has_issues: false'])),
  ).toBeUndefined();
});

test('a preferred side settles only what both sides changed', () => {
  const ours = replacing(['has_wiki: false', 'has_wiki: true'], ['color: d73a4a', 'color: "000000"']);
  const theirs = replacing(
    ['  has_wiki: false\n', ''],
    ['has_issues: true', 'has_issues: false'],
    ['color: d73a4a', 'color: "111111"'],
    ['color: ffffff', 'color: "222222"'],
  );

  const keepingOurs = join(ours, theirs, before, 'ours');
  expect(keepingOurs).toContain('has_wiki: true');
  expect(keepingOurs).toContain('has_issues: false');
  expect(keepingOurs).toContain('"000000"');
  expect(keepingOurs).toContain('"222222"');
  expect(join(ours, theirs, before, 'theirs')).toBe(theirs(before));
});

test('one entry given two names is a choice between them', () => {
  const ours = replacing(['name: Release', 'name: Release tags']);
  const theirs = replacing(['name: Release', 'name: Tags']);
  expect(join(ours, theirs)).toBeUndefined();
  expect(join(ours, theirs, before, 'ours')).toBe(ours(before));
});

test('an entry given another name on one side and changed on the other does not become two', () => {
  const ours = replacing(['name: Release', 'name: Release tags']);
  const theirs = (text: string): string =>
    replacing(
      ['enforcement: active', 'enforcement: disabled'],
      ['labels:\n', '  - name: Main\n    enforcement: active\nlabels:\n'],
      ['has_wiki: false', 'has_wiki: true'],
    )(text);
  expect(join(ours, theirs)).toBeUndefined();

  const keepingTheirs = join(ours, theirs, before, 'theirs');
  expect(keepingTheirs).toBe(theirs(before));
  const keepingOurs = join(ours, theirs, before, 'ours');
  expect(keepingOurs).toContain('has_wiki: true');
  expect(keepingOurs?.match(/^ {2}- name: [A-Z].*$/gmu)).toEqual(['  - name: Main', '  - name: Release tags']);
});

test('choosing a side for one entry keeps the entries the other side added, where they are more than its new name', () => {
  const ours = replacing(['color: d73a4a', 'color: "000000"']);
  const theirs = replacing([
    '  - name: bug\n    color: d73a4a\n',
    ['first', 'second', 'third'].map((name) => `  - name: ${name}\n    color: "111111"\n`).join(''),
  ]);
  const labelNames = (text: string | undefined): readonly string[] | undefined =>
    text
      ?.slice(text.indexOf('labels:'))
      .match(/(?<=name: ).*/gu)
      ?.sort();

  expect(join(ours, theirs)).toBeUndefined();
  expect(labelNames(join(ours, theirs, before, 'ours'))).toEqual(['bug', 'first', 'old', 'second', 'third']);
  expect(labelNames(join(theirs, ours, before, 'theirs'))).toEqual(['bug', 'first', 'old', 'second', 'third']);
});

const labelNamesOf = (text: string | undefined): readonly string[] | undefined =>
  text
    ?.slice(text.indexOf('labels:'))
    .match(/(?<=^ {2}- name: ).*/gmu)
    ?.sort();

const bug = '  - name: bug\n    color: d73a4a\n';
const renamedToDefect = '  - name: defect\n    color: d73a4a\n    renamed_from:\n      - bug\n';
const added = (name: string) => (text: string) => `${text}  - name: ${name}\n    color: "333333"\n`;

test('a label renamed on one side and changed on the other is one label, and whatever else was added stays', () => {
  const ours = replacing(['color: d73a4a', 'color: "000000"']);
  const theirs = (text: string): string =>
    added('added')(
      replacing(
        [bug, renamedToDefect],
        ['has_wiki: false', 'has_wiki: true'],
        ['labels:\n', '  - name: Main\n    enforcement: active\nlabels:\n'],
      )(text),
    );
  expect(join(ours, theirs)).toBeUndefined();

  for (const [mine, others, prefer] of [
    [ours, theirs, 'ours'],
    [theirs, ours, 'theirs'],
  ] as const) {
    const keepingTheChange = join(mine, others, before, prefer);
    expect(labelNamesOf(keepingTheChange)).toEqual(['added', 'bug', 'old']);
    expect(keepingTheChange).toContain('color: "000000"');
    expect(keepingTheChange).toContain('has_wiki: true');
    expect(keepingTheChange).toContain('name: Main');
  }
  expect(join(ours, theirs, before, 'theirs')).toBe(theirs(before));
  expect(labelNamesOf(join(theirs, ours, before, 'ours'))).toEqual(['added', 'defect', 'old']);
});

test('a label one side renames from a name the other side adds is settled by the side chosen', () => {
  const renamesFromNew = (text: string): string =>
    `${replacing(['has_wiki: false', 'has_wiki: true'])(text)}  - name: defect\n    color: "111111"\n    renamed_from:\n      - new\n`;
  const addsNew = (text: string): string => added('new')(replacing(['has_issues: true', 'has_issues: false'])(text));
  expect(join(renamesFromNew, addsNew)).toBeUndefined();

  for (const joined of [
    join(renamesFromNew, addsNew, before, 'ours'),
    join(addsNew, renamesFromNew, before, 'theirs'),
  ]) {
    expect(labelNamesOf(joined)).toEqual(['bug', 'defect', 'old']);
    expect(joined).toContain('has_wiki: true');
    expect(joined).toContain('has_issues: false');
  }
  for (const joined of [
    join(renamesFromNew, addsNew, before, 'theirs'),
    join(addsNew, renamesFromNew, before, 'ours'),
  ]) {
    expect(labelNamesOf(joined)).toEqual(['bug', 'new', 'old']);
    expect(joined).toContain('has_wiki: true');
    expect(joined).toContain('has_issues: false');
  }
});

test('a label renamed on one side and already listed on the other keeps one of them', () => {
  const givesOldAnOldName = replacing(['color: ffffff\n', 'color: ffffff\n    renamed_from:\n      - stale\n']);
  const addsStale = (text: string): string => added('stale')(replacing(['has_wiki: false', 'has_wiki: true'])(text));
  expect(join(givesOldAnOldName, addsStale)).toBeUndefined();

  const keepingTheRename = join(givesOldAnOldName, addsStale, before, 'ours');
  expect(labelNamesOf(keepingTheRename)).toEqual(['bug', 'old']);
  expect(keepingTheRename).toContain('- stale');
  expect(keepingTheRename).toContain('has_wiki: true');
  expect(join(givesOldAnOldName, addsStale, before, 'theirs')).toBe(addsStale(before));
});

test('a label keeps its old name when the rename the other side gave it loses to the side chosen', () => {
  const renamesBug = replacing([bug, renamedToDefect], ['has_wiki: false', 'has_wiki: true']);
  const renamesFromDefect = (text: string): string =>
    `${text}  - name: issue\n    color: "111111"\n    renamed_from:\n      - defect\n`;
  expect(join(renamesBug, renamesFromDefect)).toBeUndefined();

  for (const joined of [
    join(renamesBug, renamesFromDefect, before, 'theirs'),
    join(renamesFromDefect, renamesBug, before, 'ours'),
  ]) {
    expect(labelNamesOf(joined)).toEqual(['bug', 'issue', 'old']);
    expect(joined).toContain('has_wiki: true');
  }
  for (const joined of [
    join(renamesBug, renamesFromDefect, before, 'ours'),
    join(renamesFromDefect, renamesBug, before, 'theirs'),
  ]) {
    expect(labelNamesOf(joined)).toEqual(['defect', 'old']);
  }
});

test('one label renamed to two names is a choice between them', () => {
  const renamedTo = (name: string) => replacing([bug, renamedToDefect.replace('defect', name)]);
  const ours = (text: string): string => added('mine')(renamedTo('defect')(text));
  const theirs = (text: string): string => added('yours')(renamedTo('issue')(text));
  expect(join(ours, theirs)).toBeUndefined();
  expect(labelNamesOf(join(ours, theirs, before, 'ours'))).toEqual(['defect', 'mine', 'old', 'yours']);
  expect(labelNamesOf(join(ours, theirs, before, 'theirs'))).toEqual(['issue', 'mine', 'old', 'yours']);
});

test('an entry both sides removed is no reason to leave out what only the other side added', () => {
  const withoutOld = ['  - name: old\n    color: ffffff\n', ''] as const;
  const ours = replacing(withoutOld, ['color: d73a4a', 'color: "000000"']);
  const theirs = (text: string): string =>
    added('brandnew')(replacing(withoutOld, ['color: d73a4a', 'color: "111111"'])(text));

  expect(labelNamesOf(join(ours, theirs, before, 'ours'))).toEqual(['brandnew', 'bug']);
  expect(labelNamesOf(join(theirs, ours, before, 'theirs'))).toEqual(['brandnew', 'bug']);
  expect(labelNamesOf(join(replacing(withoutOld), (text) => added('brandnew')(replacing(withoutOld)(text))))).toEqual([
    'brandnew',
    'bug',
  ]);
});

test('settings that a draft takes out on each side are all kept', () => {
  const drafted =
    'repository:\n  has_wiki: false\n  has_issues: true\n  has_projects: true\ndrafts:\n  unset:\n    - repository.has_wiki\n';
  const added = (key: string) => (text: string) => `${text}    - repository.${key}\n`;
  expect(join(added('has_issues'), added('has_projects'), drafted)).toBe(
    `${drafted}    - repository.has_projects\n    - repository.has_issues\n`,
  );
});

test('a file that ends as GitHub has it keeps its formatting', () => {
  const theirs = replacing(
    ['has_wiki: false', 'has_wiki:   true'],
    ['  - name: bug\n    color: d73a4a', '  - {name: bug,   color: d73a4a}'],
  );
  expect(join(replacing(['has_wiki: false', 'has_wiki: true # yes']), theirs)).toBe(theirs(before));
});

test('a reference spelled another way is not added twice', () => {
  const main = '    - ../definitions/ruleset/Main.yaml\n';
  const joined = join(
    replacing([main, `${main}    - ./../definitions/ruleset/Added.yaml\n`]),
    replacing([main, `${main}    - ../definitions/ruleset/Added.yaml\n`], ['has_wiki: false', 'has_wiki: true']),
  );
  expect(joined).toBeUndefined();
});

test('custom properties can have the names that objects have in JavaScript', () => {
  const properties = 'custom_properties:\n  constructor: a\n  __proto__: b\n  team: c\n';
  expect(
    join(replacing(['  constructor: a\n  __proto__: b\n', '']), replacing(['team: c', 'team: d']), properties),
  ).toBe('custom_properties:\n  team: d\n');
});
