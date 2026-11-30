import type { Method } from '../github/client.js';
import type { FieldChange } from './match.js';

export interface Request {
  readonly method: Method;
  readonly path: string;
  readonly body?: unknown;
}

/** The base section order, adjusted for planned setting prerequisites. */
export const sections = [
  'repository',
  'merge',
  'security',
  'actions',
  'custom_properties',
  'pages',
  'autolinks',
  'actions_policies',
  'rulesets',
  'environments',
  'labels',
] as const;

export type Section = (typeof sections)[number];

export const listSections = [
  'autolinks',
  'actions_policies',
  'rulesets',
  'environments',
  'labels',
] as const satisfies readonly Section[];

export type ListSection = (typeof listSections)[number];
export type SettingsSection = Exclude<Section, ListSection>;

export function isListSection(section: Section): section is ListSection {
  return (listSections as readonly Section[]).includes(section);
}

interface ChangeEntry {
  /** An autolink's key prefix; any other entry's name. */
  readonly name: string;
  readonly branch_policy?: { readonly name: string; readonly type: 'branch' | 'tag' };
}

interface Write {
  readonly action: 'create' | 'update' | 'delete';
  readonly target: string;
  readonly fields: readonly FieldChange[];
  readonly request: Request;
}

export type Change =
  | (Write & { readonly section: ListSection; readonly entry: ChangeEntry })
  | (Write & { readonly section: SettingsSection; readonly entry?: never });

/** A change to the list entry that `name` targets. */
export function entryChange(
  section: ListSection,
  action: Write['action'],
  name: string,
  fields: readonly FieldChange[],
  request: Request,
): Change {
  return { section, action, target: name, entry: { name }, fields, request };
}

/**
 * `refused`: GitHub would not show it, as for want of a permission, a role or a
 * payment method on file. `unloadable`: a capture met something GitHub reports
 * that a profile cannot hold.
 */
export const skipCauses = ['refused', 'unavailable', 'not_applicable', 'unloadable'] as const;

export type SkipCause = (typeof skipCauses)[number];

export type RefusalRemedy =
  | { readonly kind: 'permission'; readonly permission: string }
  | { readonly kind: 'admin_role' }
  | { readonly kind: 'payment_method' };

/** A warning without a `cause` leaves nothing out of the plan or capture. */
export interface Warning {
  readonly section?: Section;
  readonly key?: string;
  readonly field?: string;
  readonly cause?: SkipCause;
  readonly remedy?: RefusalRemedy;
  readonly exclusion?: string;
  /** For `not_applicable`: the setting in the same section, and its values, that turn this one off. */
  readonly inactive_while?: { readonly key: string; readonly values: readonly unknown[] };
  readonly message: string;
}

export interface SectionPlan {
  readonly changes: readonly Change[];
  readonly warnings: readonly Warning[];
}
