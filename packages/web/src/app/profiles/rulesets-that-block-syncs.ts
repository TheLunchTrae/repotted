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

// GitHub matches them with fnmatch, where only `**/` reaches past a slash. Each part of the pattern goes over the ref
// once, so a long pattern takes no more than its length times the ref's.
function matchesRef(pattern: string, ref: string): boolean {
  const characters = Array.from(ref);
  /** By length, whether the parts so far match that much of the ref's start. */
  let matched = [true, ...characters.map(() => false)];
  for (const part of pattern.match(/\*\*\/|\*\*|./gsu) ?? []) {
    const next: boolean[] = [];
    let matchedAnyShorter = false;
    for (const [length, matchedBefore] of matched.entries()) {
      const last = characters[length - 1];
      if (part === '**/') {
        next.push(matchedBefore || (matchedAnyShorter && last === '/'));
      } else if (part === '**' || part === '*') {
        next.push(matchedBefore || (next[length - 1] === true && last !== '/'));
      } else {
        next.push(matched[length - 1] === true && (part === '?' ? last !== '/' : last === part));
      }
      matchedAnyShorter ||= matchedBefore;
    }
    matched = next;
  }
  return matched.at(-1) === true;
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
