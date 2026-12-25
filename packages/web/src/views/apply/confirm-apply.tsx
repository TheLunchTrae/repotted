import type { ComponentChildren, JSX } from 'preact';

import { FormDialog } from '../layout/form-dialog.js';
import { useModal } from '../layout/shell.js';

interface ConfirmApplyProps {
  readonly heading: string;
  readonly onApply: () => void;
  readonly onClose: () => void;
  /** What applying writes, said under the heading. */
  readonly children: ComponentChildren;
}

export function ConfirmApply({ heading, onApply, onClose, children }: ConfirmApplyProps): JSX.Element {
  const dialog = useModal();
  return (
    <FormDialog
      dialog={dialog}
      heading={heading}
      startsOn="cancel"
      submitLabel="Apply now"
      onSubmit={onApply}
      onClose={onClose}
    >
      {children}
    </FormDialog>
  );
}
