import { GitHubError } from '../github/client.js';
import { type Lock, permissionMissingFor } from '../github/permissions.js';
import { listSectionEntries, isListSection } from '../profiles/schema.js';
import { visibleText } from '../shared/visible-text.js';
import type { ApplyError } from './apply.js';
import type { Section, Warning } from './change.js';
import type { Plan, Skipped } from './plan.js';

function show(value: unknown): string {
  return value === undefined ? 'unset' : JSON.stringify(value);
}

const symbols = { create: '+', update: '~', delete: '-' } as const;

function describeTarget(section: Section, target: string): string {
  if (!isListSection(section)) {
    return target;
  }
  const quoted = section !== 'environments' && section !== 'autolinks';
  return `${listSectionEntries[section].noun} ${quoted ? `"${target}"` : target}`;
}

export function describeSkipped({ section, target, unset }: Skipped): string {
  const named = isListSection(section) ? describeTarget(section, target) : `${section}.${target}`;
  if (unset === true) {
    return visibleText(`${named} (stops managing it)`);
  }
  return section === 'pages' && target === 'absent' ? 'pages.absent (turns the Pages site off)' : visibleText(named);
}

export function describeWarning({ section, key, field, cause, message }: Warning): string {
  if (cause === undefined || section === undefined) {
    return visibleText(message);
  }
  const where =
    isListSection(section) && key !== undefined
      ? `${field === undefined ? '' : `${field} of `}${listSectionEntries[section].noun} "${key}"`
      : [section, key, field].filter((part) => part !== undefined).join('.');
  return visibleText(`Skipped ${where}: ${message}`);
}

/** Shells quote differently, so only a name that needs no quotes in any of them goes into a command. */
function needsNoQuotes(name: string): boolean {
  return /^[\w.][\w./-]*$/u.test(name);
}

/** Repotted never takes a secret's value, so the lines say how to set it with the GitHub CLI, which asks for it, or where it goes. */
function missingSecretLines({ repository, secrets }: Plan): string[] {
  const missing = secrets.filter(({ state }) => state === 'missing');
  return missing.length === 0
    ? []
    : [
        '  ? missing secrets, which Repotted leaves for you to set:',
        ...missing.map(({ name, environment }) => {
          const command = `gh secret set ${name} --repo ${repository}`;
          return environment === undefined
            ? `      ${command}`
            : needsNoQuotes(environment)
              ? `      ${command} --env ${environment}`
              : `      ${name} in the environment "${environment}"`;
        }),
      ];
}

export function formatPlan(plan: Plan, locks: readonly Lock[] = []): string {
  const lines = [
    ...((plan.authoritative?.length ?? 0) > 0
      ? [`Full ownership: ${plan.authoritative?.join(', ')}. Unlisted entries are removed.`]
      : []),
    plan.changes.length === 0
      ? `${plan.repository} matches the profile.`
      : `${plan.repository}: ${plan.changes.length} ${plan.changes.length === 1 ? 'change' : 'changes'}`,
  ];
  for (const [index, change] of plan.changes.entries()) {
    const lock = locks.find((item) => item.change === index);
    lines.push(
      `  ${symbols[change.action]} ${change.action} ${describeTarget(change.section, change.target)}${lock === undefined ? '' : ` (locked: ${lock.reason})`}`,
    );
    for (const field of change.fields) {
      lines.push(`      ${field.field}: ${show(field.from)} -> ${show(field.to)}`);
    }
    for (const list of ['variables', 'secrets'] as const) {
      const names = change.also_deletes?.[list] ?? [];
      if (names.length > 0) {
        lines.push(`      with its ${list}: ${names.join(', ')}`);
      }
    }
  }
  lines.push(...missingSecretLines(plan));
  for (const draft of plan.skipped) {
    lines.push(`  · skip draft ${describeSkipped(draft)}`);
  }
  for (const warning of plan.warnings) {
    lines.push(`  ! ${describeWarning(warning)}`);
  }
  return lines.map(visibleText).join('\n');
}

function missingPermission({ cause, failed }: ApplyError): string | undefined {
  return permissionMissingFor(cause, failed.request.method, failed.request.path);
}

/**
 * Only a `402`, `403` or `422` says something lasting about the repository, the
 * token or the App. A refusal for want of a permission names the permission;
 * any other gives GitHub's reason. Null for anything else, a rate limit
 * included.
 */
export function failureReason(error: ApplyError): string | null {
  const cause = error.cause;
  if (!(cause instanceof GitHubError) || ![402, 403, 422].includes(cause.status) || cause.rateLimited) {
    return null;
  }
  const permission = missingPermission(error);
  return permission === undefined ? cause.message : `Needs ${permission}`;
}

export function describeFailure(error: ApplyError): string {
  const cause = error.cause instanceof Error ? error.cause.message : String(error.cause);
  const permission = missingPermission(error);
  const lines = [
    `${error.message}: ${cause}`,
    ...(permission === undefined ? [] : [`That change needs the ${permission} permission.`]),
  ];
  if (error.applied.length > 0) {
    lines.push(
      'Already applied:',
      ...error.applied.map((change) => `  ${symbols[change.action]} ${change.action} ${change.target}`),
    );
  }
  lines.push('Nothing after the failed change was written. Plan again to see where the repository stands.');
  return lines.map(visibleText).join('\n');
}
