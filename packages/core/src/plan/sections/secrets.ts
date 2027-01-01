import { z } from 'zod';

import { type GitHub, GitHubError, pathSegment, readAllPages, repoPath, type RepoRef } from '../../github/client.js';
import { type Access, lockReason, permissionMissingFor } from '../../github/permissions.js';
import { type SecretEntry, variableOrSecretKey } from '../../profiles/schema.js';
import { type Change, entryChange, type Warning } from '../change.js';
import { type Unavailable, unavailableFrom, warningForUnavailable } from '../endpoints.js';

const secretList = z.object({
  total_count: z.number().int(),
  secrets: z.array(z.object({ name: z.string(), updated_at: z.string() })),
});

type LiveSecret = z.infer<typeof secretList>['secrets'][number];

export type LiveSecrets = { readonly available: true; readonly secrets: readonly LiveSecret[] } | Unavailable;

const publicKey = z.object({ key_id: z.string(), key: z.string() });

/** The key a repository or an environment has for its secrets, in base64. GitHub takes a value only sealed with it. */
type SecretsPublicKey = z.infer<typeof publicKey>;

interface SealedSecret {
  /** In base64. */
  readonly encrypted_value: string;
  /** Of the key it was sealed with. */
  readonly key_id: string;
}

export interface SecretPlace {
  /** As the profile writes it. */
  readonly name: string;
  /** The environment's name as the profile writes it; none for a secret of the repository. */
  readonly environment?: string | undefined;
}

/** A secret the profile names, and whether GitHub has it. GitHub never gives out a secret's value. */
export type NamedSecret = SecretPlace &
  ({ readonly state: 'missing' } | { readonly state: 'set'; readonly updated_at: string });

export interface SecretsPlan {
  readonly secrets: readonly NamedSecret[];
  /** Only deletes: a secret is set apart from the plan, since a plan never holds its value. */
  readonly changes: readonly Change[];
  readonly warnings: readonly Warning[];
}

function secretsPath(repo: RepoRef, environment: string | undefined): string {
  const owner = environment === undefined ? 'actions' : `environments/${pathSegment(environment)}`;
  return `${repoPath(repo)}/${owner}/secrets`;
}

/** The repository's own secrets, or those of one of its environments. */
export async function readSecrets(github: GitHub, repo: RepoRef, environment?: string): Promise<LiveSecrets> {
  const path = secretsPath(repo, environment);
  try {
    const secrets = await readAllPages(path, async (url) => {
      const page = secretList.parse(await github.request('GET', url));
      return { total: page.total_count, items: page.secrets };
    });
    return { available: true, secrets };
  } catch (error) {
    return unavailableFrom(error, path, environment === undefined ? 'secrets' : 'its secrets');
  }
}

/** Names the secret and its place, and never what was sent: the cause is a copy without GitHub's request. */
export class SecretWriteError extends Error {
  readonly reason: string;

  constructor({ name, environment }: SecretPlace, error: unknown, permission: string | undefined) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = permission === undefined ? message : `Needs ${permission}`;
    super(`Failed to set ${name}${environment === undefined ? '' : ` in environment "${environment}"`}: ${reason}`, {
      cause:
        error instanceof GitHubError
          ? new GitHubError(error.status, error.message, {
              documentationUrl: error.documentationUrl,
              rateLimited: error.rateLimited,
              retryAt: error.retryAt,
              receivedResponse: error.receivedResponse,
            })
          : undefined,
    });
    this.name = 'SecretWriteError';
    this.reason = reason;
  }
}

export async function readSecretsPublicKey(
  github: GitHub,
  repo: RepoRef,
  place: SecretPlace,
): Promise<SecretsPublicKey> {
  const path = `${secretsPath(repo, place.environment)}/public-key`;
  try {
    return publicKey.parse(await github.request('GET', path));
  } catch (error) {
    throw new SecretWriteError(place, error, permissionMissingFor(error, 'GET', path));
  }
}

function secretPath(repo: RepoRef, { name, environment }: SecretPlace): string {
  return `${secretsPath(repo, environment)}/${pathSegment(name)}`;
}

/** Makes the secret, or replaces its value, which GitHub can't bring back. */
export async function writeSealedSecret(
  github: GitHub,
  repo: RepoRef,
  place: SecretPlace,
  { encrypted_value, key_id }: SealedSecret,
): Promise<void> {
  const path = secretPath(repo, place);
  try {
    await github.request('PUT', path, { encrypted_value, key_id });
  } catch (error) {
    throw new SecretWriteError(place, error, permissionMissingFor(error, 'PUT', path));
  }
}

/** Undefined when nothing the access tells of stops the secret from being set. */
export function secretLockReason(access: Access, repo: RepoRef, place: SecretPlace): string | undefined {
  return lockReason(access, 'PUT', secretPath(repo, place));
}

export function namedSecrets(
  entries: readonly SecretEntry[],
  live: readonly LiveSecret[],
  environment?: string,
): NamedSecret[] {
  const byKey = new Map(live.map((item) => [variableOrSecretKey(item.name), item]));
  return entries.map(({ name }) => {
    const place = environment === undefined ? { name } : { name, environment };
    const found = byKey.get(variableOrSecretKey(name));
    return found === undefined
      ? { ...place, state: 'missing' }
      : { ...place, state: 'set', updated_at: found.updated_at };
  });
}

/** One that is gone already needs no delete. */
export function secretDeletes(
  deleted: readonly SecretPlace[],
  live: readonly LiveSecret[],
  repo: RepoRef,
): (Pick<Change, 'action' | 'fields' | 'request'> & { readonly name: string })[] {
  const byKey = new Map(live.map((item) => [variableOrSecretKey(item.name), item.name]));
  const placeByKey = new Map(deleted.map((place) => [variableOrSecretKey(place.name), place]));
  return [...placeByKey].flatMap(([key, place]) => {
    const name = byKey.get(key);
    return name === undefined
      ? []
      : [
          {
            name,
            action: 'delete',
            fields: [],
            request: { method: 'DELETE', path: secretPath(repo, { ...place, name }) },
          },
        ];
  });
}

export function planSecrets(
  entries: readonly SecretEntry[],
  live: LiveSecrets,
  repo: RepoRef,
  deleted: readonly SecretPlace[] = [],
): SecretsPlan {
  return live.available
    ? {
        secrets: namedSecrets(entries, live.secrets),
        changes: secretDeletes(deleted, live.secrets, repo).map(({ name, action, fields, request }) =>
          entryChange('secrets', action, name, fields, request),
        ),
        warnings: [],
      }
    : { secrets: [], changes: [], warnings: [{ section: 'secrets', ...warningForUnavailable(live) }] };
}
