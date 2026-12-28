import type { JSX } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';

import { usePhone } from './phone.js';

const openDelay = 200;
// Long enough to move the mouse past a tall setting to the text under it.
const closeDelay = 500;
const pageMargin = 16;
const gap = 6;

interface TooltipProps {
  /** What it explains, by the name on the page. */
  readonly about: string;
  readonly text: string;
}

/** Under the whole setting, so its choices stay in view, or over it. With room for neither, at the end of the screen. */
function place(tip: HTMLElement, button: HTMLElement): void {
  const explained = (button.closest('.setting-head') ?? button).getBoundingClientRect();
  const { width, height } = tip.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const under = explained.bottom + gap;
  const over = explained.top - gap - height;
  const lowest = clientHeight - pageMargin - height;
  const top = under <= lowest ? under : over >= pageMargin ? over : lowest;
  tip.style.top = `${top}px`;
  tip.style.left = `${Math.max(pageMargin, Math.min(explained.left, clientWidth - pageMargin - width))}px`;
}

export function Tooltip({ about, text }: TooltipProps): JSX.Element {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const openedByHover = useRef(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopFollowingPage = useRef<(() => void) | undefined>(undefined);

  const placeTip = (): void => {
    if (tip.current !== null && button.current !== null) {
      place(tip.current, button.current);
    }
  };
  const afterDelay = (delay: number, act: () => void): void => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(act, delay);
  };

  useEffect(
    () => () => {
      clearTimeout(hoverTimer.current);
      stopFollowingPage.current?.();
    },
    [],
  );

  return (
    <span
      class="tooltip"
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse') {
          return;
        }
        afterDelay(openDelay, () => {
          if (tip.current?.matches(':popover-open') === false) {
            openedByHover.current = true;
            tip.current.showPopover();
            placeTip();
          }
        });
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') {
          return;
        }
        afterDelay(closeDelay, () => {
          if (openedByHover.current) {
            tip.current?.hidePopover();
          }
        });
      }}
    >
      <button
        ref={button}
        class="tooltip-button"
        type="button"
        aria-label={`About ${about}`}
        aria-describedby={id}
        popovertarget={id}
        onClick={(event) => {
          event.preventDefault();
          clearTimeout(hoverTimer.current);
          if (openedByHover.current) {
            openedByHover.current = false;
            return;
          }
          if (tip.current?.togglePopover() === true) {
            placeTip();
          }
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.4" />
          <path d="M8 7.4v3.6" />
          <path class="tooltip-dot" d="M8 4.9v.05" />
        </svg>
      </button>
      <span
        ref={tip}
        id={id}
        class="tooltip-text"
        popover="auto"
        onToggle={(event) => {
          stopFollowingPage.current?.();
          stopFollowingPage.current = undefined;
          if (event.newState === 'closed') {
            openedByHover.current = false;
            return;
          }
          window.addEventListener('scroll', placeTip, { capture: true, passive: true });
          window.addEventListener('resize', placeTip);
          stopFollowingPage.current = () => {
            window.removeEventListener('scroll', placeTip, { capture: true });
            window.removeEventListener('resize', placeTip);
          };
        }}
      >
        {text}
      </span>
    </span>
  );
}

/** For a button in a save bar. On a phone the button is in the More menu, which has room to show the text. */
export function BarActionHelp({ about, text }: TooltipProps): JSX.Element {
  return usePhone() ? <span class="bar-action-help muted">{text}</span> : <Tooltip about={about} text={text} />;
}
