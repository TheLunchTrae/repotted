import type { RulesetTarget } from '@repotted/core';
import type { JSX } from 'preact';

import type { ProfileListing } from '../../app/profiles/profiles.js';
import { rulesetTypeLabel, rulesetTypeOf, rulesetTypes, type RulesetType } from '../../app/profiles/ruleset-types.js';

export function RulesetTypePill({ target }: { readonly target: RulesetTarget | undefined }): JSX.Element {
  return (
    <span class={target === undefined ? 'pill pill-type pill-no-type' : 'pill pill-type'}>
      {rulesetTypeLabel(target)}
    </span>
  );
}

export function RulesetTypeFilter({
  rulesets,
  shownType,
  onChange,
}: {
  readonly rulesets: readonly ProfileListing[];
  /** Undefined for every type. */
  readonly shownType: RulesetType | undefined;
  readonly onChange: (type: RulesetType | undefined) => void;
}): JSX.Element {
  const choices = rulesetTypes
    .map(({ type, filterLabel }) => ({
      type,
      filterLabel,
      count: rulesets.filter((listing) => rulesetTypeOf(listing.ruleset_target) === type).length,
    }))
    .filter(({ type, count }) => type === 'branch' || type === 'tag' || count > 0 || type === shownType);
  return (
    <div class="segments ruleset-type-filter" role="radiogroup" aria-label="Show rulesets for">
      <label>
        <input
          type="radio"
          name="ruleset-type"
          checked={shownType === undefined}
          onChange={() => {
            onChange(undefined);
          }}
        />
        <span>All</span>
      </label>
      {choices.map(({ type, filterLabel, count }) => (
        <label key={type}>
          <input
            type="radio"
            name="ruleset-type"
            checked={shownType === type}
            onChange={() => {
              onChange(type);
            }}
          />
          <span>
            {filterLabel} <span class="count">{count}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
