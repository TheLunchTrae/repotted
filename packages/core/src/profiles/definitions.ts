import type { z } from 'zod';

import { type GitHub, repoPath, type RepoRef } from '../github/client.js';
import { readsAtOnceForOneRepository, withReadLimit } from '../github/reads.js';
import { ownerConflictWarning } from '../plan/capture.js';
import type { Warning } from '../plan/change.js';
import { unloadableReason } from '../plan/endpoints.js';
import { describeActionPolicy, readActionPolicies } from '../plan/sections/action-policies.js';
import { describeEnvironment, readEnvironments } from '../plan/sections/environments.js';
import { repositoryOwnerType } from '../plan/sections/repository.js';
import { readRulesets, unreportedBypassActorsWarning } from '../plan/sections/rulesets.js';
import { readVariable } from '../plan/sections/variables.js';
import { withoutOwnerConflicts } from './owner.js';
import {
  actionPolicy,
  type DefinitionKind,
  definitionSections,
  environment,
  environmentKey,
  listSectionEntries,
  profile,
  type Profile,
  ruleset,
} from './schema.js';
import { variablesLikeSecrets } from './variable-values.js';

interface CapturedDefinition {
  readonly profile: Profile & { kind: DefinitionKind };
  readonly warnings: Warning[];
}

function parsedDefinition<Value>(schema: z.ZodType<Value>, value: unknown, what: string): Value {
  const problem = unloadableReason(schema, value);
  if (problem !== undefined) {
    throw new Error(`Cannot capture ${what}: ${problem}`);
  }
  return schema.parse(value);
}

async function captureNamedDefinition(
  github: GitHub,
  repo: RepoRef,
  kind: DefinitionKind,
  targetName: string | undefined,
): Promise<CapturedDefinition> {
  if (targetName === undefined || targetName.trim() === '') {
    throw new Error(`Give the name of the ${listSectionEntries[definitionSections[kind]].noun} to capture.`);
  }
  const owner = repositoryOwnerType(await github.request('GET', repoPath(repo)));
  if (kind === 'environment') {
    const live = await readEnvironments(github, repo, { onlyNamed: new Set([environmentKey(targetName)]) });
    if (!live.available) {
      throw new Error(`Cannot capture environment ${targetName}: ${live.reason}`);
    }
    const matches = live.environments.filter((entry) => environmentKey(entry.name) === environmentKey(targetName));
    const [matched] = matches;
    if (matches.length !== 1 || matched === undefined) {
      throw new Error(`Expected one environment named ${targetName}, found ${matches.length}.`);
    }
    const captured = parsedDefinition(environment, describeEnvironment(matched), `environment ${targetName}`);
    const definition = profile.parse({
      ...(owner === undefined ? {} : { owner_type: owner }),
      environments: [captured],
    });
    return { profile: { kind, ...definition }, warnings: [] };
  }
  if (kind === 'variable') {
    const live = await readVariable(github, repo, targetName);
    if (!live.available) {
      throw new Error(`Cannot capture variable ${targetName}: ${live.reason}`);
    }
    // A variable is the same on every account, so one from an organization also suits a personal repository.
    const captured = profile.parse({ variables: [live.variable] });
    return {
      profile: { kind, ...captured },
      warnings: variablesLikeSecrets(captured).map(({ name, message }) => ({
        section: 'variables',
        key: name,
        message,
      })),
    };
  }
  if (kind === 'ruleset') {
    const live = await readRulesets(github, repo, new Set([targetName]));
    if (!live.available) {
      throw new Error(`Cannot capture ruleset ${targetName}: ${live.reason}`);
    }
    const matches = live.rulesets.filter((entry) => entry.ruleset.name === targetName);
    if (matches.length !== 1 || matches[0] === undefined) {
      throw new Error(`Expected one repository ruleset named ${targetName}, found ${matches.length}.`);
    }
    const { value, dropped } = withoutOwnerConflicts(
      { rulesets: [parsedDefinition(ruleset, matches[0].ruleset, `ruleset ${targetName}`)] },
      owner,
    );
    if (value.rulesets.length !== 1) {
      throw new Error(`Ruleset ${targetName} is not supported for this repository's owner type.`);
    }
    return {
      profile: { kind, ...(owner === undefined ? {} : { owner_type: owner }), ...value },
      warnings: [
        ...(matches[0].ruleset.bypass_actors === undefined ? [unreportedBypassActorsWarning(targetName)] : []),
        ...dropped.map(ownerConflictWarning),
      ],
    };
  }
  const live = await readActionPolicies(github, repo);
  if (!live.available) {
    throw new Error(`Cannot capture Actions policy ${targetName}: ${live.reason}`);
  }
  const matches = live.policies.filter((entry) => entry.policy.name === targetName);
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Expected one repository Actions policy named ${targetName}, found ${matches.length}.`);
  }
  const captured = parsedDefinition(
    actionPolicy,
    describeActionPolicy(matches[0].policy),
    `Actions policy ${targetName}`,
  );
  return {
    profile: { kind, ...(owner === undefined ? {} : { owner_type: owner }), actions_policies: [captured] },
    warnings: [],
  };
}

export async function captureDefinition(
  github: GitHub,
  repo: RepoRef,
  kind: DefinitionKind,
  targetName?: string,
): Promise<CapturedDefinition> {
  return withReadLimit(github, readsAtOnceForOneRepository, (limited) =>
    captureNamedDefinition(limited, repo, kind, targetName),
  );
}
