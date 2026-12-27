import { mkdir, writeFile } from '../../engine/files.js';
import { dirname } from '../../engine/path.js';

/** Where the browser keeps Repotted's own profile, apart from the user's. */
export const builtInFolder = '/built-in';

export const defaultRepositorySettingsFile = `${builtInFolder}/Repotted defaults.yaml`;

/**
 * What Repotted sets on the repository the profiles are kept in, when a
 * personal account owns it. It leaves the default branch open to the direct
 * commits a sync makes: it never requires pull requests, and blocks only what a
 * sync never does. It turns off the features Repotted has no use for there,
 * but not pull requests, since a branch preview is made for them.
 */
const defaultRepositorySettings = `# Repotted's default settings for a personal config repository.
owner_type: user

# The repository only has to hold files. Pull requests stay as they are, since
# a change to the profiles can come as one.
repository:
  has_issues: false
  has_projects: false
  has_wiki: false
  has_discussions: false

pages:
  absent: true

# Should Actions be turned on again, workflows get a read-only token by
# default and can't approve pull requests.
actions:
  enabled: false
  default_workflow_permissions: read
  can_approve_pull_request_reviews: false

# A sync commits straight to the default branch and only fast-forwards it,
# so these block nothing Repotted does. Nobody bypasses them.
rulesets:
  - name: 'Main: Block Deletion'
    bypass_actors: []
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: deletion

  - name: 'Main: Block Force Pushes'
    bypass_actors: []
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: non_fast_forward
`;

export function isBuiltIn(file: string): boolean {
  return file.startsWith(`${builtInFolder}/`);
}

/** Written afresh before each use, so it is always the one this version of Repotted has. */
export async function writeDefaultRepositorySettings(): Promise<void> {
  await mkdir(dirname(defaultRepositorySettingsFile), { recursive: true });
  await writeFile(defaultRepositorySettingsFile, defaultRepositorySettings);
}
