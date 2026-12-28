import { z } from 'zod';

import {
  fitsInPath,
  type GitHub,
  GitHubError,
  pathSegment,
  readAllPages,
  repoPath,
  type RepoRef,
} from '../../github/client.js';
import { type Label, type LabelEntry, labelKey } from '../../profiles/schema.js';
import { type Change, entryChange, nameNotInPathWarning, type SectionPlan, type Warning } from '../change.js';
import { refusedRead, type Unavailable, warningForUnavailable } from '../endpoints.js';
import { bodyChanges, type FieldChange } from '../match.js';

const liveLabel = z.object({ name: z.string(), color: z.string(), description: z.string().nullish() });

export interface LiveLabel {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}

export type LiveLabels = { readonly available: true; readonly labels: readonly LiveLabel[] } | Unavailable;

export async function readLabels(github: GitHub, repo: RepoRef): Promise<LiveLabels> {
  const path = `${repoPath(repo)}/labels`;
  try {
    const labels = await readAllPages(path, async (url) => ({
      items: z.array(liveLabel).parse(await github.request('GET', url)),
    }));
    return {
      available: true,
      labels: labels.map((item) => ({ name: item.name, color: item.color, description: item.description ?? '' })),
    };
  } catch (error) {
    if (error instanceof GitHubError && error.status === 403 && !error.rateLimited) {
      return refusedRead(error, path, 'labels');
    }
    throw error;
  }
}

function normalColor(color: string): string {
  return color.replace(/^#/u, '').toLowerCase();
}

// A name that differs only in case counts, since GitHub keeps the case it is given.
function labelChanges(entry: Label, current: LiveLabel): FieldChange[] {
  const fields: FieldChange[] = [];
  if (entry.name !== current.name) {
    fields.push({ field: 'name', from: current.name, to: entry.name });
  }
  if (entry.color !== undefined && normalColor(entry.color) !== normalColor(current.color)) {
    fields.push({ field: 'color', from: normalColor(current.color), to: normalColor(entry.color) });
  }
  if (entry.description !== undefined && entry.description !== current.description) {
    fields.push({ field: 'description', from: current.description, to: entry.description });
  }
  return fields;
}

function labelWriteBody(fields: readonly FieldChange[]): Record<string, unknown> {
  return Object.fromEntries(fields.map(({ field, to }) => [field === 'name' ? 'new_name' : field, to]));
}

/**
 * Labels pair with the repository's by name, ignoring case as GitHub does.
 * A label the repository lacks takes the first old name in `renamed_from`
 * that it has and renames it, so issues and pull requests keep the label.
 * Where the repository has the label and an old name too, the old one stays:
 * GitHub cannot merge labels, and deleting it would take it off its issues.
 *
 * Deletes come first and renames before other writes, so a name is free
 * before it is reused.
 */
export function planLabels(desired: readonly LabelEntry[], live: LiveLabels, repo: RepoRef): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'labels', ...warningForUnavailable(live) }] };
  }
  const path = `${repoPath(repo)}/labels`;
  const labelPath = (name: string): string => `${path}/${pathSegment(name)}`;
  const find = (name: string): LiveLabel | undefined =>
    live.labels.find((item) => labelKey(item.name) === labelKey(name));
  const deletes: Change[] = [];
  const renames: Change[] = [];
  const updates: Change[] = [];
  const creates: Change[] = [];
  const warnings: Warning[] = [];
  for (const entry of desired) {
    const current = find(entry.name);
    if (entry.absent === true) {
      if (current !== undefined && !fitsInPath(current.name)) {
        warnings.push(nameNotInPathWarning('labels', current.name));
      } else if (current !== undefined) {
        const request = { method: 'DELETE', path: labelPath(current.name) } as const;
        deletes.push(entryChange('labels', 'delete', entry.name, [], request));
      }
      continue;
    }
    const old = (entry.renamed_from ?? []).flatMap((name) => find(name) ?? []);
    if (current !== undefined && old.length > 0) {
      warnings.push({
        section: 'labels',
        key: entry.name,
        message: `Label "${entry.name}": left ${old.map((item) => `"${item.name}"`).join(' and ')} as ${old.length === 1 ? 'it is' : 'they are'}, since the repository has "${current.name}" too; move issues to it and remove the old label by hand`,
      });
    } else if (old.length > 1) {
      warnings.push({
        section: 'labels',
        key: entry.name,
        message: `Label "${entry.name}": renames "${old[0]?.name ?? ''}" and leaves ${old
          .slice(1)
          .map((item) => `"${item.name}"`)
          .join(' and ')}, which the repository has too`,
      });
    }
    const source = current ?? old[0];
    if (source === undefined) {
      const settings = {
        ...(entry.color === undefined ? {} : { color: normalColor(entry.color) }),
        ...(entry.description === undefined ? {} : { description: entry.description }),
      };
      const request = { method: 'POST', path, body: { name: entry.name, ...settings } } as const;
      creates.push(entryChange('labels', 'create', entry.name, bodyChanges(settings, undefined), request));
      continue;
    }
    const fields = labelChanges(entry, source);
    if (fields.length === 0) {
      continue;
    }
    const request = { method: 'PATCH', path: labelPath(source.name), body: labelWriteBody(fields) } as const;
    (source === current ? updates : renames).push(entryChange('labels', 'update', entry.name, fields, request));
  }
  return { changes: [...deletes, ...renames, ...updates, ...creates], warnings };
}

export function describeLabel(live: LiveLabel): Label {
  return { name: live.name, color: normalColor(live.color), description: live.description };
}
