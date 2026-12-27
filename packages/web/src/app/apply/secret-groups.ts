import { changesWholeEntry, environmentKey, type NamedSecret, type Plan, type SecretPlace } from '@repotted/core';

import type { SecretValues } from './secret-values.js';

/** A secret a review can ask for, with why GitHub would refuse a value for now. */
export type ReviewedSecret = NamedSecret & { readonly lockReason: string | undefined };

export interface SecretGroup {
  /** Tells it apart from the review's other sections. */
  readonly section: string;
  readonly title: string;
  /** None for the repository's own. */
  readonly environment: string | undefined;
  readonly isMadeByApply: boolean;
  readonly secrets: readonly ReviewedSecret[];
  readonly startsOpen: boolean;
}

function isMadeBy(plan: Plan, environment: string): boolean {
  return plan.changes.some(
    (change) =>
      change.section === 'environments' &&
      change.action === 'create' &&
      changesWholeEntry(change) &&
      environmentKey(change.entry.name) === environmentKey(environment),
  );
}

export function secretGroupTitle(environment: string | undefined): string {
  return environment === undefined ? 'Repository secrets' : `Secrets for ${environment}`;
}

/** Each environment's, under the review's environments, and then the repository's own. */
export function secretGroupsOf(
  plan: Plan,
  lockReasonOf: (secret: NamedSecret) => string | undefined,
): readonly SecretGroup[] {
  const environments = [...new Set(plan.secrets.map(({ environment }) => environment))];
  return [...environments.filter((environment) => environment !== undefined), undefined].flatMap(
    (environment): SecretGroup[] => {
      const secrets = plan.secrets
        .filter((secret) => secret.environment === environment)
        .map((secret) => ({ ...secret, lockReason: lockReasonOf(secret) }));
      return secrets.length === 0
        ? []
        : [
            {
              section: environment === undefined ? 'repository secrets' : `secrets for ${environment}`,
              title: secretGroupTitle(environment),
              environment,
              isMadeByApply: environment !== undefined && isMadeBy(plan, environment),
              secrets,
              startsOpen: secrets.some((secret) => secret.state === 'missing'),
            },
          ];
    },
  );
}

const environmentsLeftOut = 'environments/';

/** Those a review lists, and those listed before it of an environment that is left out, which can be put back. */
export function listedOrLeftOut(
  listed: readonly SecretPlace[],
  listedBefore: readonly SecretPlace[],
  leftOut: readonly string[],
): readonly SecretPlace[] {
  const environments = new Set(
    leftOut
      .filter((key) => key.startsWith(environmentsLeftOut))
      .map((key) => environmentKey(key.slice(environmentsLeftOut.length))),
  );
  return [
    ...listed,
    ...listedBefore.filter(
      ({ environment }) => environment !== undefined && environments.has(environmentKey(environment)),
    ),
  ];
}

/** So a value typed before the review was made again is in view in it. */
export function openWhereTyped(groups: readonly SecretGroup[], typed: SecretValues): readonly SecretGroup[] {
  return groups.map((group) => ({
    ...group,
    startsOpen: group.startsOpen || group.secrets.some((secret) => typed.typedFor(secret) !== ''),
  }));
}
