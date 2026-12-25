import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';

import type { OwnerChoice, ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { CancelButton } from '../layout/shell.js';
import { TextList } from '../layout/text-list.js';
import { RadioChoice } from './radio-choice.js';

export const ownerChoices: readonly { readonly type: OwnerChoice; readonly label: string; readonly help: string }[] = [
  { type: 'user', label: 'Personal accounts', help: 'Settings only organizations have stay hidden.' },
  {
    type: 'organization',
    label: 'Organizations',
    help: 'Every setting. The ones only GitHub Enterprise Cloud has are marked.',
  },
  {
    type: 'any',
    label: 'Any owner',
    help: "For a profile that both kinds use. GitHub skips what a repository's owner doesn't have.",
  },
];

interface OwnerTypeProps {
  readonly editor: ProfileEditor;
  readonly profiles: Profiles;
  readonly onClose: () => void;
}

export function OwnerTypeDialog({ editor, profiles, onClose }: OwnerTypeProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const dialog = useRef<HTMLDialogElement>(null);
  const current: OwnerChoice = editor.ownerType.value ?? 'any';
  const [picked, setPicked] = useState<OwnerChoice>(current);
  const [changing, changeOwner] = usePendingAction();
  useEffect(() => {
    // The dialog shows why its own change failed, not what an earlier save left in the bar behind it.
    editor.saveError.value = undefined;
    dialog.current?.showModal();
  }, [editor]);
  const from = editor.ownerTypeFrom.value;
  const leaving = editor.ownerLeaving(picked);
  const label = ownerChoices.find((choice) => choice.type === picked)?.label ?? '';
  const error = editor.saveError.value;
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="owner-heading"
      onCancel={(event) => {
        // Escape would hide why a change under way failed.
        if (changing) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'change') {
            // The dialog stays until the change is written, so a refusal shows here.
            event.preventDefault();
            run(
              changeOwner(() =>
                profiles.changeOwnerType(picked).then(() => {
                  if (editor.saveError.value === undefined) {
                    confirm('Profile owner type saved.');
                    dialog.current?.close();
                  }
                }),
              ),
            );
          }
        }}
      >
        <h2 id="owner-heading">Who the profile is for</h2>
        {from !== undefined && <p class="notice">{from} sets the type, so it is changed there.</p>}
        <fieldset class="choices" disabled={from !== undefined}>
          <legend class="visually-hidden">Owner type</legend>
          {ownerChoices.map(({ type, label: title, help }) => (
            <RadioChoice
              key={type}
              name="owner-type"
              title={title}
              help={help}
              checked={picked === type}
              onPick={() => setPicked(type)}
            />
          ))}
        </fieldset>
        {picked !== current && leaving.length > 0 && (
          <div class="notice notice-drift">
            <p>
              {label} don't have {leaving.length === 1 ? '1 thing' : `${leaving.length} things`} this profile sets.
              Changing the type leaves {leaving.length === 1 ? 'it' : 'them'} not managed:
            </p>
            <TextList items={leaving} />
          </div>
        )}
        {editor.dirty.value && <p class="muted small">Save or reset your changes to change the type.</p>}
        <ProblemNotice>{error}</ProblemNotice>
        <div class="form-actions">
          <CancelButton dialog={dialog} disabled={changing} />
          <PendingButton
            pending={changing}
            class="button button-primary"
            type="submit"
            value="change"
            disabled={picked === current || from !== undefined || !editor.canChangeOwnerType.value}
          >
            Change to {label.toLowerCase()}
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}
