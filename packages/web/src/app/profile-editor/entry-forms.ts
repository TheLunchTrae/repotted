// What the ruleset, environment, and label forms write. Each function takes
// an entry and answers the entry with one thing changed, leaving every key
// it doesn't name as it was, so what a form doesn't show stays as the
// profile's file has it. `saved` is the entry as the file has it, when it
// has one: a change back to what is saved gives the saved shape again, so an
// entry typed in and put back is no change.

import { branchPatternProblem, entryValueProblems, type RulesetTarget } from '@repotted/core';

export type Entry = Readonly<Record<string, unknown>>;

export function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function items(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function entries(value: unknown): readonly Entry[] {
  return items(value).filter(isEntry);
}

function sameMembersInAnyOrder(left: readonly string[], right: readonly string[]): boolean {
  const sortedRight = [...right].sort();
  return left.length === right.length && [...left].sort().every((item, index) => item === sortedRight[index]);
}

export function trimmedNonBlank(lines: readonly string[]): string[] {
  return lines.map((line) => line.trim()).filter((line) => line !== '');
}

export function uniqueTrimmedNonBlankLines(text: string): string[] {
  return [...new Set(trimmedNonBlank(text.split('\n')))];
}

/** Undefined leaves the key out, so each repository keeps its own. */
export function withKey(entry: Entry, key: string, value: unknown): Entry {
  const { [key]: _old, ...rest } = entry;
  return value === undefined ? rest : { ...rest, [key]: value };
}

export function refNames(entry: Entry, side: RefSide): readonly string[] {
  const conditions = isEntry(entry['conditions']) ? entry['conditions'] : {};
  const refName = isEntry(conditions['ref_name']) ? conditions['ref_name'] : {};
  return items(refName[side]).map(String);
}

/**
 * GitHub takes the two sides together, so both are written, and with neither
 * the condition goes. GitHub matches the names in any order, so the same
 * names as saved give the saved shape back.
 */
export function withRefNames(entry: Entry, side: RefSide, names: readonly string[], saved?: Entry): Entry {
  const next = { include: refNames(entry, 'include'), exclude: refNames(entry, 'exclude'), [side]: names };
  const conditions = isEntry(entry['conditions']) ? entry['conditions'] : {};
  if (
    saved !== undefined &&
    sameMembersInAnyOrder(next.include, refNames(saved, 'include')) &&
    sameMembersInAnyOrder(next.exclude, refNames(saved, 'exclude'))
  ) {
    const savedConditions = isEntry(saved['conditions']) ? saved['conditions'] : {};
    const { ref_name: _old, ...others } = conditions;
    const restored = 'ref_name' in savedConditions ? { ...others, ref_name: savedConditions['ref_name'] } : others;
    return withKey(entry, 'conditions', Object.keys(restored).length > 0 ? restored : undefined);
  }
  const { ref_name: _old, ...others } = conditions;
  const merged = next.include.length + next.exclude.length > 0 ? { ...others, ref_name: next } : others;
  return withKey(entry, 'conditions', Object.keys(merged).length > 0 ? merged : undefined);
}

export type RefSide = 'include' | 'exclude';

/** GitHub's ruleset targets other than a ref pattern: each repository's default branch, and every branch or tag. */
export const defaultBranchTarget = '~DEFAULT_BRANCH';
export const allRefsTarget = '~ALL';

function isNamedRefTarget(name: string): boolean {
  return name === defaultBranchTarget || name === allRefsTarget;
}

export function rulesetTarget(entry: Entry): RulesetTarget | undefined {
  const target = entry['target'];
  return target === 'branch' || target === 'tag' || target === 'push' ? target : undefined;
}

export function refPatterns(entry: Entry, side: RefSide): readonly string[] {
  return refNames(entry, side).filter((name) => !isNamedRefTarget(name));
}

/** Selecting adds the target at the end, so the names the file has keep their order. */
export function withNamedRefTarget(
  entry: Entry,
  side: RefSide,
  target: string,
  selected: boolean,
  saved?: Entry,
): Entry {
  const others = refNames(entry, side).filter((name) => name !== target);
  return withRefNames(entry, side, selected ? [...others, target] : others, saved);
}

/**
 * Names that stay keep their place, and new ones go at the end, so the file
 * changes only where the patterns did. A named target typed among the
 * patterns is selected.
 */
export function withRefPatterns(entry: Entry, side: RefSide, typed: readonly string[], saved?: Entry): Entry {
  const kept = refNames(entry, side).filter((name) => isNamedRefTarget(name) || typed.includes(name));
  return withRefNames(entry, side, [...kept, ...typed.filter((name) => !kept.includes(name))], saved);
}

const refPrefixes = { branch: 'refs/heads/', tag: 'refs/tags/' } as const;

function lowercaseFirst(text: string): string {
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/**
 * Why GitHub would refuse a ref pattern or match nothing with it. A ruleset
 * whose target is left to each repository may hold branch or tag patterns.
 */
export function refPatternProblem(pattern: string, target: 'branch' | 'tag' | undefined): string | undefined {
  if (pattern.startsWith('~')) {
    return `${pattern} isn't a target GitHub knows.`;
  }
  const prefix =
    target === undefined
      ? Object.values(refPrefixes).find((candidate) => pattern.startsWith(candidate))
      : refPrefixes[target];
  if (prefix === undefined || !pattern.startsWith(prefix)) {
    return target === 'tag'
      ? 'Start each tag pattern with refs/tags/, as in refs/tags/v*.'
      : target === 'branch'
        ? 'Start each branch pattern with refs/heads/, as in refs/heads/release/*.'
        : 'Start each pattern with refs/heads/ for branches or refs/tags/ for tags.';
  }
  const name = pattern.slice(prefix.length);
  if (name === '') {
    return `${pattern} needs a ${prefix === refPrefixes.tag ? 'tag' : 'branch'} name or pattern after it.`;
  }
  const problem = branchPatternProblem(name);
  return problem === undefined ? undefined : `${pattern}: ${lowercaseFirst(problem)}`;
}

/** A push ruleset's patterns are refused whole, by `namedRefTargetsProblem`. */
export function refPatternsProblem(entry: Entry, side: RefSide): string | undefined {
  const target = rulesetTarget(entry);
  if (target === 'push') {
    return undefined;
  }
  return refPatterns(entry, side)
    .map((pattern) => refPatternProblem(pattern, target))
    .find((problem) => problem !== undefined);
}

export function namedRefTargetsProblem(entry: Entry, side: RefSide): string | undefined {
  const target = rulesetTarget(entry);
  const names = refNames(entry, side);
  if (target === 'push' && names.length > 0) {
    return 'A push ruleset has no branch or tag targets. Deselect them.';
  }
  if (target === 'tag' && names.includes(defaultBranchTarget)) {
    return "A tag ruleset can't target the default branch. Deselect it.";
  }
  return side === 'exclude' && names.includes(allRefsTarget)
    ? `Excluding all ${target === 'tag' ? 'tags' : 'branches'} leaves the ruleset nothing to cover. Deselect it.`
    : undefined;
}

export function workflowPaths(entry: Entry, side: RefSide): readonly string[] {
  const conditions = isEntry(entry['conditions']) ? entry['conditions'] : {};
  const workflow = isEntry(conditions['workflow_path']) ? conditions['workflow_path'] : {};
  return items(workflow[side]).map(String);
}

export function withWorkflowPaths(
  entry: Entry,
  include: readonly string[] | undefined,
  exclude: readonly string[] = [],
): Entry {
  const conditions = isEntry(entry['conditions']) ? entry['conditions'] : {};
  const next = withKey(conditions, 'workflow_path', include === undefined ? undefined : { include, exclude });
  return withKey(entry, 'conditions', Object.keys(next).length === 0 ? undefined : next);
}

export type WorkflowTargeting = 'all' | 'selected';

export function workflowTargeting(entry: Entry): WorkflowTargeting | undefined {
  const conditions = isEntry(entry['conditions']) ? entry['conditions'] : {};
  if (conditions['workflow_path'] === undefined) {
    return undefined;
  }
  const include = workflowPaths(entry, 'include');
  return include.length === 1 && include[0] === '~ALL' && workflowPaths(entry, 'exclude').length === 0
    ? 'all'
    : 'selected';
}

/** The paths belong to selected workflows, and come back as the file has them when it is chosen again. */
export function withWorkflowTargeting(entry: Entry, choice: WorkflowTargeting | undefined, saved?: Entry): Entry {
  if (choice !== 'selected') {
    return withWorkflowPaths(entry, choice === 'all' ? ['~ALL'] : undefined);
  }
  return saved !== undefined && workflowTargeting(saved) === 'selected'
    ? withWorkflowPaths(entry, workflowPaths(saved, 'include'), workflowPaths(saved, 'exclude'))
    : withWorkflowPaths(entry, []);
}

export function ruleOf(entry: Entry | undefined, type: string): Entry | undefined {
  return entries(entry?.['rules']).find((rule) => rule['type'] === type);
}

/**
 * A rule turned on comes back as the file has it, with its parameters. A
 * profile that sets no rules leaves each repository's alone, while one that
 * sets some removes every other on apply: so when the last rule goes and the
 * file set none, `rules` goes too.
 */
export function withRule(entry: Entry, type: string, on: boolean, saved?: Entry): Entry {
  const rules = entries(entry['rules']);
  if (on) {
    return ruleOf(entry, type) === undefined
      ? withKey(entry, 'rules', [...rules, ruleOf(saved, type) ?? { type }])
      : entry;
  }
  const left = rules.filter((rule) => rule['type'] !== type);
  return withKey(entry, 'rules', left.length === 0 && saved?.['rules'] === undefined ? undefined : left);
}

export function withRuleParameter(entry: Entry, type: string, key: string, value: unknown): Entry {
  return withKey(
    entry,
    'rules',
    entries(entry['rules']).map((rule) => {
      if (rule['type'] !== type) {
        return rule;
      }
      const parameters = withKey(isEntry(rule['parameters']) ? rule['parameters'] : {}, key, value);
      return withKey(rule, 'parameters', Object.keys(parameters).length > 0 ? parameters : undefined);
    }),
  );
}

function statusCheckEntries(entry: Entry | undefined): readonly Entry[] {
  const parameters = ruleOf(entry, 'required_status_checks')?.['parameters'];
  return entries(isEntry(parameters) ? parameters['required_status_checks'] : undefined);
}

export function statusChecks(entry: Entry): readonly string[] {
  return statusCheckEntries(entry).map((check) => String(check['context']));
}

/**
 * A check the ruleset or its saved shape names keeps what else is said of it.
 * Each app can report a check of the same name, so a name keeps every one.
 */
export function withStatusChecks(entry: Entry, contexts: readonly string[], saved?: Entry): Entry {
  const known = (context: string): readonly Entry[] | undefined =>
    [entry, saved]
      .map((from) => statusCheckEntries(from).filter((check) => check['context'] === context))
      .find((checks) => checks.length > 0);
  return withRuleParameter(
    entry,
    'required_status_checks',
    'required_status_checks',
    contexts.flatMap((context) => known(context) ?? [{ context }]),
  );
}

/** What GitHub would refuse in a ruleset that the profile's schema lets through. */
export function statusChecksProblem(entry: Entry): string | undefined {
  const checks = ruleOf(entry, 'required_status_checks');
  return checks !== undefined && statusChecks(entry).length === 0
    ? 'Name at least one status check that must pass.'
    : undefined;
}

export type DeploymentBranches = 'any' | 'protected' | 'chosen';

export function deploymentBranches(entry: Entry): DeploymentBranches | undefined {
  const policy = entry['deployment_branch_policy'];
  if (policy === null) {
    return 'any';
  }
  if (!isEntry(policy)) {
    return undefined;
  }
  return policy['custom_branch_policies'] === true ? 'chosen' : 'protected';
}

/**
 * The patterns belong to chosen branches and tags: they go with any other
 * choice, and come back as the file has them when it is chosen again.
 */
export function withDeploymentBranches(entry: Entry, choice: DeploymentBranches | undefined, saved?: Entry): Entry {
  const policy =
    choice === undefined
      ? undefined
      : choice === 'any'
        ? null
        : { protected_branches: choice === 'protected', custom_branch_policies: choice === 'chosen' };
  const next = withKey(entry, 'deployment_branch_policy', policy);
  if (choice !== 'chosen') {
    return withKey(next, 'branch_policies', undefined);
  }
  return entry['branch_policies'] === undefined ? withKey(next, 'branch_policies', saved?.['branch_policies']) : next;
}

/** A pattern with no type is a branch's. */
export function branchPolicies(entry: Entry, type: 'branch' | 'tag'): readonly string[] {
  return entries(entry['branch_policies'])
    .filter((policy) => (policy['type'] ?? 'branch') === type)
    .map((policy) => String(policy['name']));
}

/** A pattern the environment has, or had as saved, stays as the file writes it. */
export function withBranchPolicies(
  entry: Entry,
  type: 'branch' | 'tag',
  names: readonly string[],
  saved?: Entry,
): Entry {
  const all = entries(entry['branch_policies']);
  const known = [...all, ...entries(saved?.['branch_policies'])];
  const isType = (policy: Entry): boolean => (policy['type'] ?? 'branch') === type;
  const set = names.map(
    (name) =>
      known.find((policy) => isType(policy) && policy['name'] === name) ?? (type === 'tag' ? { name, type } : { name }),
  );
  const others = all.filter((policy) => !isType(policy));
  // Branches first, as GitHub lists them.
  return withKey(entry, 'branch_policies', type === 'branch' ? [...set, ...others] : [...others, ...set]);
}

/**
 * Why GitHub would refuse one of the environment's branch or tag patterns, by
 * the engine's own rule for a deployment pattern, with the pattern first.
 */
export function branchPolicyProblem(entry: Entry, type: 'branch' | 'tag'): string | undefined {
  const policies = entries(entry['branch_policies']);
  const found = entryValueProblems('environments', entry).find(({ path: [listName, index, key] }) => {
    const policy = typeof index === 'number' ? policies[index] : undefined;
    return listName === 'branch_policies' && key === 'name' && (policy?.['type'] ?? 'branch') === type;
  });
  if (found === undefined) {
    return undefined;
  }
  const [, index] = found.path;
  const name = typeof index === 'number' ? policies[index]?.['name'] : undefined;
  return typeof name === 'string' && name !== '' ? `${name}: ${lowercaseFirst(found.message)}` : found.message;
}

/** A string answer is why the text isn't a whole number from 0 up to `most`; an empty text leaves it to each repository. */
export function parseWholeNumberUpTo(
  typed: string,
  most: number,
  what: string,
): { readonly value: number | undefined } | string {
  const digits = typed.trim();
  if (digits === '') {
    return { value: undefined };
  }
  return /^\d+$/u.test(digits) && Number(digits) <= most
    ? { value: Number(digits) }
    : `${what} is a whole number, from 0 to ${most}.`;
}

export function hexColor(entry: Entry): string | undefined {
  const color = typeof entry['color'] === 'string' ? entry['color'].replace(/^#/u, '').toLowerCase() : '';
  return /^[0-9a-f]{6}$/u.test(color) ? color : undefined;
}

export function labelProblem(entry: Entry, others: readonly string[]): string | undefined {
  const name = typeof entry['name'] === 'string' ? entry['name'].trim().toLowerCase() : '';
  const olds = items(entry['renamed_from']).map(String);
  const lowered = olds.map((old) => old.toLowerCase());
  if (lowered.includes(name)) {
    return "Renamed from lists the label's own name.";
  }
  if (new Set(lowered).size !== lowered.length) {
    return 'Each old name can be listed once.';
  }
  const long = olds.find((old) => old.length > 50);
  if (long !== undefined) {
    return 'An old name can be at most 50 characters.';
  }
  const taken = olds.find((old) => others.includes(old.toLowerCase()));
  return taken === undefined ? undefined : `The profile has a label named ${taken}, so it can't be an old name.`;
}
