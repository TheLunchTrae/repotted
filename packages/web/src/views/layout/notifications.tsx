import { type ComponentChildren, createContext, type JSX } from 'preact';
import { useContext, useEffect, useId, useLayoutEffect, useRef } from 'preact/hooks';

import type { Confirmation, Notifications, Shown, UndoableConfirmation } from '../../app/notifications.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { stickyHeaderBottom } from './sticky-header.js';

export const NotificationContext = createContext<Notifications | undefined>(undefined);

export function useNotifications(): Notifications | undefined {
  return useContext(NotificationContext);
}

export function profileConfirmation(profiles: Profiles, message: string): Confirmation | undefined {
  const source = profiles.source.value;
  if (source.kind === 'repository' && profiles.syncUnderWay.value && profiles.listingError.value === undefined) {
    return { message, detail: `Saving to ${source.repository} in the background.` };
  }
  if (
    profiles.sync.value.status === 'failed' ||
    profiles.conflicts.value.length > 0 ||
    profiles.listingError.value !== undefined
  ) {
    return undefined;
  }
  return {
    message,
    detail:
      source.kind === 'repository'
        ? `Synced with ${source.repository}.`
        : source.kind === 'folder'
          ? `Synced with ${source.name}.`
          : 'Available in this tab.',
  };
}

export function useProfileConfirmation(profiles: Profiles): (message: string) => void {
  const notifications = useNotifications();
  return (message) => {
    const confirmation = profileConfirmation(profiles, message);
    if (confirmation !== undefined) {
      notifications?.show(confirmation);
    }
  };
}

export function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

function pageHeading(): HTMLElement | null {
  const heading = document.querySelector<HTMLElement>('main h1');
  if (heading !== null && !heading.hasAttribute('tabindex')) {
    heading.tabIndex = -1;
  }
  return heading;
}

function ConfirmationCopy({ confirmation }: { readonly confirmation: Shown<Confirmation> }): JSX.Element {
  return (
    <div class="toast-copy">
      <strong>{confirmation.message}</strong>
      {confirmation.detail !== undefined && <span class="muted small">{confirmation.detail}</span>}
    </div>
  );
}

interface UndoToastProps {
  readonly confirmation: Shown<UndoableConfirmation>;
  readonly notifications: Notifications;
}

function UndoToast({ confirmation, notifications }: UndoToastProps): JSX.Element {
  const toast = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const undone = useRef(false);
  const copyId = useId();
  useLayoutEffect(() => {
    const element = toast.current;
    if (confirmation.takesFocus) {
      undo.current?.focus({ preventScroll: true });
    }
    return () => {
      if (element?.contains(document.activeElement) !== true) {
        return;
      }
      notifications.resume('focus');
      // What Undo brings back is on the page only after the next render.
      requestAnimationFrame(() => {
        if (isFocusLost()) {
          (confirmation.focusAfterwards() ?? pageHeading())?.focus({ preventScroll: !undone.current });
        }
      });
    };
  }, []);
  return (
    <div class="toast toast-undoable" ref={toast}>
      <div id={copyId}>
        <ConfirmationCopy confirmation={confirmation} />
      </div>
      <div class="toast-actions">
        <button
          class="button button-small"
          type="button"
          ref={undo}
          aria-describedby={copyId}
          onClick={() => {
            undone.current = true;
            notifications.undo(confirmation.id);
          }}
        >
          Undo
        </button>
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label="Dismiss confirmation"
          onClick={() => {
            notifications.dismissUndoable(confirmation.id);
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

interface ToastsProps {
  readonly notifications: Notifications;
  /** What else is in the window's corner, over the confirmations. */
  readonly children?: ComponentChildren;
}

export function Toasts({ notifications, children }: ToastsProps): JSX.Element {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = (): void => {
      const element = region.current;
      if (element === null) {
        return;
      }
      const stored = Number.parseFloat(element.style.getPropertyValue('--corner-clearance'));
      const previous = Number.isFinite(stored) ? stored : 0;
      const edge = Number.parseFloat(getComputedStyle(element).bottom) - previous;
      const height = element.getBoundingClientRect().height;
      // Before the bars are measured, since it can move them.
      document.body.style.setProperty('--corner-room', `${height === 0 ? 0 : height + 16}px`);
      const bottom = window.innerHeight - edge;
      const top = bottom - height;
      const clearance = Math.max(
        0,
        ...Array.from(document.querySelectorAll('.save-bar')).map((bar) => {
          const box = bar.getBoundingClientRect();
          return box.bottom > top && box.top < bottom ? bottom - box.top + 16 : 0;
        }),
      );
      element.style.setProperty(
        '--corner-clearance',
        `${Math.min(clearance, Math.max(0, top - 16 - stickyHeaderBottom()))}px`,
      );
    };
    const resized = new ResizeObserver(place);
    let bars: readonly Element[] = [];
    const visibility = (): void => {
      if (document.hidden) {
        notifications.pause('hidden');
      } else {
        notifications.resume('hidden');
      }
    };
    const modal = (): void => {
      const currentBars = Array.from(document.querySelectorAll('.save-bar'));
      if (currentBars.length !== bars.length || currentBars.some((bar, index) => bar !== bars[index])) {
        resized.disconnect();
        currentBars.forEach((bar) => resized.observe(bar));
        bars = currentBars;
      }
      place();
      if (document.querySelector('dialog[open]') !== null) {
        notifications.pause('dialog');
      } else {
        notifications.resume('dialog');
      }
    };
    const observer = new MutationObserver(modal);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    visibility();
    modal();
    return () => {
      observer.disconnect();
      resized.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('visibilitychange', visibility);
      document.body.style.removeProperty('--corner-room');
      notifications.dispose();
    };
  }, [notifications]);
  const confirmation = notifications.current.value;
  // Undo reads the message out when it takes the focus, so announcing that one as well would say it twice.
  const announced = notifications.undoable.value.filter((undoable) => !undoable.takesFocus);
  return (
    <>
      <p class="visually-hidden" role="status">
        {announced.map((undoable) => undoable.message).join(' ')}
      </p>
      <div class="window-corner" ref={region}>
        {children}
        <div
          class="toasts"
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') {
              notifications.pause('hover');
            }
          }}
          onPointerLeave={() => notifications.resume('hover')}
          onFocusIn={(event) => {
            // A press that moved the focus here isn't someone reading, so the countdown goes on.
            if (event.target instanceof Element && event.target.matches(':focus-visible')) {
              notifications.pause('focus');
            }
          }}
          onFocusOut={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
              notifications.resume('focus');
            }
          }}
        >
          {notifications.undoable.value.map((undoable) => (
            <UndoToast key={undoable.id} confirmation={undoable} notifications={notifications} />
          ))}
          <div class={confirmation === undefined ? undefined : 'toast'}>
            <div role="status" aria-atomic="true">
              {confirmation !== undefined && <ConfirmationCopy key={confirmation.id} confirmation={confirmation} />}
            </div>
            {confirmation !== undefined && (
              <button
                class="button button-quiet button-small"
                type="button"
                aria-label="Dismiss confirmation"
                onClick={() => notifications.dismiss()}
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
