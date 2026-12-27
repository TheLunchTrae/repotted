import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { FormDialog } from './form-dialog.js';
import { OrderedList } from './ordered-list.js';
import { usePendingAction } from './pending-button.js';
import { run } from './run.js';
import { useModal } from './shell.js';

export interface ReorderItem {
  readonly key: string;
  readonly name: string;
}

interface Props {
  /** As its heading says after Reorder. */
  readonly whatIsReordered: string;
  readonly byName: readonly ReorderItem[];
  /** The same items in the order chosen earlier, if one was. */
  readonly chosen: readonly ReorderItem[] | undefined;
  /** What the order changes, and what it doesn't. */
  readonly note: string;
  readonly disabled?: boolean;
  /** With the keys in order, or undefined for by name. Answers why it couldn't. */
  readonly onSave: (keys: readonly string[] | undefined) => Promise<string | undefined> | undefined;
  readonly onClose: () => void;
}

export function ReorderDialog({
  whatIsReordered,
  byName,
  chosen,
  note,
  disabled = false,
  onSave,
  onClose,
}: Props): JSX.Element {
  const dialog = useModal();
  // As the dialog opened, so a sync under it doesn't move what is being put in order.
  const [opened] = useState({ byName, chosen });
  const [ordered, setOrdered] = useState(chosen);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [saving, save] = usePendingAction();
  const isChanged =
    ordered?.length !== opened.chosen?.length ||
    ordered?.some((item, index) => item.key !== opened.chosen?.[index]?.key) === true;
  const submit = async (): Promise<void> => {
    const failure = await onSave(ordered?.map((item) => item.key));
    setProblem(failure);
    if (failure === undefined) {
      dialog.current?.close();
    }
  };
  return (
    <FormDialog
      dialog={dialog}
      heading={`Reorder ${whatIsReordered}`}
      submitLabel="Save order"
      submitDisabled={!isChanged || disabled}
      pending={saving}
      problem={problem}
      onSubmit={(event) => {
        event.preventDefault();
        run(save(submit));
      }}
      onClose={onClose}
    >
      <p class="muted small">{note}</p>
      <OrderedList
        items={ordered ?? opened.byName}
        off={saving}
        onChange={(keys) => {
          setOrdered(
            keys.map((key) => opened.byName.find((item) => item.key === key)).filter((item) => item !== undefined),
          );
        }}
      />
      <button
        class="button button-quiet button-small reorder-by-name"
        type="button"
        aria-disabled={ordered === undefined || saving ? 'true' : undefined}
        onClick={() => {
          if (!saving) {
            setOrdered(undefined);
          }
        }}
      >
        Sort A to Z
      </button>
    </FormDialog>
  );
}
