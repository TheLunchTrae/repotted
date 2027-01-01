import { z } from 'zod';

import { repoPattern } from '../github/client.js';
import { listSections, profile, secretName, writtenListSection } from '../profiles/schema.js';
import { isRecord } from '../shared/records.js';
import { sections, skipCauses } from './change.js';
import { bodyChanges } from './match.js';
import { oneTimeChanges } from './one-time.js';
import { authoritativeSchema } from './ownership.js';
import type { Plan } from './plan.js';

const planSource = z.union([
  z.object({ profile: z.string().min(1) }),
  z.object({ text: z.string(), directory: z.string().min(1) }),
  z.object({ staged: z.string().min(1) }),
]);

// A saved plan's changes are never executed: apply plans again from `source`,
// or from `desired` without one, and only compares, so a hand-edited file
// cannot smuggle in a request Repotted would not make. It compares each change
// whole, and an object drops keys it doesn't name, so every member of a change
// must be named here.
const savedWrite = {
  action: z.enum(['create', 'update', 'delete']),
  target: z.string(),
  fields: z.array(z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() })),
  request: z.object({
    method: z.enum(['GET', 'PATCH', 'POST', 'PUT', 'DELETE']),
    path: z.string(),
    body: z.unknown().optional(),
  }),
};

const savedChange = z.union([
  z.object({
    section: writtenListSection,
    entry: z.object({
      name: z.string(),
      branch_policy: z.object({ name: z.string(), type: z.enum(['branch', 'tag']) }).exactOptional(),
      variable: z.object({ name: z.string() }).exactOptional(),
      secret: z.object({ name: z.string() }).exactOptional(),
    }),
    also_deletes: z
      .object({ variables: z.array(z.string()).exactOptional(), secrets: z.array(z.string()).exactOptional() })
      .exactOptional(),
    ...savedWrite,
  }),
  z.object({
    section: z.literal('secrets'),
    entry: z.object({ name: z.string() }),
    ...savedWrite,
    action: z.literal('delete'),
  }),
  z.object({ section: z.enum(sections).exclude(listSections), ...savedWrite }),
]);

const secretPlace = { name: secretName, environment: z.string().exactOptional() };

const savedPlan = z.object({
  source: planSource.optional(),
  authoritative: authoritativeSchema.exactOptional(),
  exclude: z.array(z.string()).exactOptional(),
  one_time: oneTimeChanges.exactOptional(),
  repository: z.string().regex(repoPattern),
  desired: profile,
  changes: z.array(savedChange),
  skipped: z.array(z.object({ section: z.enum(sections), target: z.string(), unset: z.literal(true).optional() })),
  secrets: z
    .array(
      z.discriminatedUnion('state', [
        z.object({ ...secretPlace, state: z.literal('missing') }),
        z.object({ ...secretPlace, state: z.literal('set'), updated_at: z.string() }),
      ]),
    )
    // A plan saved before profiles could name secrets lacks it.
    .default([]),
  warnings: z.array(
    z.object({
      section: z.enum(sections).exactOptional(),
      key: z.string().exactOptional(),
      field: z.string().exactOptional(),
      cause: z.enum(skipCauses).exactOptional(),
      remedy: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('permission'), permission: z.string() }),
          z.object({ kind: z.literal('admin_role') }),
          z.object({ kind: z.literal('payment_method') }),
        ])
        .exactOptional(),
      exclusion: z.string().exactOptional(),
      inactive_while: z.object({ key: z.string(), values: z.array(z.unknown()) }).exactOptional(),
      message: z.string(),
    }),
  ),
});

/** A plan saved before a new autolink, label or Pages site listed its fields has them only in its request. */
function withFieldsOfNewEntry<Saved extends z.infer<typeof savedChange>>(change: Saved): Saved {
  const { body } = change.request;
  if (change.action !== 'create' || change.fields.length > 0 || !isRecord(body)) {
    return change;
  }
  const { name: _name, key_prefix: _keyPrefix, ...settings } = body;
  return { ...change, fields: bodyChanges(settings, undefined) };
}

export function parsePlan(data: unknown): Plan {
  const plan = savedPlan.parse(data);
  return { ...plan, changes: plan.changes.map(withFieldsOfNewEntry) };
}
