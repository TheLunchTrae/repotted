import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  addToBatch,
  applyBatch,
  ApplyError,
  applyPlan,
  type Batch,
  type AuthoritativeSection,
  batchMemberFile,
  chosenMembers,
  type BatchPlan,
  createBatch,
  discardBatch,
  discardBatchMember,
  editEverywhere,
  isBatchPlan,
  isUnfinished,
  leaveOut,
  type MemberResult,
  parseBatchPlan,
  planBatch,
  readBatch,
  captureProfile,
  captureDefinition,
  type DefinitionKind,
  definitionKind,
  checkActionPatterns,
  createGitHub,
  createPlan,
  currentUser,
  describeActionCheck,
  describeFailure,
  errorInCauseChain,
  describeFoundAction,
  describeSkipped,
  describeWarning,
  changeOwnerType,
  editProfile,
  previewProfile,
  failureReason,
  findActions,
  type EntryEdit,
  formatPlan,
  type GitHub,
  GitHubError,
  OwnerMismatchError,
  type OwnerType,
  ownerTypes,
  type Plan,
  listProfiles,
  listRepositories,
  lockChanges,
  parsePlan,
  parseRepo,
  permissionsInProse,
  type ProfileEdit,
  profileFileJsonSchema,
  readAccess,
  resolveProfile,
  skippedDrafts,
  StalePlanError,
  createStagedApply,
  authoritativeSchema,
  discardStagedApply,
  editStagedApply,
  planStagedApply,
  resolveStagedApply,
  saveStagedEdits,
  type StagedApply,
  type StagedEdit,
  type StagedPlan,
  problemsOnLines,
  stringifyProfile,
  syncFolder,
  visibleLines,
  visibleText,
  visibleYaml,
} from '@repotted/core';
import { z } from 'zod';

import {
  definedTokenVariables,
  endWithFullStop,
  enterCode,
  installUrl,
  NotSignedInError,
  type SignIn,
  tokenOrSignIn,
  usesRepottedApp,
} from './auth/sign-in.js';

export interface Io {
  readonly version: string;
  readonly env: NodeJS.ProcessEnv;
  github(): Promise<GitHub>;
  out(text: string): void;
  err(text: string): void;
  readonly interactive: boolean;
  confirm(question: string): Promise<boolean>;
  signIn(): Promise<SignIn>;
  /** Resolves to whether there was a stored sign-in to remove. */
  signOut(): Promise<boolean>;
}

const usage = `Usage: repotted <command> [options]

Commands:
  capture <owner/repo> [--output file]          Write the repository's setup as a YAML profile
          [--kind actions-policy|ruleset|environment|variable --name target]
                                                Capture one reusable definition instead, by its name on GitHub
  plan <owner/repo> --profile file [--out file]  Show the changes a profile needs; --out saves the plan;
       [--authoritative section]...              --authoritative deletes what the section holds and the
                                                 profile doesn't
  plan [owner/repo] --staged file [--out file]   Show the changes a staged apply needs, or each repository
                                                 of a batch, when file is a batch folder
  apply <plan.json> [--yes]                      Apply a saved plan if the repository has not changed; a
        [--only owner/repo] [--stop-on-failure]  batch's plan, one repository at a time
  profiles <folder>                              List the profiles in a folder and its subfolders
  sync <folder> [--repository owner/repo]        Sync a folder of profiles with a GitHub repository
       [--path folder] [--prefer local|remote]   (or a folder in it); --prefer settles files changed on both,
       [--only file] [--message text]            or only the files --only names
  profile <file> [--set key=json] [--unset key]  Show a profile with what it references; edit its settings
          [--ruleset json] [--drop-ruleset name]  and its rulesets, environments, variables and
          [--environment json] [--drop-environment name]  labels; drafts.<section>.<key> keys
          [--variable json] [--drop-variable name]  and "draft": true entries are drafts
          [--label json] [--drop-label name]
          [--drop-draft-ruleset name] [--drop-draft-environment name] [--drop-draft-variable name]
          [--drop-draft-label name]
          [--preview]                             --preview shows what applies before and after the edits,
                                                 and saves nothing
  profile <file> --owner-type user|organization|any  Change who the profile is for; what that owner
                                                 doesn't have is no longer managed
  stage <file> --new owner/repo [--profile file]... Start a staged apply: one-off edits for one apply, over
                                                 profiles applied in order (later ones override earlier
                                                 ones) or over the repository as it is
  stage <file> [--set key=json] [--unset key]    Show a staged apply resolved; edit it as profile does, and
        [--exclude key] [--include key]          exclude values of its profile, as repository.has_wiki or
        [--authoritative section]... [--partial]  rulesets/Main; own sections in full, or none with --partial;
        [--save-to-profile] [--discard]          save its edits to its profile; or remove it
  stage <folder> --batch --new owner/repo ...    Start a batch: a staged apply for each repository, all from
        [--profile file]... [--join file]        the same profiles; --join adds a staged apply as it is
        [--staged-dir folder]                    (new ones go in folder/<owner>/<name>.yaml)
  stage <folder> [--new owner/repo] [--join file]  Add to a batch; leave a repository out of it or put it
        [--leave-out owner/repo] [--put-back owner/repo]  back; edit one with --repo and the options above;
        [--repo owner/repo] [--exclude key --everywhere]  exclude a value from all; or --discard the batch
  schema                                         Print the JSON Schema of a profile file, for editors
  mcp [--read-only]                              Run the MCP server over stdio
  repos                                          List the repositories Repotted can manage
  check-actions <pattern>...                     Check what each allowed action pattern matches on GitHub
  find-actions <words>...                        Search GitHub for repositories with an action to allow
  status                                         Show which GitHub account Repotted signs in as
  login                                          Sign in with the Repotted GitHub App
  logout                                         Remove the sign-in from the OS keychain

The GitHub token comes from GITHUB_TOKEN or GH_TOKEN, then repotted login, then
the GitHub CLI (gh auth token).

Options:
  --json         Print JSON for programs; see https://docs.repotted.dev/json-output
  -h, --help     Show this help
  -v, --version  Show the version

-o, -p, -y, and -m are short for --output, --profile, --yes, and --message.`;

