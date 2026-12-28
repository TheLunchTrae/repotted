import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export const returnToTopLabel = 'Return to top';
export const returnToTopClass = 'button return-to-top';

export function UpArrow(): JSX.Element {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

function focusFirstShownHeading(): void {
  const heading = [...document.querySelectorAll<HTMLElement>('main :is(h1, h2)')].find((found) =>
    found.checkVisibility(),
  );
  if (heading !== undefined) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

/** Shown once the page is scrolled by half a window. The button goes away at the top, so the page's heading takes the focus. */
export function ReturnToTop(): JSX.Element | null {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = (): void => {
      setScrolled(scrollY > innerHeight / 2);
    };
    addEventListener('scroll', update, { passive: true });
    addEventListener('resize', update);
    return () => {
      removeEventListener('scroll', update);
      removeEventListener('resize', update);
    };
  }, []);
  return scrolled ? (
    <button
      class={returnToTopClass}
      type="button"
      aria-label={returnToTopLabel}
      title={returnToTopLabel}
      onClick={() => {
        scrollTo(0, 0);
        focusFirstShownHeading();
      }}
    >
      <UpArrow />
    </button>
  ) : null;
}
