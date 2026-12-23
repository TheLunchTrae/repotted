/** Where Repotted keeps a repository's own settings in the profiles folder. */
export function ownSettingsPath(repository: string): string {
  return `repositories/${repository}.yaml`;
}

/** The repository whose own settings Repotted keeps at the path; undefined for any other place. */
export function repositoryOfOwnSettingsPath(profilePath: string): string | undefined {
  return /^repositories\/([^/]+\/[^/]+)\.ya?ml$/iu.exec(profilePath)?.[1];
}
