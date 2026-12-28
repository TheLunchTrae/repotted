import { stickyHeaderBottom } from './sticky-header.js';

export interface PointerSpot {
  readonly clientX: number;
  readonly clientY: number;
}

interface GripDragSteps {
  readonly onStart: () => void;
  readonly onMove: (spot: PointerSpot) => void;
  readonly onDrop: (spot: PointerSpot) => void;
  readonly onCancel: () => void;
}

/** So a tap on the grip, which always slips a little, drags nothing. */
const slipInPixels = 5;
const scrollZoneInPixels = 72;
const slowestScroll = 120;
const fastestScroll = 900;
const gapToFinger = 20;
const gapToEdge = 8;

function scrollerAround(element: Element): Element | undefined {
  for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    if (ancestor.scrollHeight > ancestor.clientHeight && /auto|scroll/u.test(getComputedStyle(ancestor).overflowY)) {
      return ancestor;
    }
    if (ancestor instanceof HTMLDialogElement) {
      return undefined;
    }
  }
  return document.scrollingElement ?? undefined;
}

/** What a pinch or the phone's keyboard leaves in view. */
function visibleArea(): { readonly top: number; readonly bottom: number; readonly right: number } {
  const { offsetTop, offsetLeft, width, height } = visualViewport ?? {
    offsetTop: 0,
    offsetLeft: 0,
    width: innerWidth,
    height: innerHeight,
  };
  return { top: offsetTop, bottom: offsetTop + height, right: offsetLeft + width };
}

/** In pixels a second, faster the nearer the pointer is to the edge. */
function scrollSpeed(scroller: Element, pointerY: number, pressedY: number): number {
  const edges =
    scroller === document.scrollingElement
      ? { top: stickyHeaderBottom(), bottom: innerHeight }
      : scroller.getBoundingClientRect();
  const visible = visibleArea();
  const top = Math.max(edges.top, visible.top);
  const bottom = Math.min(edges.bottom, visible.bottom);
  const speedAt = (distanceFromEdge: number): number =>
    distanceFromEdge >= scrollZoneInPixels
      ? 0
      : slowestScroll + (fastestScroll - slowestScroll) * Math.min(1 - distanceFromEdge / scrollZoneInPixels, 1);
  // A row picked up near an edge scrolls nothing until it goes toward that edge.
  if (pointerY < pressedY) {
    return -speedAt(pointerY - top);
  }
  return pointerY > pressedY ? speedAt(bottom - pointerY) : 0;
}

function showDragLabel(text: string, stopped: AbortSignal): (spot: PointerSpot) => void {
  const label = document.createElement('div');
  label.className = 'drag-label';
  label.textContent = text;
  label.ariaHidden = 'true';
  label.popover = 'manual';
  document.body.append(label);
  label.showPopover();
  const { offsetWidth, offsetHeight } = label;
  stopped.addEventListener('abort', () => {
    label.remove();
  });
  return ({ clientX, clientY }) => {
    const { top, right } = visibleArea();
    label.style.left = `${Math.min(clientX + gapToFinger, right - offsetWidth - gapToEdge)}px`;
    label.style.top = `${Math.max(clientY - gapToFinger - offsetHeight, top + gapToEdge)}px`;
  };
}

/**
 * Drags the row that `grip` is in with pointer events. The browser's own drag
 * and drop starts with a long press on a touch screen, which already opens a
 * link's menu there.
 */
export function dragByGrip(
  pressed: PointerEvent,
  grip: Element,
  label: string,
  steps: GripDragSteps,
  stopped: AbortSignal,
): void {
  const { pointerId, clientX: pressedX, clientY: pressedY } = pressed;
  const { left, width } = (grip.parentElement ?? grip).getBoundingClientRect();
  const rowMiddle = left + width / 2;
  const scroller = scrollerAround(grip);
  let pointer: PointerSpot = pressed;
  let moveLabel: ((spot: PointerSpot) => void) | undefined;

  // The grip is at the start of its row, and a folder inside another starts further in than the finger is.
  const spot = (): PointerSpot => ({ clientX: Math.max(pointer.clientX, rowMiddle), clientY: pointer.clientY });

  let lastFrame: number | undefined;
  let distanceToScroll = 0;
  const scrollNearEdges = (now: number): void => {
    if (stopped.aborted || scroller === undefined) {
      return;
    }
    const seconds = Math.min(now - (lastFrame ?? now), 100) / 1000;
    lastFrame = now;
    distanceToScroll += scrollSpeed(scroller, pointer.clientY, pressedY) * seconds;
    // Safari drops the fraction of a pixel, which is much of a slow scroll at 120 frames a second.
    const wholePixels = Math.trunc(distanceToScroll);
    distanceToScroll -= wholePixels;
    const before = scroller.scrollTop;
    scroller.scrollTop += wholePixels;
    if (scroller.scrollTop !== before) {
      steps.onMove(spot());
    }
    requestAnimationFrame(scrollNearEdges);
  };

  const onPointer = (type: 'pointermove' | 'pointerup' | 'pointercancel', handle: () => void): void => {
    document.addEventListener(
      type,
      (event) => {
        if (event.pointerId === pointerId) {
          pointer = event;
          handle();
        }
      },
      { signal: stopped },
    );
  };
  onPointer('pointermove', () => {
    if (moveLabel === undefined) {
      if (Math.hypot(pointer.clientX - pressedX, pointer.clientY - pressedY) < slipInPixels) {
        return;
      }
      moveLabel = showDragLabel(label, stopped);
      steps.onStart();
      requestAnimationFrame(scrollNearEdges);
    }
    moveLabel(pointer);
    steps.onMove(spot());
  });
  onPointer('pointerup', () => {
    if (moveLabel === undefined) {
      steps.onCancel();
    } else {
      steps.onDrop(spot());
    }
  });
  onPointer('pointercancel', steps.onCancel);
  // A mouse on a tablet would select the text it passes.
  document.addEventListener(
    'selectstart',
    (event) => {
      event.preventDefault();
    },
    { signal: stopped },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        // Or a dialog that the row is in would close too.
        event.preventDefault();
        steps.onCancel();
      }
    },
    { signal: stopped },
  );

  // The grip could leave the page during the drag, as when a sync draws its row again, and take the events with it.
  document.documentElement.setPointerCapture(pointerId);
}
