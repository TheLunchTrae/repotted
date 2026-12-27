import type { ComponentChildren, JSX } from 'preact';

import type { SecretToSet } from '../../app/apply/batch-secrets.js';
import type { ReviewedSecret } from '../../app/apply/secret-groups.js';
import { secretInWords, secretPlaceKey } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
import { FormDialog } from '../layout/form-dialog.js';
import { useModal } from '../layout/shell.js';
import { TextList } from '../layout/text-list.js';

interface ConfirmApplyProps {
  readonly heading: string;
  readonly onApply: () => void;
  readonly onClose: () => void;
  /** What applying writes, said under the heading. */
  readonly children: ComponentChildren;
}

function inWords(items: readonly string[]): string {
  return new Intl.ListFormat('en').format(items);
}

function listed(secrets: readonly ReviewedSecret[]): string {
  return inWords(secrets.map(secretInWords));
}

export function unusedValuesInWords(unused: number): string {
  return unused === 0 ? '' : `${counted(unused, 'value')} you entered ${unused === 1 ? "isn't" : "aren't"} used.`;
}

function UnusedValues({ amount }: { readonly amount: number }): JSX.Element | null {
  return amount === 0 ? null : <p>{unusedValuesInWords(amount)}</p>;
}

/** For one repository. */
export function WhatIsWritten({
  changes,
  secrets,
  unusedValues,
}: {
  readonly changes: number;
  readonly secrets: readonly ReviewedSecret[];
  readonly unusedValues: number;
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
      <UnusedValues amount={unusedValues} />
    </>
  );
}

/** Each secret once, with the repositories, named up to a few or all of them. */
function withRepositories(secrets: readonly SecretToSet[], mostNamed: number): string[] {
  return [...Map.groupBy(secrets, ({ secret }) => secretPlaceKey(secret)).values()].flatMap((ofSecret) => {
    const [first] = ofSecret;
    const repositories = ofSecret.map(({ repository }) => repository);
    return first === undefined
      ? []
      : [
          `${secretInWords(first.secret)} in ${
            repositories.length > mostNamed
              ? counted(repositories.length, 'repository', 'repositories')
              : inWords(repositories)
          }`,
        ];
  });
}

/** For several repositories. A value that is replaced is gone, so every repository that loses one is named. */
export function WhatIsWrittenToSeveral({
  hasChanges,
  secrets,
  unusedValues,
}: {
  readonly hasChanges: boolean;
  readonly secrets: readonly SecretToSet[];
  readonly unusedValues: number;
}): JSX.Element {
  const replaced = secrets.filter(({ secret }) => secret.state === 'set');
  const what = [
    ...(hasChanges ? ['writes the changes you reviewed'] : []),
    ...(secrets.length > 0 ? [`sets ${counted(secrets.length, 'secret')}`] : []),
  ].join(' and ');
  return (
    <>
      <p>
        This {what}, one repository at a time. Repotted checks each on GitHub first, and writes nothing to one whose
        settings changed since the review.
        {secrets.length > 0 && ' A secret that was set, changed or deleted since then is left as it is.'}
      </p>
      {secrets.length > 0 && (
        <>
          <p>Secrets it sets:</p>
          <TextList items={withRepositories(secrets, 3)} />
        </>
      )}
      {replaced.length > 0 && (
        <>
          <p>
            It replaces {counted(replaced.length, 'value')}. GitHub can't bring the old{' '}
            {replaced.length === 1 ? 'value' : 'values'} back:
          </p>
          <TextList items={withRepositories(replaced, replaced.length)} />
        </>
      )}
      <UnusedValues amount={unusedValues} />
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
