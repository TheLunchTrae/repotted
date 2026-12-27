import { z } from 'zod';

import type { OwnerType } from '../profiles/owner.js';
import {
  type ListSection,
  listSectionEntries,
  writtenListSection,
  type WrittenListSection,
} from '../profiles/schema.js';
import { type Change, changesWholeEntry, type Section, type Warning } from './change.js';

export type AuthoritativeSection = WrittenListSection;
export const authoritativeSchema = z
  .array(writtenListSection)
  .refine(
    (sections) => new Set(sections).size === sections.length,
    'Each authoritative section can be named only once',
  );

export interface Ownership {
  readonly authoritative?: readonly AuthoritativeSection[];
  readonly exclude?: readonly string[];
}

export function owns(ownership: Ownership, section: Section): boolean {
  return (
    ownership.authoritative?.some((name) => name === section) === true && ownership.exclude?.includes(section) !== true
  );
}

function key(section: ListSection, name: string): string {
  return listSectionEntries[section].key(name);
}

export function excludedEntry(ownership: Ownership, section: ListSection, name: string): boolean {
  return (
    ownership.exclude?.some((excluded) => {
      const prefix = `${section}/`;
      return excluded.startsWith(prefix) && key(section, excluded.slice(prefix.length)) === key(section, name);
    }) === true
  );
}

export function pruneEntries<Entry>(
  section: AuthoritativeSection,
  ownership: Ownership,
  desired: readonly Entry[],
  liveNames: readonly string[],
  { nameOf, absent }: { nameOf: (entry: NoInfer<Entry>) => string; absent: (name: string) => NoInfer<Entry> },
  aliases: readonly string[] = [],
): readonly Entry[] {
  if (!owns(ownership, section)) {
    return desired;
  }
  if (new Set(liveNames.map((name) => key(section, name))).size !== liveNames.length) {
    throw new Error(`Cannot fully own ${section}: live entries have duplicate names, so their targets are ambiguous`);
  }
  const wanted = new Set([...desired.map(nameOf), ...aliases].map((name) => key(section, name)));
  return [...desired, ...liveNames.filter((name) => !wanted.has(key(section, name))).map(absent)].filter(
    (entry) => !excludedEntry(ownership, section, nameOf(entry)),
  );
}

/** `repositoryOwner` is undefined when GitHub doesn't say what owns the repository. */
export function ownershipWarnings(
  changes: readonly Change[],
  warnings: Warning[],
  ownership: Ownership,
  repositoryOwner: OwnerType | undefined,
): void {
  const blocked = warnings.find(
    (warning) =>
      warning.section !== undefined &&
      owns(ownership, warning.section) &&
      // Owning environments leaves their variables and secrets alone, so one whose own can't be read is still known.
      !(warning.section === 'environments' && ['variables', 'secrets'].includes(warning.field ?? '')) &&
      (warning.cause === 'refused' || warning.cause === 'unavailable'),
  );
  if (blocked !== undefined) {
    throw new Error(
      `Cannot fully own ${blocked.section}: ${blocked.message}. Nothing was planned. Restore complete read access or turn ownership off.`,
    );
  }
  // Only an organization's repository can inherit rulesets from above it.
  if (owns(ownership, 'rulesets') && repositoryOwner !== 'user') {
    warnings.push({
      section: 'rulesets',
      message:
        'Full ownership controls repository rulesets only. Inherited organization rulesets remain outside repository control.',
    });
  }
  for (const change of changes) {
    if (change.action !== 'delete' || !owns(ownership, change.section)) {
      continue;
    }
    if (change.section === 'environments' && changesWholeEntry(change)) {
      warnings.push({
        section: 'environments',
        key: change.entry.name,
        message: `Deleting environment "${change.entry.name}" also deletes its secrets and variables.`,
      });
    }
    if (change.section === 'labels') {
      warnings.push({
        section: 'labels',
        key: change.entry.name,
        message: `Deleting label "${change.entry.name}" removes it from issues and pull requests.`,
      });
    }
  }
}