class UsageError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const alternatives = new Intl.ListFormat('en', { type: 'disjunction' });

function repositoryNamed(value: string): ReturnType<typeof parseRepo> {
  try {
    return parseRepo(value);
  } catch (error) {
    throw new UsageError(messageOf(error));
  }
}

function sectionsNamed(values: readonly string[]): AuthoritativeSection[] {
  const sections = authoritativeSchema.safeParse(values);
  if (!sections.success) {
    const known = alternatives.format(authoritativeSchema.element.options);
    throw new UsageError(`--authoritative is ${known}, each given once at most`);
  }
  return sections.data;
}

function only(positionals: string[], label: string): string {
  const [value, ...rest] = positionals;
  if (value === undefined || rest.length > 0) {
    throw new UsageError(`Expected one ${label}.`);
  }
  return value;
}

/** One line, which nothing that is named in it can end early. */
function printLine(io: Io, line: string): void {
  io.out(`${visibleText(line)}\n`);
}

/** As `printLine`, for what a program that reads the output shouldn't get. */
function sayLine(io: Io, line: string): void {
  io.err(`${visibleText(line)}\n`);
}

function json(io: Io, value: unknown): void {
  printLine(io, JSON.stringify(value));
}

function docsLink(error: unknown): string {
  const documentationUrl = errorInCauseChain(error, GitHubError)?.documentationUrl;
  return documentationUrl === undefined ? '' : `See ${visibleText(documentationUrl)}\n`;
}

function warn(io: Io, lines: readonly string[]): void {
  for (const line of lines) {
    sayLine(io, `warning: ${line}`);
  }
}

function definitionKindNamed(value: string): DefinitionKind {
  const kind = definitionKind.safeParse(value);
  if (!kind.success) {
    throw new UsageError(`--kind is ${alternatives.format(definitionKind.options)}`);
  }
  return kind.data;
}

async function capture(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      json: { type: 'boolean' },
      kind: { type: 'string' },
      name: { type: 'string' },
    },
  });
  const repo = repositoryNamed(only(positionals, 'repository'));
  const kind = values.kind === undefined ? undefined : definitionKindNamed(values.kind);
  if (kind === undefined && values.name !== undefined) {
    throw new UsageError('--name needs --kind to select a reusable definition.');
  }
  if (kind !== undefined && (values.name ?? '').trim() === '') {
    throw new UsageError('--kind needs --name, the name on GitHub of what to capture.');
  }
  const captured =
    kind === undefined
      ? await captureProfile(await io.github(), repo)
      : await captureDefinition(await io.github(), repo, kind, values.name);
  const yaml = visibleYaml(stringifyProfile(captured.profile));
  if (values.output !== undefined) {
    await writeFile(values.output, yaml);
  }
  if (values.json === true) {
    json(io, { repository: `${repo.owner}/${repo.name}`, profile: captured.profile, warnings: captured.warnings });
    return 0;
  }
  if (values.output === undefined) {
    io.out(yaml);
  } else {
    sayLine(io, `Wrote ${values.output}`);
  }
  warn(io, captured.warnings.map(describeWarning));
  return 0;
}

async function isFolder(target: string): Promise<boolean> {
  return stat(target).then(
    (found) => found.isDirectory(),
    () => false,
  );
}

async function planBatchCommand(io: Io, folder: string, out: string | undefined, asJson: boolean): Promise<number> {
  const result: BatchPlan = await planBatch(await io.github(), folder);
  // The saved plan is the whole document, so apply can end each staged apply it finishes.
  if (out !== undefined) {
    await writeFile(out, `${JSON.stringify(result, null, 2)}\n`);
  }
  const exitCode = result.failures.length > 0 ? 1 : 0;
  if (asJson) {
    json(io, result);
    return exitCode;
  }
  io.out(`${result.plans.map((member) => formatPlan(member, member.locks)).join('\n\n')}\n`);
  for (const { repository, error } of result.failures) {
    io.err(`${repository} could not be planned: ${error.message}\n`);
  }
  if (result.left_out.length > 0) {
    sayLine(io, `Left out of the batch: ${result.left_out.map((member) => member.repository).join(', ')}`);
  }
  if (out !== undefined) {
    sayLine(io, `Saved the plans to ${out}. Apply them with: repotted apply ${out}`);
  }
  return exitCode;
}

