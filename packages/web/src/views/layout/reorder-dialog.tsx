import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { OrderedList } from './ordered-list.js';
import { PendingButton, usePendingAction } from './pending-button.js';
import { run } from './run.js';
import { CancelButton, useModal } from './shell.js';

export interface ReorderItem {
  readonly key: string;
  readonly name: string;
}

interface Props {
  readonly folderName: string;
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
  folderName,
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
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="reorder-heading"
      onCancel={(event) => {
        // Escape would hide why a change under way failed.
        if (saving) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'save') {
            event.preventDefault();
            run(save(submit));
          }
        }}
      >
        <h2 id="reorder-heading">Reorder {folderName}</h2>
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
        {problem !== undefined && (
          <p class="notice notice-problem" role="alert">
            {problem}
          </p>
        )}
        <div class="form-actions">
          <CancelButton dialog={dialog} disabled={saving} />
          <PendingButton
            pending={saving}
            class="button button-primary"
            type="submit"
            value="save"
            disabled={!isChanged || disabled}
          >
            Save order
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}
