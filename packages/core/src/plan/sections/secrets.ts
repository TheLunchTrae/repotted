import { z } from 'zod';

import { type GitHub, readAllPages, repoPath, type RepoRef } from '../../github/client.js';
import { type SecretEntry, variableOrSecretKey } from '../../profiles/schema.js';
import type { Warning } from '../change.js';
import { type Unavailable, unavailableFrom, warningForUnavailable } from '../endpoints.js';

const secretList = z.object({
  total_count: z.number().int(),
  secrets: z.array(z.object({ name: z.string(), updated_at: z.string() })),
});

type LiveSecret = z.infer<typeof secretList>['secrets'][number];

export type LiveSecrets = { readonly available: true; readonly secrets: readonly LiveSecret[] } | Unavailable;

interface SecretPlace {
  /** As the profile writes it. */
  readonly name: string;
  /** The environment's name as the profile writes it; none for a secret of the repository. */
  readonly environment?: string;
}

/** A secret the profile names, and whether GitHub has it. GitHub never gives out a secret's value. */
export type NamedSecret = SecretPlace &
  ({ readonly state: 'missing' } | { readonly state: 'set'; readonly updated_at: string });

export interface SecretsPlan {
  readonly secrets: readonly NamedSecret[];
  readonly warnings: readonly Warning[];
}

/** The repository's own secrets, or those of one of its environments. */
export async function readSecrets(github: GitHub, repo: RepoRef, environment?: string): Promise<LiveSecrets> {
  const owner = environment === undefined ? 'actions' : `environments/${encodeURIComponent(environment)}`;
  const path = `${repoPath(repo)}/${owner}/secrets`;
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

export function planSecrets(entries: readonly SecretEntry[], live: LiveSecrets): SecretsPlan {
  return live.available
    ? { secrets: namedSecrets(entries, live.secrets), warnings: [] }
    : { secrets: [], warnings: [{ section: 'secrets', ...warningForUnavailable(live) }] };
}
