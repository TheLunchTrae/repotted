import type { DefinitionKind, ProfileReferences } from '@repotted/core';

export const definitionTypes: readonly {
  readonly kind: DefinitionKind;
  readonly section: keyof ProfileReferences;
  readonly label: string;
  readonly title: string;
  readonly path: string;
}[] = [
  {
    kind: 'actions-policy',
    section: 'actions_policies',
    label: 'Actions policy',
    title: 'Actions policies',
    path: '/actions-policies',
  },
  { kind: 'ruleset', section: 'rulesets', label: 'Ruleset', title: 'Rulesets', path: '/rulesets' },
  {
    kind: 'environment',
    section: 'environments',
    label: 'Environment',
    title: 'Environments',
    path: '/environments',
  },
  { kind: 'variable', section: 'variables', label: 'Variable', title: 'Variables', path: '/variables' },
];

/** How a sentence names one that several profiles can use, as `reusable ruleset`. */
export function reusableNoun({ kind, label }: (typeof definitionTypes)[number]): string {
  return kind === 'actions-policy'
    ? `reusable ${label}`
    : `${kind === 'variable' ? 'shared' : 'reusable'} ${label.toLowerCase()}`;
}

/** Where a kind of definition is kept, from the profiles folder; '' for profiles. */
export function libraryFolder(kind: DefinitionKind | undefined): string {
  return kind === undefined ? '' : `definitions/${kind}`;
}