function plural(count: number, noun: string, nouns = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : nouns}`;
}

function describeMemberResult(result: MemberResult): string {
  switch (result.status) {
    case 'applied':
      return `applied ${plural(result.applied.length, 'change')}.${result.ended ? '' : ' Its staged apply stays, since it changed after the review or left the batch.'}`;
    case 'in_line':
      return 'already matches the profile.';
    case 'locked':
      return `not applied: ${plural(result.locks.length, 'change')} locked (${visibleText(result.locks[0]?.reason ?? 'locked')}).`;
    case 'left_out':
      return 'not applied: the batch no longer holds it as reviewed, since it was left out or taken out, or the batch ended.';
    case 'changed':
      return 'not applied: its staged apply changed after the review. Plan the batch again to review it.';
    case 'stopped':
      return 'not applied, since an earlier repository failed.';
    case 'stale':
      return `${result.message}\n\nThe repository now needs:\n${formatPlan(result.current)}`;
    case 'apply_failed':
      return `${result.message}\n${docsLink(result.cause)}`;
    case 'failed':
      return result.error.message;
  }
}

function rateLimitMark(error: unknown): { readonly rate_limited?: true } {
  return errorInCauseChain(error, GitHubError)?.rateLimited === true ? { rate_limited: true } : {};
}

function memberResultJsonDocument(result: MemberResult): unknown {
  if (result.status !== 'apply_failed') {
    return result;
  }
  // An apply failure's cause says no more than its message, but for a rate limit.
  const { cause, ...rest } = result;
  return { ...rest, ...rateLimitMark(cause) };
}

interface BatchApplyFlags {
  readonly yes: boolean;
  readonly only: readonly string[] | undefined;
  readonly stopOnFailure: boolean;
  readonly json: boolean;
}

async function applyBatchCommand(
  io: Io,
  reviewed: ReturnType<typeof parseBatchPlan>,
  flags: BatchApplyFlags,
): Promise<number> {
  // Checked before anything prints, so a name the plan lacks stops the run at once.
  const chosen = chosenMembers(reviewed, flags.only);
  if (!flags.json) {
    io.out(`${chosen.map((member) => formatPlan(member.plan, member.locks)).join('\n\n')}\n`);
  }
  const changes = chosen
    .filter((member) => member.locks.length === 0)
    .reduce((sum, member) => sum + member.plan.changes.length, 0);
  if (changes > 0 && !flags.yes) {
    if (!io.interactive) {
      throw new UsageError('apply asks before it writes. Run it in a terminal, or pass --yes.');
    }
    const repositories = chosen.filter((member) => member.locks.length === 0 && member.plan.changes.length > 0);
    if (
      !(await io.confirm(
        `Apply ${plural(changes, 'change')} to ${plural(repositories.length, 'repository', 'repositories')}, one at a time? [y/N] `,
      ))
    ) {
      sayLine(io, 'Nothing applied.');
      return 1;
    }
  }
  const results = await applyBatch(await io.github(), reviewed, {
    ...(flags.only === undefined ? {} : { only: flags.only }),
    stopOnFailure: flags.stopOnFailure,
    ...(flags.json
      ? {}
      : { onResult: (result: MemberResult) => io.err(`${result.repository}: ${describeMemberResult(result)}\n`) }),
  });
  const unfinished = results.filter(isUnfinished);
  if (flags.json) {
    json(io, { batch: reviewed.batch, results: results.map(memberResultJsonDocument) });
  } else if (unfinished.length > 0) {
    sayLine(
      io,
      `${plural(unfinished.length, 'repository', 'repositories')} did not finish. Review what is left with: repotted plan --staged ${reviewed.batch}`,
    );
  }
  return unfinished.length > 0 ? 1 : 0;
}

async function plan(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      profile: { type: 'string', short: 'p', multiple: true },
      staged: { type: 'string' },
      authoritative: { type: 'string', multiple: true },
      out: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const [profileFile, ...otherProfiles] = values.profile ?? [];
  if (otherProfiles.length > 0) {
    throw new UsageError('plan takes one --profile. To apply several together, give them to stage, then plan that.');
  }
  if (values.staged !== undefined && values.authoritative !== undefined) {
    throw new UsageError('Set ownership on the staged apply with stage --authoritative, then plan it.');
  }
  if (values.staged !== undefined && (await isFolder(values.staged))) {
    if (profileFile !== undefined || positionals.length > 0) {
      throw new UsageError('plan --staged <folder> plans each repository of a batch, so it takes no other.');
    }
    return planBatchCommand(io, values.staged, values.out, values.json === true);
  }
  let repo: ReturnType<typeof parseRepo>;
  let result: Plan;
  let stagedPlan: StagedPlan | undefined;
  let github: GitHub;
  if (values.staged === undefined) {
    repo = repositoryNamed(only(positionals, 'repository'));
    if (profileFile === undefined) {
      throw new UsageError('plan needs --profile or --staged.');
    }
    const authoritative = values.authoritative === undefined ? undefined : sectionsNamed(values.authoritative);
    const desired = await resolveProfile(profileFile);
    github = await io.github();
    result = {
      ...(await createPlan(github, repo, desired.profile, skippedDrafts(desired.drafts), {
        ...(authoritative === undefined ? {} : { authoritative }),
      })),
      source: { profile: path.resolve(profileFile) },
    };
  } else {
    if (profileFile !== undefined) {
      throw new UsageError('plan takes --profile or --staged, not both.');
    }
    if (positionals.length > 1) {
      throw new UsageError('Expected at most one repository.');
    }
    const [named] = positionals;
    const file = values.staged;
    github = await io.github();
    // Checked on the plan's own read of the file, before GitHub is read.
    stagedPlan = await planStagedApply(github, file, ({ repository }) => {
      if (named !== undefined && named.toLowerCase() !== repository.toLowerCase()) {
        throw new UsageError(`${file} applies to ${repository}, not ${named}.`);
      }
    });
    repo = parseRepo(stagedPlan.staged.repository);
    result = stagedPlan.plan;
  }
  // Apply checks neither: GitHub decides at the write.
  const access = await readAccess(github, repo);
  const locks = lockChanges(access, result.changes);
  const document = { ...result, access, locks };
  if (values.out !== undefined) {
    await writeFile(values.out, `${JSON.stringify(document, null, 2)}\n`);
  }
  if (values.json === true) {
    json(
      io,
      stagedPlan === undefined
        ? document
        : {
            ...document,
            staged: {
              file: stagedPlan.staged.file,
              repository: stagedPlan.staged.repository,
              profiles: stagedPlan.staged.profiles,
              exclude: stagedPlan.staged.exclude,
            },
            exclusions: stagedPlan.exclusions,
            overridden: stagedPlan.overridden,
          },
    );
    return 0;
  }
  io.out(`${formatPlan(result, locks)}\n`);
  if (values.out !== undefined) {
    sayLine(io, `Saved the plan to ${values.out}. Apply it with: repotted apply ${values.out}`);
  }
  return 0;
}

function readAsPlan<Read>(file: string, read: () => Read): Read {
  try {
    return read();
  } catch (error) {
    const problem = error instanceof z.ZodError ? problemsOnLines(error) : messageOf(error);
    throw new Error(
      `${file} is not a plan this version of Repotted can apply. Plan again with repotted plan --out.\n${problem}`,
      { cause: error },
    );
  }
}

async function apply(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      yes: { type: 'boolean', short: 'y' },
      only: { type: 'string', multiple: true },
      'stop-on-failure': { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const file = only(positionals, 'plan file');
  // A program has no terminal to confirm in; the reviewed plan is its confirmation.
  if (values.json === true && values.yes !== true) {
    throw new UsageError('apply --json needs --yes.');
  }
  const text = await readFile(file, 'utf8');
  const data = readAsPlan(file, (): unknown => JSON.parse(text));
  if (isBatchPlan(data)) {
    const reviewed = readAsPlan(file, () => parseBatchPlan(data));
    return applyBatchCommand(io, reviewed, {
      yes: values.yes === true,
      only: values.only,
      stopOnFailure: values['stop-on-failure'] === true,
      json: values.json === true,
    });
  }
  if (values.only !== undefined || values['stop-on-failure'] === true) {
    throw new UsageError('--only and --stop-on-failure are for a batch plan, which lists several repositories.');
  }
  const reviewed = readAsPlan(file, () => parsePlan(data));
  if (values.json !== true) {
    io.out(`${formatPlan(reviewed)}\n`);
  }
  if (reviewed.changes.length === 0) {
    if (values.json === true) {
      json(io, { repository: reviewed.repository, applied: [] });
    }
    return 0;
  }
  if (values.yes !== true) {
    if (!io.interactive) {
      throw new UsageError('apply asks before it writes. Run it in a terminal, or pass --yes.');
    }
    if (!(await io.confirm(`Apply ${plural(reviewed.changes.length, 'change')} to ${reviewed.repository}? [y/N] `))) {
      sayLine(io, 'Nothing applied.');
      return 1;
    }
  }
  try {
    const applied = await applyPlan(await io.github(), reviewed);
    if (values.json === true) {
      json(io, { repository: reviewed.repository, applied });
    } else {
      printLine(io, `Applied ${applied.length} ${applied.length === 1 ? 'change' : 'changes'}.`);
    }
    return 0;
  } catch (error) {
    if (error instanceof StalePlanError) {
      if (values.json === true) {
        json(io, { error: { kind: 'stale_plan', message: error.message, current: error.current } });
      } else {
        io.err(`${error.message}\n\nThe repository now needs:\n${formatPlan(error.current)}\n`);
      }
      return 1;
    }
    if (error instanceof ApplyError) {
      if (values.json === true) {
        json(io, {
          error: {
            kind: 'apply_failed',
            message: describeFailure(error),
            applied: error.applied,
            failed: error.failed,
            reason: failureReason(error),
            ...rateLimitMark(error),
          },
        });
      } else {
        io.err(`${describeFailure(error)}\n${docsLink(error.cause)}`);
      }
      return 1;
    }
    throw error;
  }
}

async function profiles(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' } } });
  const folder = only(positionals, 'folder');
  const listings = await listProfiles(folder);
  if (values.json === true) {
    json(io, { profiles: listings });
    return 0;
  }
  const label = (listing: (typeof listings)[number]): string =>
    listing.folder === '' ? listing.name : `${listing.folder}/${listing.name}`;
  for (const listing of listings) {
    const notes = [
      listing.owner_type === null ? '' : `for ${listing.owner_type === 'user' ? 'personal accounts' : 'organizations'}`,
      listing.problem === null ? '' : 'invalid',
    ].filter(Boolean);
    printLine(io, `${label(listing)}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);
  }
  for (const listing of listings) {
    if (listing.problem !== null) {
      io.err(`${listing.problem}\n`);
    }
  }
  return 0;
}

