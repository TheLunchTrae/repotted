import type { ComponentChildren, JSX } from 'preact';

import type { SecretToSet } from '../../app/apply/batch-secrets.js';
import type { Deletion } from '../../app/apply/deletions.js';
import type { SecretToWrite } from '../../app/apply/secret-groups.js';
import { fillersInWords, secretInWords, secretPlaceKey } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
import { FormDialog } from '../layout/form-dialog.js';
import { useModal } from '../layout/shell.js';
import { TextList } from '../layout/text-list.js';

interface ConfirmApplyProps {
  readonly heading: string;
  /** Named one by one, since GitHub can't bring them back. */
  readonly deletions?: readonly Deletion[];
  readonly onApply: () => void;
  readonly onClose: () => void;
  /** What applying writes, said under the heading. */
  readonly children: ComponentChildren;
}

function inWords(items: readonly string[]): string {
  return new Intl.ListFormat('en').format(items);
}

function listed(secrets: readonly SecretToWrite[]): string {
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
  changesIncludeSecrets = false,
  secrets,
  unusedValues,
}: {
  readonly changes: number;
  /** Each secret is one of the changes, where the edits are of what the repository has. */
  readonly changesIncludeSecrets?: boolean;
  readonly secrets: readonly SecretToWrite[];
  readonly unusedValues: number;
}): JSX.Element {
  const replaced = secrets.filter((secret) => secret.state === 'set');
  const fillers = secrets.filter((secret) => secret.getsFiller);
  return (
    <>
      <p>
        {changes > 0 &&
          `This writes ${changes === 1 ? 'the 1 change' : `the ${changes} changes`} you reviewed to the repository on GitHub${
            changesIncludeSecrets && secrets.length > 0
              ? `, with ${secrets.length === 1 ? 'a value' : 'values'} for ${listed(secrets)}`
              : ''
          }. `}
        {!changesIncludeSecrets &&
          secrets.length > 0 &&
          `${changes > 0 ? 'Then it' : 'This'} sets ${listed(secrets)} on GitHub. `}
        {fillers.length > 0 && `${listed(fillers)} ${fillers.length === 1 ? 'gets' : 'get'} a filler value. `}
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

/** Each secret once, or twice when some get filler, with the repositories, named up to a few or all of them. */
function withRepositories(secrets: readonly SecretToSet[], mostNamed: number): string[] {
  return [...Map.groupBy(secrets, ({ secret }) => `${secretPlaceKey(secret)} ${secret.getsFiller}`).values()].flatMap(
    (ofSecret) => {
      const [first] = ofSecret;
      const repositories = ofSecret.map(({ repository }) => repository);
      return first === undefined
        ? []
        : [
            `${secretInWords(first.secret)} in ${
              repositories.length > mostNamed
                ? counted(repositories.length, 'repository', 'repositories')
                : inWords(repositories)
            }${first.secret.getsFiller ? ', with a filler value' : ''}`,
          ];
    },
  );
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
  const fillers = secrets.filter(({ secret }) => secret.getsFiller).length;
  const what = [
    ...(hasChanges ? ['writes the changes you reviewed'] : []),
    ...(secrets.length > 0
      ? [`sets ${counted(secrets.length, 'secret')}${fillersInWords(secrets.length, fillers)}`]
      : []),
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

export function ConfirmApply({ heading, deletions = [], onApply, onClose, children }: ConfirmApplyProps): JSX.Element {
  const dialog = useModal();
  return (
    <FormDialog
      dialog={dialog}
      heading={heading}
      startsOn="cancel"
      submitLabel={deletions.length === 0 ? 'Apply now' : `Delete ${deletions.length} and apply`}
      isDestructive={deletions.length > 0}
      onSubmit={onApply}
      onClose={onClose}
    >
      {children}
      {deletions.length > 0 && (
        <>
          <p>
            <strong>
              It deletes {deletions.length === 1 ? 'this' : 'these'} from GitHub, which can't bring{' '}
              {deletions.length === 1 ? 'it' : 'them'} back:
            </strong>
          </p>
          <ul>
            {deletions.map(({ kind, name, more }) => (
              <li key={`${kind} ${name} ${more}`}>
                {kind} <strong>{name}</strong>
                {more}
              </li>
            ))}
          </ul>
        </>
      )}
    </FormDialog>
  );
}
