import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  ApplyError,
  applyPlan,
  describeFailure,
  describeWarning,
  captureProfile,
  captureDefinition,
  definitionKind,
  checkActionPatterns,
  createPlan,
  authoritativeSchema,
  describeActionCheck,
  describeFoundAction,
  findActions,
  formatPlan,
  type GitHub,
  isNetworkPath,
  lockChanges,
  parseProfile,
  parseRepo,
  type Plan,
  readAccess,
  resolveProfile,
  skippedDrafts,
  StalePlanError,
  stringifyProfile,
  visibleLines,
  visibleText,
  visibleYaml,
  withReadLimit,
} from '@repotted/core';
import { z } from 'zod';

export interface ServerOptions {
  readonly version: string;
  // Called on every tool call, so the server starts without a token and picks
  // up a refreshed one: user tokens expire, and refreshing one ends the old token.
  readonly github: () => Promise<GitHub>;
  readonly profileBaseDirectory: string;
  readonly readOnly: boolean;
}

function text(value: string, isError = false): CallToolResult {
  const content = [{ type: 'text' as const, text: visibleLines(value) }];
  return isError ? { content, isError } : { content };
}

async function attempt(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    return text(error instanceof Error ? error.message : String(error), true);
  }
}

const repository = z.string().describe('The repository as owner/name, for example octo-org/app');

const instructions = [
  'Repotted reads and changes GitHub repository settings, merge methods, Actions settings, security settings, custom properties, GitHub Pages, autolinks, Actions policies, rulesets, deployment environments, Actions variables and labels.',
  'capture describes a repository as a profile. plan compares a repository with a profile and lists the changes, without writing anything.',
  "A profile can list the names of Actions secrets. plan says which are set and which are missing. Repotted never takes a secret's value, so never put one in a profile or ask for one here; the user sets it with gh secret set.",
  'check_actions says what allowed action patterns match on GitHub, and find_actions searches GitHub for repositories with an action; both only read.',
  'apply makes the changes of one earlier plan, by its plan_id, and only if the repository has not changed since. Show the user the plan and get their agreement before calling apply.',
].join(' ');