async function sync(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      repository: { type: 'string' },
      path: { type: 'string' },
      prefer: { type: 'string' },
      only: { type: 'string', multiple: true },
      message: { type: 'string', short: 'm' },
      json: { type: 'boolean' },
    },
  });
  const folder = only(positionals, 'folder');
  const prefer = values.prefer;
  if (prefer !== undefined && prefer !== 'local' && prefer !== 'remote') {
    throw new UsageError(`--prefer takes local or remote: ${prefer}`);
  }
  if (values.only !== undefined && prefer === undefined) {
    throw new UsageError('--only names the files that --prefer settles, so it needs --prefer.');
  }
  if (values.repository !== undefined) {
    repositoryNamed(values.repository);
  }
  const result = await syncFolder(await io.github(), folder, {
    ...(values.repository === undefined ? {} : { repository: values.repository }),
    ...(values.path === undefined ? {} : { path: values.path }),
    ...(prefer === undefined ? {} : { prefer }),
    ...(values.only === undefined ? {} : { only: values.only }),
    ...(values.message === undefined ? {} : { message: values.message }),
  });
  const exitCode = result.conflicts.length > 0 || result.refused.length > 0 ? 1 : 0;
  if (values.json === true) {
    json(io, result);
    return exitCode;
  }
  const where = result.path === '' ? result.repository : `${result.repository}/${result.path}`;
  printLine(
    io,
    `Synced ${folder} with ${where} (${result.branch}): ${result.pulled.length} pulled, ${result.pushed.length} pushed.`,
  );
  for (const file of result.conflicts) {
    sayLine(io, `${file} changed here and on GitHub. Keep one with --prefer local or --prefer remote.`);
  }
  for (const { reason } of result.refused) {
    sayLine(io, `${reason}.`);
  }
  return exitCode;
}

function parseSettingEdit(argument: string, unset: boolean): ProfileEdit {
  if (unset) {
    return { path: argument.split('.'), value: undefined };
  }
  const separator = argument.indexOf('=');
  if (separator === -1) {
    throw new UsageError(`--set takes key=value, as in repository.has_wiki=false`);
  }
  const text = argument.slice(separator + 1);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // A bare word, such as selected, is a string.
    value = text;
  }
  return { path: argument.slice(0, separator).split('.'), value };
}

function parseEntryEdit(list: EntryEdit['list'], text: string): EntryEdit {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  const entry = z.looseObject({ name: z.string().min(1) }).safeParse(value);
  if (!entry.success) {
    throw new UsageError(`--${list.slice(0, -1)} takes a JSON object with a name, as in {"name":"Main"}`);
  }
  return { list, name: entry.data.name, draft: entry.data['draft'] === true, entry: entry.data };
}

const entryOptions = ['ruleset', 'environment', 'variable', 'label'] as const;

