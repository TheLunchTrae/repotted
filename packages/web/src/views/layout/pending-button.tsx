import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

export function usePendingAction(): readonly [boolean, (work: () => Promise<unknown>) => Promise<void>] {
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  return [
    pending,
    async (work) => {
      if (running.current) {
        return;
      }
      running.current = true;
      setPending(true);
      try {
        await work();
      } finally {
        running.current = false;
        setPending(false);
      }
    },
  ];
}

type PendingButtonProps = JSX.IntrinsicElements['button'] & {
  readonly pending: boolean;
};

export function PendingButton({ pending, children, disabled, onClick, ...props }: PendingButtonProps): JSX.Element {
  const label = useRef(children);
  if (!pending) {
    label.current = children;
  }
  const blocked = pending || disabled === true || props['aria-disabled'] === true || props['aria-disabled'] === 'true';
  return (
    <button
      {...props}
      disabled={pending ? false : disabled}
      aria-disabled={blocked || undefined}
      aria-busy={pending || undefined}
      onClick={(event) => {
        if (blocked) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      <span class="pending-label">
        <span aria-hidden={pending}>{label.current}</span>
        <span class="pending-label-busy" aria-hidden={!pending}>
          <span class="pending-spinner" aria-hidden="true" />
          {label.current}
        </span>
      </span>
    </button>
  );
}
