import { z } from 'zod';

import { type GitHub, repoPath, type RepoRef } from '../../github/client.js';
import type { AutolinkEntry } from '../../profiles/schema.js';
import { type Change, entryChange, type SectionPlan } from '../change.js';
import { readResource, type Unavailable, warningForUnavailable } from '../endpoints.js';
import { fieldChanges } from '../match.js';

const liveAutolink = z.object({
  id: z.number().int(),
  key_prefix: z.string(),
  url_template: z.string(),
  is_alphanumeric: z.boolean(),
});

export type LiveAutolink = z.infer<typeof liveAutolink>;

export type LiveAutolinks = { readonly available: true; readonly autolinks: readonly LiveAutolink[] } | Unavailable;

// GitHub sends every autolink in one list, without pages.
export async function readAutolinks(github: GitHub, repo: RepoRef): Promise<LiveAutolinks> {
  const read = await readResource(github, repo, '/autolinks', 'autolinks');
  return read.available ? { available: true, autolinks: z.array(liveAutolink).parse(read.value) } : read;
}

/**
 * GitHub cannot edit an autolink, so one that differs is deleted and made
 * again. Deletes come first, so a prefix is free before it is reused.
 */
export function planAutolinks(desired: readonly AutolinkEntry[], live: LiveAutolinks, repo: RepoRef): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'autolinks', ...warningForUnavailable(live) }] };
  }
  const path = `${repoPath(repo)}/autolinks`;
  const deletes: Change[] = [];
  const creates: Change[] = [];
  for (const entry of desired) {
    const current = live.autolinks.find((item) => item.key_prefix === entry.key_prefix);
    const remove = (): void => {
      if (current !== undefined) {
        const request = { method: 'DELETE', path: `${path}/${current.id}` } as const;
        deletes.push(entryChange('autolinks', 'delete', entry.key_prefix, [], request));
      }
    };
    if (entry.absent === true) {
      remove();
      continue;
    }
    // GitHub makes an autolink alphanumeric unless told otherwise.
    const wanted = { ...entry, is_alphanumeric: entry.is_alphanumeric ?? true };
    const fields = fieldChanges(wanted, current);
    if (current !== undefined && fields.length === 0) {
      continue;
    }
    remove();
    const request = { method: 'POST', path, body: wanted } as const;
    creates.push(entryChange('autolinks', 'create', entry.key_prefix, current === undefined ? [] : fields, request));
  }
  return { changes: [...deletes, ...creates], warnings: [] };
}

export function describeAutolink(autolink: LiveAutolink): AutolinkEntry {
  return {
    key_prefix: autolink.key_prefix,
    url_template: autolink.url_template,
    is_alphanumeric: autolink.is_alphanumeric,
  };
}
