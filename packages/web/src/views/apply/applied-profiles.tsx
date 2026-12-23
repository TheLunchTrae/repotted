import type { JSX } from 'preact';

import { ownSettingsName } from '../../app/repositories/repository-profiles.js';

function summaryOf(profiles: readonly string[], hasOwnSettings: boolean): string {
  const [first] = profiles;
  if (first === undefined) {
    return ownSettingsName;
  }
  const named = profiles.length === 1 ? first : `${profiles.length} profiles`;
  return hasOwnSettings ? `${named} and own settings` : named;
}

export function AppliedProfiles({ names }: { readonly names: readonly string[] }): JSX.Element | null {
  if (names.length === 0) {
    return null;
  }
  const profiles = names.filter((name) => name !== ownSettingsName);
  const summary = summaryOf(profiles, profiles.length < names.length);
  if (profiles.length < 2) {
    return <p class="applied-profiles muted">{summary}</p>;
  }
  return (
    <details class="applied-profiles muted">
      <summary>{summary}</summary>
      <ol aria-label="Profiles, in the order they apply">
        {names.map((name, index) => (
          <li key={`${index} ${name}`}>{name}</li>
        ))}
      </ol>
    </details>
  );
}
