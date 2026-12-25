import type { GitHub, Method } from '../../src/github/client.js';

/** Passes requests on to `github`, but each that `waits` names only after `release`. `entered` is the first one's arrival. */
export function holdRequests(
  github: GitHub,
  waits: (method: Method, path: string) => boolean = () => true,
): GitHub & { readonly entered: Promise<undefined>; readonly release: () => void } {
  const entered = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  return {
    entered: entered.promise,
    release: () => {
      released.resolve(undefined);
    },
    request: async (method, path, body) => {
      if (waits(method, path)) {
        entered.resolve(undefined);
        await released.promise;
      }
      return github.request(method, path, body);
    },
  };
}