// The apply tool takes nothing but the id of a plan this server made, so an
// agent can only apply changes that were shown as a plan first.
export async function createServer(options: ServerOptions): Promise<McpServer> {
  // The published package leaves the SDK to npm, so a static import would
  // load it, and its JSON Schema validator, for every command.
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: 'repotted', version: options.version }, { instructions });
  const plans = new Map<string, Plan>();

  server.registerTool(
    'capture',
    {
      title: 'Capture a repository',
      description: 'Reads a repository and returns a YAML profile that describes its current setup.',
      inputSchema: {
        repository,
        kind: definitionKind.optional().describe('Capture a reusable definition instead of a whole profile'),
        name: z
          .string()
          .min(1)
          .optional()
          .describe(
            'The GitHub name of the Actions policy, ruleset, environment, or variable to capture. Needed with kind.',
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ repository: repositoryName, kind, name }) =>
      attempt(async () => {
        if (kind === undefined && name !== undefined) {
          return text('name needs kind to select a reusable definition.', true);
        }
        const result =
          kind === undefined
            ? await captureProfile(await options.github(), parseRepo(repositoryName))
            : await captureDefinition(await options.github(), parseRepo(repositoryName), kind, name);
        const yaml = visibleYaml(stringifyProfile(result.profile));
        return text([yaml, ...result.warnings.map((warning) => `# ${describeWarning(warning)}`)].join('\n'));
      }),
  );

  server.registerTool(
    'plan',
    {
      title: 'Plan changes',
      description:
        'Compares a repository with a profile and lists the changes that would bring it in line. Writes nothing. Give the profile as YAML text or as a file path. Returns a plan_id for apply.',
      inputSchema: {
        repository,
        authoritative: authoritativeSchema
          .optional()
          .describe('Sections fully owned for this apply. Unlisted entries are deleted.'),
        profile: z.string().optional().describe('Profile YAML. References resolve from the server’s directory.'),
        profile_path: z
          .string()
          .refine((file) => !isNetworkPath(file), "profile_path can't be on a network share, so give a local path")
          .optional()
          .describe('Path to a profile file, relative to the server’s directory.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ repository: name, profile, profile_path: profilePath, authoritative }) =>
      attempt(async () => {
        if ((profile === undefined) === (profilePath === undefined)) {
          return text('Give exactly one of profile or profile_path.', true);
        }
        const desired =
          profilePath === undefined
            ? await parseProfile(profile ?? '', options.profileBaseDirectory)
            : await resolveProfile(path.resolve(options.profileBaseDirectory, profilePath));
        const github = await options.github();
        const repo = parseRepo(name);
        const plan: Plan = {
          ...(await createPlan(github, repo, desired.profile, skippedDrafts(desired.drafts), {
            ...(authoritative === undefined ? {} : { authoritative }),
          })),
          source:
            profilePath === undefined
              ? { text: profile ?? '', directory: options.profileBaseDirectory }
              : { profile: path.resolve(options.profileBaseDirectory, profilePath) },
        };
        const secrets = plan.secrets.length === 0 ? '' : `\n\nsecrets: ${JSON.stringify(plan.secrets)}`;
        if (plan.changes.length === 0) {
          return text(`${formatPlan(plan)}${secrets}`);
        }
        const locks = lockChanges(await readAccess(github, repo), plan.changes);
        const id = randomUUID();
        plans.set(id, plan);
        return text(`${formatPlan(plan, locks)}${secrets}\n\nplan_id: ${id}`);
      }),
  );

  server.registerTool(
    'check_actions',
    {
      title: 'Check allowed action patterns',
      description:
        'Checks each allowed action pattern, an entry of actions.selected_actions.patterns_allowed such as octo-org/* or actions/checkout@v6, against GitHub: whether it is a pattern, and whether the owner, repository, tag, branch or commit, and path it names exist. Writes nothing.',
      inputSchema: { patterns: z.array(z.string()).min(1).describe('The patterns to check') },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ patterns }) =>
      attempt(async () =>
        text(
          (await checkActionPatterns(await options.github(), patterns))
            .map((check) => visibleText(describeActionCheck(check)))
            .join('\n'),
        ),
      ),
  );

  server.registerTool(
    'find_actions',
    {
      title: 'Find actions',
      description:
        'Searches GitHub for repositories, most starred first, and says which have an action file at the top. GitHub has no search of Marketplace actions, so a result may not be an action. Writes nothing.',
      inputSchema: { query: z.string().min(1).describe('The words to search for, such as setup node') },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query }) =>
      attempt(async () => {
        const found = await findActions(await options.github(), query);
        return text(
          found.length === 0
            ? 'GitHub found no repositories.'
            : found.map((action) => visibleText(describeFoundAction(action))).join('\n'),
        );
      }),
  );

  if (!options.readOnly) {
    server.registerTool(
      'apply',
      {
        title: 'Apply a plan',
        description:
          'Makes the changes of a plan from the plan tool, by its plan_id. The repository is checked again first; if it changed since the plan, nothing is written and you must plan again. Get the user’s agreement to the plan before calling this.',
        inputSchema: { plan_id: z.string().describe('The plan_id that the plan tool returned') },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      },
      ({ plan_id: id }) =>
        attempt(async () => {
          if (!plans.has(id)) {
            return text('No plan has that plan_id. Call plan first.', true);
          }
          // The client comes first, so a failed sign-in keeps the plan.
          const github = await options.github();
          const plan = plans.get(id);
          if (plan === undefined) {
            return text('No plan has that plan_id. Call plan first.', true);
          }
          // Taken before the next await, so two calls with one id cannot both apply it.
          plans.delete(id);
          try {
            const applied = await withReadLimit(github, 1, (limited) => applyPlan(limited, plan));
            return text(
              `Applied ${applied.length} ${applied.length === 1 ? 'change' : 'changes'} to ${plan.repository}.`,
            );
          } catch (error) {
            if (error instanceof StalePlanError) {
              return text(`${error.message}\n\nCurrent plan:\n${formatPlan(error.current)}`, true);
            }
            if (error instanceof ApplyError) {
              return text(describeFailure(error), true);
            }
            throw error;
          }
        }),
    );
  }

  return server;
}
