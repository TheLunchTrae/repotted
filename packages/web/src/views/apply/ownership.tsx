import type { AuthoritativeSection } from '@repotted/core';
import type { JSX } from 'preact';

import { type OwnableSection, ownableSections } from '../../app/repositories/saved-assignments.js';
import { Check } from '../layout/check.js';

const choices: Record<OwnableSection, { readonly name: string; readonly removes: string }> = {
  actions_policies: { name: 'Actions policies', removes: 'Deletes Actions policies the profiles don’t list.' },
  rulesets: {
    name: 'Rulesets',
    removes: 'Deletes repository rulesets the profiles don’t list. Organization rulesets stay.',
  },
  environments: {
    name: 'Environments',
    removes: 'Deletes environments the profiles don’t list, with their secrets and variables.',
  },
  variables: {
    name: 'Variables',
    removes: 'Deletes repository variables the profiles don’t list. It doesn’t cover the variables of environments.',
  },
  labels: {
    name: 'Labels',
    removes: 'Deletes labels the profiles don’t list and removes them from issues and pull requests.',
  },
};

const rulesetsRemovedFromPersonalRepository = 'Deletes rulesets the profiles don’t list.';

export function OwnershipChoices({
  value,
  ownedByPersonalAccount,
  disabled = false,
  onChange,
}: {
  readonly value: readonly AuthoritativeSection[];
  readonly ownedByPersonalAccount: boolean;
  readonly disabled?: boolean;
  readonly onChange: (sections: readonly AuthoritativeSection[]) => void;
}): JSX.Element {
  return (
    <fieldset class="settings-group">
      <legend>Full section ownership</legend>
      <p class="muted small">
        Make the profiles the complete list for a section. Listed entries keep any fields the profiles leave out.
      </p>
      {ownableSections.map((section) => (
        <Check
          key={section}
          label={choices[section].name}
          checked={value.includes(section)}
          disabled={disabled}
          onCheck={(checked) => {
            onChange(checked ? [...value, section] : value.filter((current) => current !== section));
          }}
          note={
            section === 'rulesets' && ownedByPersonalAccount
              ? rulesetsRemovedFromPersonalRepository
              : choices[section].removes
          }
        />
      ))}
    </fieldset>
  );
}
