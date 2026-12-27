import { type AppAccess, permissionsMissingToManage } from '../github/permissions.js';
import type { Endpoint } from './endpoints.js';
import { actionsEndpoints } from './sections/actions.js';
import { repositoryEndpoints } from './sections/repository.js';
import { securityEndpoints } from './sections/security.js';

const endpointsBySection: Readonly<Partial<Record<string, readonly Endpoint[]>>> = {
  actions: actionsEndpoints,
  repository: repositoryEndpoints,
  security: securityEndpoints,
};

/** Where a section's parts live when no endpoint of their own holds them. */
const pathsBySection: Readonly<Partial<Record<string, string>>> = {
  pages: '/pages',
  environments: '/environments',
  variables: '/actions/variables',
  labels: '/labels',
};

const environmentVariablesPath = '/environments/any/variables';

/**
 * The installation's permissions that managing a part of a profile needs and
 * it lacks, by the names GitHub gives them: a section, or a key in it.
 */
export function permissionsMissingForProfilePart(app: AppAccess, section: string, key?: string): readonly string[] {
  if (section === 'environments' && key === 'variables') {
    return permissionsMissingToManage(app, environmentVariablesPath);
  }
  const endpoint = endpointsBySection[section]?.find((candidate) => candidate.key === key);
  return permissionsMissingToManage(app, endpoint?.path ?? pathsBySection[section] ?? '');
}
