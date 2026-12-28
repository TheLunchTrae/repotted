export const stickyHeaderClass = 'sticky-header';

/** How far down the window the header reaches, over whatever scrolls under it. */
export function stickyHeaderBottom(): number {
  return document.querySelector(`.${stickyHeaderClass}`)?.getBoundingClientRect().bottom ?? 0;
}
