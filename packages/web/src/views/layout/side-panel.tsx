import type { ComponentChildren, JSX, RefObject } from 'preact';

import { usePhone } from './phone.js';

interface SidePanelProps {
  readonly label: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ComponentChildren;
}

/** On a phone nothing sits beside the list, so its panels have their own ways out: Back, or Deselect all. */
export function SidePanel({ label, closeLabel, onClose, children }: SidePanelProps): JSX.Element {
  const phone = usePhone();
  return (
    <aside class="panel" aria-label={label}>
      {!phone && (
        <div class="panel-close-track">
          <button class="panel-close" type="button" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}
      {children}
    </aside>
  );
}

/**
 * Puts the focus back in the list once its panel has closed: on the first of
 * the rows that is on the page, or on `otherwise`. The list scrolls only for
 * someone at the keyboard, who has to see where the focus is.
 */
export function focusRowOfClosedPanel(
  rowKeys: readonly string[],
  control: '.row' | '.select-box',
  otherwise: RefObject<HTMLElement | null>,
): void {
  requestAnimationFrame(() => {
    const target =
      rowKeys
        .map((key) =>
          document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"] > ${control}:not(:disabled)`),
        )
        .find((found) => found !== null) ?? otherwise.current;
    target?.focus({ preventScroll: true });
    if (target?.matches(':focus-visible') === true) {
      target.scrollIntoView({ block: 'nearest' });
    }
  });
}
