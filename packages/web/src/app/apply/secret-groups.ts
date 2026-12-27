import { changesWholeEntry, environmentKey, type NamedSecret, type Plan, type SecretPlace } from '@repotted/core';

import { counted } from '../counted.js';
import type { SecretValues } from './secret-values.js';

/** A secret a review can ask for, with why GitHub would refuse a value for now. */
export type ReviewedSecret = NamedSecret & {
  readonly lockReason: string | undefined;
  /** Set, but only to the filler value, by the records as they are when this is read: a sync can bring them later. */
  readonly holdsFiller: boolean;
};

/** One that an apply sets, to the filler value or to what is typed. */
export type SecretToWrite = ReviewedSecret & { readonly getsFiller: boolean };

/** Whether a real value is still to come. */
export function needsValue({ state, holdsFiller }: Pick<ReviewedSecret, 'state' | 'holdsFiller'>): boolean {
  return state === 'missing' || holdsFiller;
}

/** What a repository that has everything else still needs, or undefined when that is nothing. */
export function neededInWords({
  missing,
  fillers,
}: {
  readonly missing: number;
  readonly fillers: number;
}): string | undefined {
  const parts = [
    ...(missing > 0 ? [`${counted(missing, 'secret is', 'secrets are')} missing`] : []),
    ...(fillers > 0
      ? [
          `${missing > 0 ? counted(fillers, 'holds', 'hold') : counted(fillers, 'secret holds', 'secrets hold')} a filler value`,
        ]
      : []),
  ];
  return parts.length === 0 ? undefined : parts.join(' and ');
}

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
  holdsFiller: (secret: NamedSecret) => boolean,
): readonly SecretGroup[] {
  const environments = [...new Set(plan.secrets.map(({ environment }) => environment))];
  return [...environments.filter((environment) => environment !== undefined), undefined].flatMap(
    (environment): SecretGroup[] => {
      const secrets = plan.secrets
        .filter((secret) => secret.environment === environment)
        .map((secret) => ({
          ...secret,
          lockReason: lockReasonOf(secret),
          get holdsFiller() {
            return holdsFiller(secret);
          },
        }));
      return secrets.length === 0
        ? []
        : [
            {
              section: environment === undefined ? 'repository secrets' : `secrets for ${environment}`,
              title: secretGroupTitle(environment),
              environment,
              isMadeByApply: environment !== undefined && isMadeBy(plan, environment),
              secrets,
              startsOpen: secrets.some(needsValue),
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
