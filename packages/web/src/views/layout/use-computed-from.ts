import { computed } from '@preact/signals';
import { useMemo } from 'preact/hooks';

/** Unlike `useComputed`, it computes again when an input that isn't a signal changes. */
export function useComputedFrom<Value extends boolean | string | undefined>(
  compute: () => Value,
  inputs: readonly unknown[],
): Value {
  return useMemo(() => computed(compute), inputs).value;
}
