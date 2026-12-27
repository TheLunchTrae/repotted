import { effect } from '@preact/signals';

/** Resolves once `condition`, which reads signals, is true. */
export async function until(condition: () => boolean): Promise<void> {
  const met = Promise.withResolvers<undefined>();
  const stop = effect(() => {
    if (condition()) {
      met.resolve(undefined);
    }
  });
  await met.promise;
  stop();
}
