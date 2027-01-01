import type { ComponentChildren, JSX } from 'preact';

interface GuideLinkProps {
  readonly href: string;
  readonly class: string;
  readonly children: ComponentChildren;
}

/** The guide opens in a tab of its own, so it can be read beside the app and no unsaved work is left. */
export function GuideLink({ href, class: className, children }: GuideLinkProps): JSX.Element {
  return (
    <a class={className} href={href} target="_blank" rel="noreferrer">
      {children}
      <span class="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}
