import { z } from 'zod';

import { type GitHub, GitHubError, pathSegment, readAllPages, repoPath, type RepoRef } from '../../github/client.js';
import { type Variable, type VariableEntry, variableOrSecretKey } from '../../profiles/schema.js';
import { type Change, entryChange, type SectionPlan } from '../change.js';
import { type Unavailable, unavailableFrom, warningForUnavailable } from '../endpoints.js';
import { bodyChanges } from '../match.js';
import type { PreviousNames } from '../one-time.js';

const liveVariable = z.object({ name: z.string(), value: z.string() });

const variableList = z.object({ total_count: z.number().int(), variables: z.array(liveVariable) });

const mostVariablesPerPage = 30;

export type LiveVariables = { readonly available: true; readonly variables: readonly Variable[] } | Unavailable;

function repositoryVariablesOwner(repo: RepoRef): string {
  return `${repoPath(repo)}/actions`;
}

/** `owner` is the path of what holds the variables: a repository's Actions or one of its environments. */
export async function readVariables(github: GitHub, owner: string, what = 'variables'): Promise<LiveVariables> {
  const path = `${owner}/variables`;
  try {
    const variables = await readAllPages(
      path,
      async (url) => {
        const page = variableList.parse(await github.request('GET', url));
        return { total: page.total_count, items: page.variables };
      },
      { pageSize: mostVariablesPerPage },
    );
    return { available: true, variables };
  } catch (error) {
    return unavailableFrom(error, path, what);
  }
}

export function readRepositoryVariables(github: GitHub, repo: RepoRef): Promise<LiveVariables> {
  return readVariables(github, repositoryVariablesOwner(repo));
}

export async function readVariable(
  github: GitHub,
  repo: RepoRef,
  name: string,
): Promise<{ readonly available: true; readonly variable: Variable } | Unavailable> {
  const path = `${repositoryVariablesOwner(repo)}/variables/${pathSegment(name)}`;
  try {
    return { available: true, variable: liveVariable.parse(await github.request('GET', path)) };
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return { available: false, cause: 'unavailable', reason: 'the repository has no variable of that name' };
    }
    return unavailableFrom(error, path, 'the variable');
  }
}

type VariableWrite = Pick<Change, 'action' | 'fields' | 'request'> & { readonly name: string };

export function variableWrites(
  desired: readonly VariableEntry[],
  live: readonly Variable[],
  owner: string,
  previousNames: PreviousNames = new Map(),
): VariableWrite[] {
  const path = `${owner}/variables`;
  const byKey = new Map(live.map((item) => [variableOrSecretKey(item.name), item]));
  const creates: VariableWrite[] = [];
  const updates: VariableWrite[] = [];
  const deletes: VariableWrite[] = [];
  for (const entry of desired) {
    const { name } = entry;
    const previousName = previousNames.get(variableOrSecretKey(name));
    const current = byKey.get(variableOrSecretKey(previousName ?? name));
    const currentPath = `${path}/${pathSegment(current?.name ?? name)}`;
    if (entry.absent === true) {
      if (current !== undefined) {
        deletes.push({
          name,
          action: 'delete',
          fields: [{ field: 'value', from: current.value }],
          request: { method: 'DELETE', path: currentPath },
        });
      }
      continue;
    }
    const { value } = entry;
    if (current === undefined) {
      creates.push({
        name,
        action: 'create',
        fields: [{ field: 'value', to: value }],
        request: { method: 'POST', path, body: { name, value } },
      });
    } else {
      const body = {
        ...(previousName === undefined ? {} : { name }),
        ...(current.value === value ? {} : { value }),
      };
      if (Object.keys(body).length > 0) {
        updates.push({
          name,
          action: 'update',
          fields: bodyChanges(body, current),
          request: { method: 'PATCH', path: currentPath, body },
        });
      }
    }
  }
  return [...creates, ...updates, ...deletes];
}

export function planVariables(
  desired: readonly VariableEntry[],
  live: LiveVariables,
  repo: RepoRef,
  previousNames?: PreviousNames,
): SectionPlan {
  if (!live.available) {
    return { changes: [], warnings: [{ section: 'variables', ...warningForUnavailable(live) }] };
  }
  return {
    changes: variableWrites(desired, live.variables, repositoryVariablesOwner(repo), previousNames).map(
      ({ name, action, fields, request }) => entryChange('variables', action, name, fields, request),
    ),
    warnings: [],
  };
}
