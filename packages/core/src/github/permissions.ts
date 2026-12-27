import type { Change } from '../plan/change.js';
import { GitHubError, type Method } from './client.js';

type AppPermission =
  | 'administration'
  | 'contents'
  | 'metadata'
  | 'actions'
  | 'actions_variables'
  | 'environments'
  | 'secrets'
  | 'pages'
  | 'repository_custom_properties'
  | 'security_events'
  | 'issues';

interface Permission {
  readonly name: AppPermission;
  readonly level: 'read' | 'write';
}

const permissionNamesOnGitHubAppSettingsPage: Readonly<Record<AppPermission, string>> = {
  administration: 'Administration',
  contents: 'Contents',
  metadata: 'Metadata',
  actions: 'Actions',
  actions_variables: 'Variables',
  environments: 'Environments',
  secrets: 'Secrets',
  pages: 'Pages',
  repository_custom_properties: 'Custom properties',
  security_events: 'Code scanning alerts',
  issues: 'Issues',
};

const read = (name: AppPermission): Permission => ({ name, level: 'read' });
const write = (name: AppPermission): Permission => ({ name, level: 'write' });

/** As the Repotted App's registration on GitHub asks for them. */
const permissionsTheRepottedAppAsksFor: readonly Permission[] = [
  write('administration'),
  write('contents'),
  write('actions'),
  write('actions_variables'),
  write('environments'),
  write('secrets'),
  write('pages'),
  write('repository_custom_properties'),
  write('issues'),
  read('security_events'),
  read('metadata'),
];

// As GitHub's REST docs list them for GitHub App user tokens. Paths are relative to the repository.
const permissionsNeededToRead: readonly (readonly [RegExp, readonly Permission[]])[] = [
  [/^$/u, [read('metadata')]],
  [/^\/topics$/u, [read('metadata')]],
  [/^\/private-vulnerability-reporting$/u, [read('metadata')]],
  [/^\/properties\/values$/u, [read('metadata')]],
  [/^\/rulesets(\/\d+)?$/u, [read('metadata')]],
  [/^\/actions\/variables(\/.*)?$/u, [read('actions_variables')]],
  [/^\/actions\/secrets(\/.*)?$/u, [read('secrets')]],
  [/^\/environments\/[^/]+\/(variables|secrets)(\/.*)?$/u, [read('environments')]],
  [/^\/environments(\/.*)?$/u, [read('actions')]],
  [/^\/actions\/cache\/storage-limit$/u, [read('actions')]],
  [/^\/actions\/oidc\/customization\/sub$/u, [read('actions')]],
  [/^\/code-scanning\/ai-scan$/u, [read('security_events')]],
  [/^\/pages$/u, [read('pages')]],
  [/^\/labels(\/.*)?$/u, [read('issues')]],
  // GitHub asks for write access to read these.
  [/^\/actions\/policies(\/\d+)?$/u, [write('administration')]],
  [/^\/code-quality\/setup$/u, [write('administration')]],
  [/^\/interaction-limits\/pulls\/creation-cap$/u, [write('administration')]],
];

const permissionsNeededToWrite: readonly (readonly [RegExp, readonly Permission[]])[] = [
  [/^\/actions\/oidc\/customization\/sub$/u, [write('actions')]],
  [/^\/actions\/variables(\/.*)?$/u, [write('actions_variables')]],
  [/^\/actions\/secrets(\/.*)?$/u, [write('secrets')]],
  [/^\/environments\/[^/]+\/(variables|secrets)(\/.*)?$/u, [write('environments')]],
  [/^\/properties\/values$/u, [write('repository_custom_properties')]],
  [/^\/pages$/u, [write('administration'), write('pages')]],
  [/^\/labels(\/.*)?$/u, [write('issues')]],
];

/** Everything Repotted reads or writes that the tables leave out needs Administration. */
function requiredPermissions(method: Method, path: string): readonly Permission[] {
  const relative = path.split('?')[0]?.replace(/^\/repos\/[^/]+\/[^/]+/u, '') ?? '';
  const found = (method === 'GET' ? permissionsNeededToRead : permissionsNeededToWrite).find(([pattern]) =>
    pattern.test(relative),
  );
  return found?.[1] ?? [method === 'GET' ? read('administration') : write('administration')];
}