const drops: Readonly<Record<string, Pick<EntryEdit, 'list' | 'draft'>>> = {
  'drop-ruleset': { list: 'rulesets', draft: false },
  'drop-environment': { list: 'environments', draft: false },
  'drop-draft-ruleset': { list: 'rulesets', draft: true },
  'drop-draft-environment': { list: 'environments', draft: true },
  'drop-variable': { list: 'variables', draft: false },
  'drop-draft-variable': { list: 'variables', draft: true },
  'drop-label': { list: 'labels', draft: false },
  'drop-draft-label': { list: 'labels', draft: true },
};

// A write right after a drop from the same list renames the dropped entry, so
// dropping a draft and writing its entry without `"draft": true` finishes the
// draft in place.
function profileEdits(tokens: readonly { kind: string; name?: string; value?: string | undefined }[]): ProfileEdit[] {
  const edits: ProfileEdit[] = [];
  for (const token of tokens) {
    const value = token.value ?? '';
    const previous = edits.at(-1);
    if (token.kind !== 'option' || token.name === undefined) {
      continue;
    }
    const drop = drops[token.name];
    const written = entryOptions.find((option) => option === token.name);
    if (token.name === 'set' || token.name === 'unset') {
      edits.push(parseSettingEdit(value, token.name === 'unset'));
    } else if (drop !== undefined) {
      edits.push({ ...drop, name: value, entry: undefined });
    } else if (written !== undefined) {
      const edit = parseEntryEdit(`${written}s`, value);
      if (previous !== undefined && 'list' in previous && previous.list === edit.list && previous.entry === undefined) {
        edits[edits.length - 1] = { ...edit, name: previous.name, draft: previous.draft === true };
      } else {
        edits.push(edit);
      }
    }
  }
  return edits;
}

function parseOwnerType(value: string): OwnerType | undefined {
  if (value === 'any') {
    return undefined;
  }
  const found = ownerTypes.find((type) => type === value);
  if (found === undefined) {
    throw new UsageError('--owner-type is user, organization or any');
  }
  return found;
}

