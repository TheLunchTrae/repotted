import type { ComponentChildren, JSX } from 'preact';

interface DocsLinkProps {
  readonly href: string;
  readonly class: string;
  readonly children: ComponentChildren;
}

/** The docs open in a tab of their own, so they can be read beside the app and no unsaved work is left. */
export function DocsLink({ href, class: className, children }: DocsLinkProps): JSX.Element {
  return (
    <a class={className} href={href} target="_blank" rel="noreferrer">
      {children}
      <span class="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}