function describePermissions(permissions: readonly Permission[]): string {
  return permissions
    .map((permission) => `${permissionNamesOnGitHubAppSettingsPage[permission.name]} ${permission.level}`)
    .join(' and ');
}

export function requiredPermission(method: Method, path: string): string {
  return describePermissions(requiredPermissions(method, path));
}

/** Undefined when GitHub refused for another reason, such as a rate limit or an organization's policy. */
export function permissionMissingFor(error: unknown, method: Method, path: string): string | undefined {
  return error instanceof GitHubError &&
    error.status === 403 &&
    !error.rateLimited &&
    /not accessible by/iu.test(error.message)
    ? requiredPermission(method, path)
    : undefined;
}

export type Role = 'admin' | 'maintain' | 'write' | 'triage' | 'read';

/**
 * `unknown`: the token cannot read installations, as a `GITHUB_TOKEN` or the
 * GitHub CLI's token.
 */
export type AppAccess =
  | {
      readonly status: 'installed';
      readonly permissions: Readonly<Record<string, string>>;
      readonly settings_url: string | null;
    }
  | { readonly status: 'not_installed' }
  | { readonly status: 'unknown' };

/** A null role is one GitHub did not report. */
export interface Access {
  readonly role: Role | null;
  readonly app: AppAccess;
}

/** `change` is the change's index in the plan's changes. */
export interface Lock {
  readonly change: number;
  readonly reason: string;
}

function grants(granted: string | undefined, level: Permission['level']): boolean {
  return granted === 'write' || granted === 'admin' || (level === 'read' && granted === 'read');
}

function namesOfPermissionsNotGranted(
  granted: Readonly<Record<string, string>>,
  permissions: readonly Permission[],
): readonly string[] {
  const names = permissions
    .filter((permission) => !grants(granted[permission.name], permission.level))
    .map((permission) => permissionNamesOnGitHubAppSettingsPage[permission.name]);
  return [...new Set(names)];
}

export function permissionsInProse(permissions: readonly string[]): string {
  return `${new Intl.ListFormat('en').format(permissions)} ${permissions.length === 1 ? 'permission' : 'permissions'}`;
}

/**
 * GitHub keeps an installation on the permissions its owner accepted, so
 * those the App asks for later stay missing until an owner accepts them.
 */
export function permissionsInstallationHasNotAccepted(granted: Readonly<Record<string, string>>): readonly string[] {
  return namesOfPermissionsNotGranted(granted, permissionsTheRepottedAppAsksFor);
}

/**
 * What reading and writing a path relative to the repository needs that the
 * installation lacks. What the access leaves unknown lacks nothing.
 */
export function permissionsMissingToManage(app: AppAccess, relativePath: string): readonly string[] {
  if (app.status !== 'installed') {
    return [];
  }
  return namesOfPermissionsNotGranted(app.permissions, [
    ...requiredPermissions('GET', relativePath),
    ...requiredPermissions('PUT', relativePath),
  ]);
}

/** Undefined when the access allows the write, and for what it leaves unknown. */
export function lockReason({ role, app }: Access, method: Method, path: string): string | undefined {
  if (app.status === 'not_installed') {
    return 'Needs the GitHub App installed on this repository';
  }
  if (role !== null && role !== 'admin') {
    return 'Needs admin on this repository';
  }
  if (app.status === 'unknown') {
    return undefined;
  }
  const missing = requiredPermissions(method, path).filter(
    (permission) => !grants(app.permissions[permission.name], permission.level),
  );
  return missing.length > 0 ? `Needs ${describePermissions(missing)}` : undefined;
}

/**
 * What the access leaves unknown locks nothing. Limits of the repository's plan
 * or its owner's policies show only when a write fails.
 */
export function lockChanges(access: Access, changes: readonly Change[]): Lock[] {
  return changes.flatMap(({ request }, change) => {
    const reason = lockReason(access, request.method, request.path);
    return reason === undefined ? [] : [{ change, reason }];
  });
}
