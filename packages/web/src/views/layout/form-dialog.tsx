import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useId } from 'preact/hooks';

import { PendingButton } from './pending-button.js';
import { ProblemNotice } from './problem-notice.js';
import { CancelButton } from './shell.js';

interface FormDialogProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly heading: string;
  readonly children: ComponentChildren;
  /** Where the keyboard is as the dialog opens, by default its first field. On Cancel, Enter submits only on the button that does. */
  readonly startsOn?: 'cancel' | 'submit';
  readonly cancelLabel?: string;
  /** Undefined when closing is the only answer. */
  readonly submitLabel: string | undefined;
  readonly isDestructive?: boolean;
  readonly submitDisabled?: boolean;
  /** For work that outlasts the press: whether it is under way, which keeps the dialog open to show why it failed. */
  readonly pending?: boolean;
  readonly problem?: string | undefined;
  /** The dialog closes after it, unless it prevents that, as work that outlasts the press does. */
  readonly onSubmit: (event: Event) => void;
  readonly onClose: () => void;
}

export function FormDialog({
  dialog,
  heading,
  children,
  startsOn,
  cancelLabel,
  submitLabel,
  isDestructive = false,
  submitDisabled,
  pending,
  problem,
  onSubmit,
  onClose,
}: FormDialogProps): JSX.Element {
  const headingId = useId();
  const submitButton = {
    class: isDestructive ? 'button button-danger' : 'button button-primary',
    type: 'submit',
    disabled: submitDisabled,
    autofocus: startsOn === 'submit',
  } as const;
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby={headingId}
      onCancel={(event) => {
        if (pending === true) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
    >
      <form
        method="dialog"
        onSubmit={onSubmit}
        onKeyDown={(event) => {
          if (startsOn === 'cancel' && event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
          }
        }}
      >
        <h2 id={headingId}>{heading}</h2>
        {children}
        <ProblemNotice>{problem}</ProblemNotice>
        <div class="form-actions">
          <CancelButton dialog={dialog} disabled={pending} autofocus={startsOn === 'cancel'}>
            {cancelLabel}
          </CancelButton>
          {submitLabel === undefined ? null : pending === undefined ? (
            <button {...submitButton}>{submitLabel}</button>
          ) : (
            <PendingButton {...submitButton} pending={pending}>
              {submitLabel}
            </PendingButton>
          )}
        </div>
      </form>
    </dialog>
  );
}
