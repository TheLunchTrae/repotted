const longestTurnMs = 12;

/**
 * Awaited between the pieces of work that waits on nothing outside the page, so
 * that the page can paint and answer taps meanwhile. A timer would do the same,
 * but waits a second or more in a hidden tab.
 */
export function pageTurns(): () => Promise<void> {
  let turnBegan = -Infinity;
  return async () => {
    if (performance.now() - turnBegan < longestTurnMs) {
      return;
    }
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.addEventListener('message', () => {
        port1.close();
        resolve();
      });
      port1.start();
      port2.postMessage(undefined);
    });
    turnBegan = performance.now();
  };
}
