import type { ComponentChildren, JSX } from 'preact';

import { guideAddress, type GuideSlug } from '../../guide/page.js';

interface GuideLinkProps {
  readonly page: GuideSlug;
  readonly class: string;
  readonly children: ComponentChildren;
}

/** The guide opens in a tab of its own, so it can be read beside the app and no unsaved work is left. */
export function GuideLink({ page, class: className, children }: GuideLinkProps): JSX.Element {
  return (
    <a class={className} href={guideAddress(page)} target="_blank" rel="noreferrer">
      {children}
      <span class="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}
