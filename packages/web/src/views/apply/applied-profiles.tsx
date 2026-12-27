import type { JSX } from 'preact';

import { counted } from '../../app/counted.js';
import { nounsOfAssigned } from '../../app/repositories/assigned-variables.js';
import { ownSettingsName } from '../../app/repositories/repository-profiles.js';

function summaryOf(profiles: readonly string[], variables: readonly string[], hasOwnSettings: boolean): string {
  const named = [...profiles, ...variables];
  const parts = [
    ...(named.length === 1
      ? named
      : [
          ...(profiles.length === 0 ? [] : [counted(profiles.length, 'profile')]),
          ...(variables.length === 0 ? [] : [counted(variables.length, 'variable')]),
        ]),
    ...(hasOwnSettings ? [named.length === 0 ? ownSettingsName : 'own settings'] : []),
  ];
  return parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
}

export function AppliedProfiles({
  names,
  variables = [],
}: {
  readonly names: readonly string[];
  /** Those of the names that are the repository's shared variables. */
  readonly variables?: readonly string[];
}): JSX.Element | null {
  if (names.length === 0) {
    return null;
  }
  const named = names.filter((name) => name !== ownSettingsName);
  const parts = {
    profiles: named.filter((name) => !variables.includes(name)),
    variables: named.filter((name) => variables.includes(name)),
  };
  const summary = summaryOf(parts.profiles, parts.variables, named.length < names.length);
  if (named.length < 2) {
    return <p class="muted small">{summary}</p>;
  }
  const { nouns } = nounsOfAssigned(parts);
  return (
    <details class="applied-profiles muted small">
      <summary>{summary}</summary>
      <ol aria-label={`${nouns.charAt(0).toUpperCase()}${nouns.slice(1)}, in the order they apply`}>
        {names.map((name, index) => (
          <li key={`${index} ${name}`}>{name}</li>
        ))}
      </ol>
    </details>
  );
}
