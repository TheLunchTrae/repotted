import type { Method } from '../github/client.js';
import { type ListSection, listSections, type WrittenListSection } from '../profiles/schema.js';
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
  ...listSections,
] as const;

export type Section = (typeof sections)[number];

export type SettingsSection = Exclude<Section, ListSection>;

interface ChangeEntry {
  /** An autolink's key prefix; any other entry's name. */
  readonly name: string;
  readonly branch_policy?: { readonly name: string; readonly type: 'branch' | 'tag' };
  readonly variable?: { readonly name: string };
  readonly secret?: { readonly name: string };
}

/** A list that is left out couldn't be read. */
interface EnvironmentContents {
  readonly variables?: readonly string[];
  readonly secrets?: readonly string[];
}

interface Write {
  readonly action: 'create' | 'update' | 'delete';
  readonly target: string;
  readonly fields: readonly FieldChange[];
  readonly request: Request;
}

export type Change =
  | (Write & {
      readonly section: ListSection;
      readonly entry: ChangeEntry;
      /** What goes with an environment that is deleted. */
      readonly also_deletes?: EnvironmentContents;
    })
  | (Write & { readonly section: SettingsSection; readonly entry?: never; readonly also_deletes?: never });

/** Whether the change is to the entry itself, rather than to a branch policy, variable or secret of an environment. */
export function changesWholeEntry({ entry }: Change): boolean {
  return (
    entry !== undefined &&
    entry.branch_policy === undefined &&
    entry.variable === undefined &&
    entry.secret === undefined
  );
}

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

/** For an entry that full ownership would delete, but whose name no request can hold. */
export function nameNotInPathWarning(section: WrittenListSection, name: string): Warning {
  return {
    section,
    key: name,
    cause: 'not_applicable',
    message: "GitHub's API has no address for this name, so delete it on GitHub",
  };
}

export interface SectionPlan {
  readonly changes: readonly Change[];
  readonly warnings: readonly Warning[];
}
