import type { JSX } from 'preact';

interface GitHubLinkProps {
  /** Its full name, as `owner/name`. */
  readonly repository: string;
  readonly draggable?: boolean | undefined;
}

export function GitHubLink({ repository, draggable }: GitHubLinkProps): JSX.Element {
  const label = `Open ${repository} on GitHub in a new tab`;
  return (
    <a
      class="github-link"
      href={`https://github.com/${repository}`}
      target="_blank"
      rel="noreferrer"
      title={label}
      aria-label={label}
      draggable={draggable}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 5h5v5M19 5l-8 8M10 6H6.5A1.5 1.5 0 0 0 5 7.5v10A1.5 1.5 0 0 0 6.5 19h10a1.5 1.5 0 0 0 1.5-1.5V14" />
      </svg>
    </a>
  );
}
