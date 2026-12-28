import type { JSX } from 'preact';

import type { Router } from '../../app/navigation/router.js';
import type { definitionTypes } from '../../app/profiles/definition-types.js';
import { nounsOf } from '../../app/profiles/profile-folders.js';
import { Link } from '../layout/link.js';

/** Marks what `focusBackToList` finds. */
export const backToListClass = 'back-to-list';

export function BackToList({
  router,
  library,
}: {
  readonly router: Router;
  /** None for the profiles. */
  readonly library: (typeof definitionTypes)[number] | undefined;
}): JSX.Element {
  return (
    <Link class={`link back-link ${backToListClass}`} router={router} to={library?.path ?? '/profiles'}>
      All {nounsOf(library?.kind).nouns}
    </Link>
  );
}

/** The button that opened a screen is gone with the list it was on, so the screen's way back takes the focus. */
export function focusBackToList(): void {
  scrollTo(0, 0);
  document.querySelector<HTMLElement>(`.${backToListClass}`)?.focus();
}
