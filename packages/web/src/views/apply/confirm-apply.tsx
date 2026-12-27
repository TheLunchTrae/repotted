import type { ComponentChildren, JSX } from 'preact';

import type { ReviewedSecret } from '../../app/apply/secret-groups.js';
import { secretInWords } from '../../app/apply/secret-values.js';
import { FormDialog } from '../layout/form-dialog.js';
import { useModal } from '../layout/shell.js';

interface ConfirmApplyProps {
  readonly heading: string;
  readonly onApply: () => void;
  readonly onClose: () => void;
  /** What applying writes, said under the heading. */
  readonly children: ComponentChildren;
}

function listed(secrets: readonly ReviewedSecret[]): string {
  return new Intl.ListFormat('en').format(secrets.map(secretInWords));
}

/** For one repository. */
export function WhatIsWritten({
  changes,
  secrets,
}: {
  readonly changes: number;
  readonly secrets: readonly ReviewedSecret[];
}): JSX.Element {
  const replaced = secrets.filter((secret) => secret.state === 'set');
  return (
    <>
      <p>
        {changes > 0 &&
          `This writes ${changes === 1 ? 'the 1 change' : `the ${changes} changes`} you reviewed to the repository on GitHub. `}
        {secrets.length > 0 && `${changes > 0 ? 'Then it' : 'This'} sets ${listed(secrets)} on GitHub. `}
        Repotted checks the repository first, and writes nothing if its settings changed since the review.
        {secrets.length > 0 && ' A secret that was set, changed or deleted since then is left as it is.'}
      </p>
      {replaced.length > 0 && (
        <p>
          Replaces {listed(replaced)}. GitHub can't bring the old {replaced.length === 1 ? 'value' : 'values'} back.
        </p>
      )}
    </>
  );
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
