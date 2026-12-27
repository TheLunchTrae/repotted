import type { RulesetTarget } from '@repotted/core';

/** `none` is a ruleset that leaves its type to each repository, or whose type can't be read. */
export type RulesetType = RulesetTarget | 'none';

export const rulesetTypes: readonly {
  readonly type: RulesetType;
  readonly label: string;
  readonly filterLabel: string;
}[] = [
  { type: 'branch', label: 'Branch', filterLabel: 'Branches' },
  { type: 'tag', label: 'Tag', filterLabel: 'Tags' },
  { type: 'push', label: 'Push', filterLabel: 'Pushes' },
  { type: 'none', label: 'No type', filterLabel: 'No type' },
];

export function rulesetTypeOf(target: RulesetTarget | undefined): RulesetType {
  return target ?? 'none';
}

export function rulesetTypeLabel(target: RulesetTarget | undefined): string {
  return rulesetTypes.find(({ type }) => type === rulesetTypeOf(target))?.label ?? '';
}