async function profile(io: Io, args: string[]): Promise<number> {
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      set: { type: 'string', multiple: true },
      unset: { type: 'string', multiple: true },
      ruleset: { type: 'string', multiple: true },
      'drop-ruleset': { type: 'string', multiple: true },
      environment: { type: 'string', multiple: true },
      'drop-environment': { type: 'string', multiple: true },
      'drop-draft-ruleset': { type: 'string', multiple: true },
      'drop-draft-environment': { type: 'string', multiple: true },
      variable: { type: 'string', multiple: true },
      'drop-variable': { type: 'string', multiple: true },
      'drop-draft-variable': { type: 'string', multiple: true },
      label: { type: 'string', multiple: true },
      'drop-label': { type: 'string', multiple: true },
      'drop-draft-label': { type: 'string', multiple: true },
      preview: { type: 'boolean' },
      'owner-type': { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const file = only(positionals, 'profile file');
  const edits = profileEdits(tokens);
  const owner = values['owner-type'];
  if (owner !== undefined && edits.length > 0) {
    throw new UsageError('--owner-type changes a profile on its own; make other edits in another run');
  }
  if (owner !== undefined && values.preview === true) {
    throw new UsageError('--owner-type saves at once, so --preview does not take it');
  }
  if (values.preview === true) {
    const { before, after } = await previewProfile(file, edits);
    const texts = { before: stringifyProfile(before.profile), after: stringifyProfile(after.profile) };
    if (values.json === true) {
      json(io, texts);
    } else {
      io.out(visibleYaml(texts.after));
      sayLine(io, `Preview only: ${file} is not saved`);
    }
    return 0;
  }
  const resolved =
    owner !== undefined
      ? await changeOwnerType(file, parseOwnerType(owner))
      : edits.length === 0
        ? await resolveProfile(file)
        : await editProfile(file, edits);
  if (values.json === true) {
    json(io, resolved);
    return 0;
  }
  io.out(visibleYaml(stringifyProfile(resolved.profile)));
  if (owner !== undefined || edits.length > 0) {
    sayLine(io, `Saved ${file}`);
  }
  const drafts = skippedDrafts(resolved.drafts);
  if (drafts.length > 0) {
    sayLine(io, `Drafts, left out of plans: ${drafts.map(describeSkipped).join(', ')}`);
  }
  warn(io, resolved.warnings);
  return 0;
}

function startsFrom(profiles: readonly string[], nothing: string): string {
  return `from ${profiles.length === 0 ? nothing : profiles.join(', then ')}`;
}

interface StageOptions {
  readonly new?: string | undefined;
  readonly profiles: readonly string[];
  readonly saveToProfile: boolean;
  readonly discard: boolean;
  readonly json: boolean;
}

async function stageFile(io: Io, file: string, options: StageOptions, edits: readonly StagedEdit[]): Promise<number> {
  if (options.profiles.length > 0 && options.new === undefined) {
    throw new UsageError('--profile names what a new staged apply starts from, so it needs --new.');
  }
  if (options.discard) {
    if (options.new !== undefined || edits.length > 0 || options.saveToProfile) {
      throw new UsageError('--discard removes the staged apply, so it takes no other option.');
    }
    await discardStagedApply(file);
    if (options.json) {
      json(io, { discarded: path.resolve(file) });
    } else {
      sayLine(io, `Removed ${file}`);
    }
    return 0;
  }
  // Each step returns the staged apply as it leaves it, so the file is read again only when nothing else read it.
  let result: StagedApply | undefined =
    options.new === undefined ? undefined : await createStagedApply(file, options.new, options.profiles);
  try {
    if (edits.length > 0) {
      result = await editStagedApply(file, edits);
    }
    if (options.saveToProfile) {
      result = await saveStagedEdits(file);
    }
  } catch (error) {
    // A start whose edits fail leaves no file behind, so it can be run again.
    // The edits' failure is the one to report, even if the cleanup fails too.
    if (options.new !== undefined) {
      await discardStagedApply(file).catch(() => undefined);
    }
    throw error;
  }
  result ??= await resolveStagedApply(file);
  if (options.json) {
    json(io, result);
    return 0;
  }
  sayLine(io, `Staged apply to ${result.repository}, ${startsFrom(result.profiles, 'the repository as it is')}`);
  if (result.authoritative.length > 0) {
    sayLine(io, `Full ownership: ${result.authoritative.join(', ')}`);
  }
  if (result.exclude.length > 0) {
    sayLine(io, `Exclusions: ${result.exclude.join(', ')}`);
  }
  io.out(visibleYaml(stringifyProfile(result.profile)));
  if (options.new !== undefined || edits.length > 0 || options.saveToProfile) {
    sayLine(io, `Saved ${file}. See its changes with: repotted plan --staged ${file}`);
  }
  const drafts = skippedDrafts(result.drafts);
  if (drafts.length > 0) {
    sayLine(io, `Drafts of its profile, left out: ${drafts.map(describeSkipped).join(', ')}`);
  }
  return 0;
}

function printBatch(io: Io, batch: Batch): void {
  sayLine(io, `Batch in ${batch.folder}, ${startsFrom(batch.profiles, 'each repository as it is')}`);
  for (const member of batch.members) {
    const notes = [member.left_out ? 'left out' : '', member.joined ? 'joined' : ''].filter(Boolean);
    printLine(io, `${member.repository}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);
  }
}

interface BatchStageOptions extends StageOptions {
  readonly start: boolean;
  readonly repositories: readonly string[];
  readonly join: readonly string[];
  readonly stagedDir?: string | undefined;
  readonly repo?: string | undefined;
  readonly leaveOut: readonly string[];
  readonly putBack: readonly string[];
  readonly everywhere: boolean;
}

async function stageBatch(
  io: Io,
  folder: string,
  options: BatchStageOptions,
  edits: readonly StagedEdit[],
): Promise<number> {
  const membership =
    options.start || options.repositories.length > 0 || options.join.length > 0 || options.stagedDir !== undefined;
  const leaving = options.leaveOut.length > 0 || options.putBack.length > 0;
  if (options.repo !== undefined) {
    if (membership || leaving || options.everywhere) {
      throw new UsageError('--repo edits one repository of the batch, so it takes only the options of a staged apply.');
    }
    if (options.discard) {
      if (edits.length > 0 || options.saveToProfile || options.profiles.length > 0) {
        throw new UsageError('--discard removes the staged apply, so it takes no other option.');
      }
      const result = await discardBatchMember(folder, options.repo);
      if (options.json) {
        json(io, { repository: options.repo, ...result });
        return 0;
      }
      sayLine(
        io,
        result.kept
          ? `Took ${options.repo} out of the batch. Its staged apply joined the batch, so it stays in ${result.file}.`
          : `Took ${options.repo} out of the batch and discarded its staged apply.`,
      );
      if (result.batch === null) {
        sayLine(io, 'That was its last repository, so the batch ended.');
      } else {
        printBatch(io, result.batch);
      }
      return 0;
    }
    return stageFile(io, await batchMemberFile(folder, options.repo), options, edits);
  }
  if (options.discard) {
    if (
      membership ||
      leaving ||
      options.everywhere ||
      edits.length > 0 ||
      options.saveToProfile ||
      options.profiles.length > 0
    ) {
      throw new UsageError('--discard removes the batch, so it takes no other option but --repo.');
    }
    const warnings = await discardBatch(folder);
    if (options.json) {
      json(io, { discarded: path.resolve(folder), warnings });
    } else {
      sayLine(io, `Removed the batch in ${folder}. Staged applies that joined it stay.`);
      for (const { repository, message } of warnings) {
        io.err(`warning: ${repository}: ${message}\n`);
      }
    }
    return 0;
  }
  if (options.everywhere) {
    const [edit, ...more] = edits;
    if (
      edit === undefined ||
      !('exclude' in edit) ||
      more.length > 0 ||
      membership ||
      leaving ||
      options.saveToProfile ||
      options.profiles.length > 0
    ) {
      throw new UsageError('--everywhere takes one --exclude or --include, and no other option.');
    }
    const result = await editEverywhere(folder, edit.exclude, edit.excluded);
    if (options.json) {
      json(io, { ...result.batch, changed: result.changed, refused: result.refused });
    } else {
      sayLine(
        io,
        `${edit.excluded ? 'Excluded' : 'Included'} ${edit.exclude} in ${result.changed.length === 0 ? 'none' : result.changed.join(', ')}`,
      );
      for (const { repository, message } of result.refused) {
        io.err(`warning: ${repository} kept its staged apply as it is: ${message}\n`);
      }
    }
    return result.refused.length > 0 ? 1 : 0;
  }
  if (edits.length > 0 || options.saveToProfile) {
    throw new UsageError(
      'Name the repository to edit with --repo, or leave a value out of every repository with --exclude key --everywhere.',
    );
  }
  if (options.stagedDir !== undefined && options.repositories.length === 0) {
    throw new UsageError('--staged-dir says where new staged applies go, so it needs --new.');
  }
  let batch: Batch | undefined;
  const additions = {
    repositories: options.repositories,
    join: options.join,
    ...(options.stagedDir === undefined ? {} : { stagedFolder: options.stagedDir }),
  };
  if (options.start) {
    if (options.repositories.length === 0 && options.join.length === 0) {
      throw new UsageError('--batch needs --new or --join for each repository to start with.');
    }
    batch = await createBatch(folder, {
      ...additions,
      profiles: options.profiles,
    });
  } else if (options.profiles.length > 0) {
    throw new UsageError("A batch's new repositories start from its profiles, so --profile needs --batch.");
  } else if (membership) {
    batch = await addToBatch(folder, additions);
  }
  if (options.leaveOut.length > 0) {
    batch = await leaveOut(folder, options.leaveOut, true);
  }
  if (options.putBack.length > 0) {
    batch = await leaveOut(folder, options.putBack, false);
  }
  const changed = batch !== undefined;
  batch ??= await readBatch(folder);
  if (options.json) {
    json(io, batch);
    return 0;
  }
  printBatch(io, batch);
  if (changed) {
    sayLine(io, `Saved the batch. See its changes with: repotted plan --staged ${folder}`);
  }
  return 0;
}

async function stage(io: Io, args: string[]): Promise<number> {
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      new: { type: 'string', multiple: true },
      profile: { type: 'string', short: 'p', multiple: true },
      set: { type: 'string', multiple: true },
      unset: { type: 'string', multiple: true },
      ruleset: { type: 'string', multiple: true },
      'drop-ruleset': { type: 'string', multiple: true },
      environment: { type: 'string', multiple: true },
      'drop-environment': { type: 'string', multiple: true },
      variable: { type: 'string', multiple: true },
      'drop-variable': { type: 'string', multiple: true },
      label: { type: 'string', multiple: true },
      'drop-label': { type: 'string', multiple: true },
      exclude: { type: 'string', multiple: true },
      authoritative: { type: 'string', multiple: true },
      partial: { type: 'boolean' },
      include: { type: 'string', multiple: true },
      'save-to-profile': { type: 'boolean' },
      discard: { type: 'boolean' },
      batch: { type: 'boolean' },
      join: { type: 'string', multiple: true },
      'staged-dir': { type: 'string' },
      repo: { type: 'string' },
      'leave-out': { type: 'string', multiple: true },
      'put-back': { type: 'string', multiple: true },
      everywhere: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const target = only(positionals, 'staged apply file or batch folder');
  if (values.partial === true && values.authoritative !== undefined) {
    throw new UsageError('Choose --partial or --authoritative, not both.');
  }
  const edits: StagedEdit[] = [
    ...(values.authoritative === undefined && values.partial !== true
      ? []
      : [{ authoritative: sectionsNamed(values.authoritative ?? []) }]),
    ...profileEdits(tokens),
    ...tokens.flatMap((token) =>
      token.kind === 'option' && (token.name === 'exclude' || token.name === 'include')
        ? [{ exclude: token.value, excluded: token.name === 'exclude' }]
        : [],
    ),
  ];
  const repositories = values.new ?? [];
  for (const repository of repositories) {
    repositoryNamed(repository);
  }
  const options = {
    profiles: values.profile ?? [],
    saveToProfile: values['save-to-profile'] === true,
    discard: values.discard === true,
    json: values.json === true,
  };
  if (values.batch === true || (await isFolder(target))) {
    return stageBatch(
      io,
      target,
      {
        ...options,
        start: values.batch === true,
        repositories,
        join: values.join ?? [],
        stagedDir: values['staged-dir'],
        repo: values.repo,
        leaveOut: values['leave-out'] ?? [],
        putBack: values['put-back'] ?? [],
        everywhere: values.everywhere === true,
      },
      edits,
    );
  }
  const batchOnly = ['join', 'staged-dir', 'repo', 'leave-out', 'put-back', 'everywhere'] as const;
  const misplaced = batchOnly.find((name) => values[name] !== undefined);
  if (misplaced !== undefined) {
    throw new UsageError(`--${misplaced} is for a batch folder; start one with --batch.`);
  }
  if (repositories.length > 1) {
    throw new UsageError('A staged apply is for one repository; stage several as a batch, with --batch.');
  }
  return stageFile(io, target, { ...options, new: repositories[0] }, edits);
}

function schema(io: Io, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  io.out(`${JSON.stringify(profileFileJsonSchema(), null, values.json === true ? 0 : 2)}\n`);
  return Promise.resolve(0);
}

async function repos(io: Io, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const list = await listRepositories(await io.github());
  if (values.json === true) {
    json(io, list);
    return 0;
  }
  for (const repository of list.repositories) {
    const notes = [repository.private ? 'private' : '', repository.archived ? 'archived' : ''].filter(Boolean);
    printLine(io, `${repository.full_name}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);
  }
  for (const installation of list.missing_permissions) {
    const where = installation.settings_url === null ? '.' : `: ${installation.settings_url}`;
    const them = installation.permissions.length === 1 ? 'it' : 'them';
    sayLine(
      io,
      `The Repotted App on ${installation.owner} doesn't have the ${permissionsInProse(installation.permissions)} yet. Repotted can't read or change what needs ${them} until an owner of ${installation.owner} accepts ${them}${where}`,
    );
  }
  for (const { owner, reason, settings_url: settingsUrl } of list.refused_installations) {
    sayLine(
      io,
      `GitHub won't list the repositories of ${owner}, so they're left out: ${endWithFullStop(reason)} An owner of ${owner} can check the App's installation: ${settingsUrl}`,
    );
  }
  if (list.repositories.length === 0 && list.refused_installations.length === 0) {
    sayLine(
      io,
      list.source === 'installations'
        ? `The GitHub App is not installed on any repositories yet. Install it: ${installUrl}`
        : 'This token administers no repositories.',
    );
  }
  return 0;
}

const passingCheckStatuses = new Set(['match', 'owner', 'unchecked']);

async function checkActions(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({ args, options: { json: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length === 0) {
    throw new UsageError('Expected one or more patterns, such as octo-org/* or actions/checkout@v6.');
  }
  const checks = await checkActionPatterns(await io.github(), positionals);
  if (values.json === true) {
    json(io, { checks });
  } else {
    for (const check of checks) {
      printLine(io, describeActionCheck(check));
    }
  }
  return checks.every((check) => passingCheckStatuses.has(check.status)) ? 0 : 1;
}

async function findActionsCommand(io: Io, args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({ args, options: { json: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length === 0) {
    throw new UsageError('Expected the words to search for, such as setup node.');
  }
  const results = await findActions(await io.github(), positionals.join(' '));
  if (values.json === true) {
    json(io, { results });
    return 0;
  }
  for (const result of results) {
    printLine(io, describeFoundAction(result));
  }
  if (results.length === 0) {
    sayLine(io, 'GitHub found no repositories.');
  }
  return 0;
}

function appInstallUrl(env: NodeJS.ProcessEnv): string | null {
  return usesRepottedApp(env) ? installUrl : null;
}

function tokenVariableInUse(env: NodeJS.ProcessEnv): string | null {
  return definedTokenVariables(env)[0] ?? null;
}

async function status(io: Io, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const signedOut = (
    reason: 'not_signed_in' | 'rejected',
    message: string,
    problems: readonly string[] = [],
  ): number => {
    if (values.json === true) {
      json(io, {
        signed_in: false,
        reason,
        message,
        problems,
        token_variable: tokenVariableInUse(io.env),
        install_url: appInstallUrl(io.env),
      });
    } else {
      printLine(io, message);
    }
    return 1;
  };
  let user: Awaited<ReturnType<typeof currentUser>>;
  try {
    user = await currentUser(await io.github());
  } catch (error) {
    if (error instanceof NotSignedInError) {
      return signedOut('not_signed_in', error.message, error.signInProblems);
    }
    if (error instanceof GitHubError && error.status === 401) {
      const variable = tokenVariableInUse(io.env);
      return signedOut(
        'rejected',
        variable === null
          ? 'GitHub rejected the sign-in. Run repotted login again.'
          : `GitHub rejected the token in ${variable}.`,
      );
    }
    throw error;
  }
  const variable = tokenVariableInUse(io.env);
  if (values.json === true) {
    json(io, {
      signed_in: true,
      login: user.login,
      name: user.name,
      token_variable: variable,
      install_url: appInstallUrl(io.env),
    });
  } else {
    printLine(io, `Signed in to GitHub as ${user.login}${variable === null ? '' : `, with ${variable}`}.`);
  }
  return 0;
}

async function login(io: Io, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const signIn = await io.signIn();
  if (values.json === true) {
    json(io, {
      event: 'code',
      verification_uri: signIn.code.verificationUri,
      user_code: signIn.code.userCode,
      expires_at: new Date(signIn.code.expiresAtEpochMilliseconds).toISOString(),
    });
    try {
      await signIn.finished;
    } catch (error) {
      json(io, {
        event: 'error',
        error: { kind: 'error', message: messageOf(error) },
      });
      return 1;
    }
    json(io, {
      event: 'signed_in',
      install_url: appInstallUrl(io.env),
      token_variable: tokenVariableInUse(io.env),
    });
    return 0;
  }
  sayLine(io, `To sign in to GitHub, ${enterCode(signIn.code)}.`);
  await signIn.finished;
  printLine(
    io,
    usesRepottedApp(io.env)
      ? `Signed in. Install the Repotted GitHub App on the repositories it should manage: ${installUrl}`
      : 'Signed in. Install your GitHub App on the repositories it should manage.',
  );
  const overrides = definedTokenVariables(io.env);
  if (overrides.length > 0) {
    sayLine(
      io,
      `${overrides.join(' and ')} ${overrides.length === 1 ? 'is' : 'are'} set and used before this sign-in.`,
    );
  }
  return 0;
}

async function logout(io: Io, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const removed = await io.signOut();
  if (values.json === true) {
    json(io, { removed });
  } else {
    printLine(io, removed ? 'Signed out.' : 'Not signed in.');
  }
  return 0;
}

async function mcp(io: Io, args: string[]): Promise<number> {
  const mcpToken = tokenOrSignIn();
  const { values } = parseArgs({ args, options: { 'read-only': { type: 'boolean' } } });
  // The server and its SDK load only for this command, so the others start
  // without evaluating them.
  const [{ createServer }, { StdioServerTransport }] = await Promise.all([
    import('./mcp/server.js'),
    import('@modelcontextprotocol/sdk/server/stdio.js'),
  ]);
  const server = await createServer({
    version: io.version,
    github: async () => createGitHub(await mcpToken()),
    profileBaseDirectory: process.cwd(),
    readOnly: values['read-only'] === true,
  });
  await server.connect(new StdioServerTransport());
  // The transport keeps the process alive until the client disconnects.
  return 0;
}

const commands: Record<string, (io: Io, args: string[]) => Promise<number>> = {
  capture,
  plan,
  apply,
  profiles,
  profile,
  stage,
  schema,
  sync,
  mcp,
  repos,
  'check-actions': checkActions,
  'find-actions': findActionsCommand,
  status,
  login,
  logout,
};

async function dispatch(io: Io, argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    io.err(`${usage}\n`);
    return 2;
  }
  if (command === '-h' || command === '--help' || command === 'help') {
    io.out(`${usage}\n`);
    return 0;
  }
  if (command === '-v' || command === '--version') {
    printLine(io, io.version);
    return 0;
  }
  const handler = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (handler === undefined) {
    throw new UsageError(`Unknown command: ${command}`);
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    io.out(`${usage}\n`);
    return 0;
  }
  return handler(io, rest);
}

function failureKind(error: unknown, misused: boolean): 'usage' | 'signed_out' | 'owner_mismatch' | 'error' {
  if (misused) {
    return 'usage';
  }
  if (error instanceof OwnerMismatchError) {
    return 'owner_mismatch';
  }
  return (error instanceof NotSignedInError && error.lost) || (error instanceof GitHubError && error.status === 401)
    ? 'signed_out'
    : 'error';
}

/** Text of several lines goes out with every other control or invisible character as an escape. */
function showingHiddenCharacters(io: Io): Io {
  return {
    ...io,
    out: (text) => {
      io.out(visibleLines(text));
    },
    err: (text) => {
      io.err(visibleLines(text));
    },
  };
}

export async function run(argv: string[], terminal: Io): Promise<number> {
  const io = showingHiddenCharacters(terminal);
  try {
    return await dispatch(io, argv);
  } catch (error) {
    // parseArgs reports unknown or malformed options with an ERR_PARSE_ARGS_* code.
    const misused =
      error instanceof UsageError ||
      (error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'));
    const message = messageOf(error);
    // Also --json=true, which parseArgs rejects, so the rejection is JSON too.
    if (argv.some((arg) => /^--json(?:=|$)/.test(arg))) {
      json(io, { error: { kind: failureKind(error, misused), message, ...rateLimitMark(error) } });
    } else {
      io.err(`repotted: ${message}\n${docsLink(error)}`);
      if (misused) {
        sayLine(io, 'Run repotted --help for usage.');
      }
    }
    return misused ? 2 : 1;
  }
}
