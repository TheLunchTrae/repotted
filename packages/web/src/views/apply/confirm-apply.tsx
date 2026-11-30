import type { ComponentChildren, JSX } from 'preact';

import { useModal } from '../layout/shell.js';

interface ConfirmApplyProps {
  readonly headingId: string;
  readonly heading: string;
  readonly onApply: () => void;
  readonly onClose: () => void;
  /** What applying writes, said under the heading. */
  readonly children: ComponentChildren;
}

/** Asks before a reviewed apply writes anything to GitHub. */
export function ConfirmApply({ headingId, heading, onApply, onClose, children }: ConfirmApplyProps): JSX.Element {
  const dialog = useModal();
  return (
    <dialog class="dialog" ref={dialog} aria-labelledby={headingId} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'apply') {
            onApply();
          }
        }}
      >
        <h2 id={headingId}>{heading}</h2>
        {children}
        <div class="form-actions">
          {/* The dialog opens with the keyboard on Cancel, so Enter never applies by itself. */}
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              dialog.current?.close('cancel');
            }}
            autofocus
          >
            Cancel
          </button>
          <button class="button button-primary" type="submit" value="apply">
            Apply now
          </button>
        </div>
      </form>
    </dialog>
  );
}
