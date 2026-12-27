import type { ComponentChildren, JSX } from 'preact';

import type { Router } from '../../app/navigation/router.js';

interface LinkProps {
  readonly router: Router;
  readonly to: string;
  readonly class?: string;
  readonly marksCurrentPage?: boolean;
  /** A link to one of the app's pages, which opens it at its top. */
  readonly opensPage?: boolean;
  /** False leaves a drag to what the link is in, such as the row of a list. */
  readonly draggable?: false | undefined;
  readonly children: ComponentChildren;
}

export function Link({
  router,
  to,
  class: className,
  marksCurrentPage,
  opensPage,
  draggable,
  children,
}: LinkProps): JSX.Element {
  const path = router.path.value;
  const current = marksCurrentPage === true && (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));
  return (
    <a
      class={className}
      href={to}
      draggable={draggable}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          router.go(to, { landOnTop: opensPage === true });
        }
      }}
    >
      {children}
    </a>
  );
}
