import type { SecretPlace } from '@repotted/core';
import type { ComponentChildren, JSX } from 'preact';

import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { dateOfSecret } from '../../app/profile-editor/secret-names.js';
import { focusFirstButtonIn } from '../layout/focus-first-button.js';

export function WhatExistingSecretsAre(): JSX.Element {
  return (
    <p class="muted small">
      GitHub never shows a secret's value, so these are names. Each one stays as it is unless you replace or delete it.
    </p>
  );
}

interface SecretAction {
  readonly label: string;
  readonly act: () => void;
}

/** A secret the repository or one of its environments has, or one the apply adds to it. */
export function ExistingSecretRow({
  editor,
  place,
  shownName,
  isOnGitHub,
  isDeleted,
  onDelete,
  onPutBack,
  selectBox,
  disabled = false,
  rowKey,
  children,
}: {
  readonly editor: ProfileEditor;
  readonly place: SecretPlace;
  /** In place of a name that looks like a secret's value, which is never repeated. */
  readonly shownName: string;
  readonly isOnGitHub: boolean;
  readonly isDeleted: boolean;
  readonly onDelete: () => void;
  readonly onPutBack: () => void;
  readonly selectBox?: JSX.Element;
  readonly disabled?: boolean;
  /** Tells the row apart, so going to the secret can find it. */
  readonly rowKey?: string;
  /** What is wrong with it. */
  readonly children?: ComponentChildren;
}): JSX.Element {
  const isReplaced = editor.isSecretToReplace(place);
  const setAt = editor.secretSetAt(place);
  const actions: readonly SecretAction[] = isDeleted
    ? [{ label: 'Put it back', act: onPutBack }]
    : !isOnGitHub
      ? [{ label: 'Remove', act: onDelete }]
      : isReplaced
        ? [
            {
              label: 'Keep as it is',
              act: () => {
                editor.setSecretToReplace(place, false);
              },
            },
          ]
        : [
            {
              label: 'Replace',
              act: () => {
                editor.setSecretToReplace(place, true);
              },
            },
            { label: 'Delete', act: onDelete },
          ];
  return (
    <li class={`${selectBox === undefined ? '' : 'selectable-row '}entry-row secret-name-row`} data-entry-row={rowKey}>
      {selectBox}
      <div class="secret-name">
        <span class={`row-name mono${isDeleted ? ' struck' : ''}`}>{shownName}</span>
        <span class="muted small">
          {isDeleted
            ? 'Applying deletes it from GitHub.'
            : isReplaced || !isOnGitHub
              ? 'You enter its value on the review.'
              : `Stays as it is.${setAt === undefined ? '' : ` Set ${dateOfSecret(setAt)}.`}`}
        </span>
        {isDeleted ? (
          <span class="pill pill-remove">Deleted</span>
        ) : isOnGitHub ? (
          isReplaced && <span class="pill pill-drift">New value</span>
        ) : (
          <span class="pill pill-new">New</span>
        )}
        {children}
      </div>
      {actions.map(({ label, act }, index) => (
        <button
          key={index}
          class="button button-quiet button-small"
          type="button"
          aria-label={`${label}: ${shownName}`}
          disabled={disabled}
          onClick={(event) => {
            const own = event.currentTarget.closest('li');
            focusFirstButtonIn(isOnGitHub ? own : own?.nextElementSibling);
            act();
          }}
        >
          {label}
        </button>
      ))}
    </li>
  );
}
