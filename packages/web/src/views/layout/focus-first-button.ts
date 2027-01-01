/** For a button that goes away when it is pressed, which would take the keyboard with it. */
export function focusFirstButtonIn(row: Element | null | undefined): void {
  row?.querySelector('button')?.focus();
}
