/**
 * Marks a repository whose leading dot would hide the file from every sync. No repository name can have it, and
 * unlike `~`, Chromium lets a page write a file whose name starts with it.
 */
const beforeLeadingDot = '+';

/** Where Repotted keeps a repository's own settings in the profiles folder. */
export function ownSettingsPath(repository: string): string {
  return `repositories/${repository.replace('/.', `/${beforeLeadingDot}.`)}.yaml`;
}

/** The repository whose own settings Repotted keeps at the path; undefined for any other place. */
export function repositoryOfOwnSettingsPath(profilePath: string): string | undefined {
  return /^repositories\/([^/]+\/[^/]+)\.ya?ml$/iu.exec(profilePath)?.[1]?.replace(`/${beforeLeadingDot}.`, '/.');
}
