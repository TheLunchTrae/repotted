import { getIn, type Plan } from '@repotted/core';

const rulesThatRefuseDirectCommits: ReadonlySet<string> = new Set([
  'code_scanning',
  'pull_request',
  'required_deployments',
  'required_signatures',
  'required_status_checks',
  'update',
  'workflows',
]);

// GitHub matches them with fnmatch, where only `**/` reaches past a slash.
function matchesRef(pattern: string, ref: string): boolean {
  const wildcards = new Map([
    ['**/', '(?:.*/)?'],
    ['**', '[^/]*'],
    ['*', '[^/]*'],
    ['?', '[^/]'],
  ]);
  const source = pattern.replaceAll(/\*\*\/|\*\*|[$()*+.?[\\\]^{|}]/gu, (part) => wildcards.get(part) ?? `\\${part}`);
  return new RegExp(`^${source}$`, 'u').test(ref);
}

function listAt(value: unknown, path: readonly string[]): readonly unknown[] {
  const list = getIn(value, path);
  return Array.isArray(list) ? list : [];
}

/**
 * The names of the rulesets that would refuse the commits a sync makes straight
 * to the default branch. One that somebody can always bypass isn't among them,
 * since that may be whoever syncs.
 */
export function rulesetsThatBlockSyncs(
  { rulesets = [] }: Plan['desired'],
  defaultBranch: string | undefined,
): string[] {
  const isDefaultBranch = (pattern: unknown): boolean =>
    pattern === '~DEFAULT_BRANCH' ||
    (typeof pattern === 'string' && defaultBranch !== undefined && matchesRef(pattern, `refs/heads/${defaultBranch}`));
  return rulesets.flatMap((ruleset) => {
    if (
      ruleset.absent === true ||
      (ruleset.target ?? 'branch') !== 'branch' ||
      (ruleset.enforcement ?? 'active') !== 'active' ||
      ruleset.bypass_actors?.some((actor) => actor.bypass_mode !== 'pull_request') === true
    ) {
      return [];
    }
    const included = listAt(ruleset.conditions, ['ref_name', 'include']);
    const covers =
      included.some((pattern) => pattern === '~ALL' || isDefaultBranch(pattern)) &&
      !listAt(ruleset.conditions, ['ref_name', 'exclude']).some(isDefaultBranch);
    return covers && ruleset.rules?.some((rule) => rulesThatRefuseDirectCommits.has(rule.type)) === true
      ? [ruleset.name]
      : [];
  });
}
