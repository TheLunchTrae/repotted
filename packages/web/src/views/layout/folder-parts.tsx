import type { JSX } from 'preact';
import { useCallback } from 'preact/hooks';

import { useDismissibleMenu, useMenuClosedWhenLayoutChanges } from './shell.js';

interface FolderToggleProps {
  readonly name: string;
  readonly count: number;
  readonly open: boolean;
  /** While a search holds every folder open. */
  readonly disabled: boolean;
  readonly onToggle: () => void;
}

export function FolderToggle({ name, count, open, disabled, onToggle }: FolderToggleProps): JSX.Element {
  return (
    <button
      class="folder-toggle"
      type="button"
      title={name}
      aria-expanded={open}
      disabled={disabled}
      onClick={onToggle}
    >
      <svg class="folder-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
      </svg>
      <span class="folder-name">{name}</span>
      <span class="muted count">{count}</span>
    </button>
  );
}

interface FolderSelectButtonProps {
  readonly name: string;
  readonly everySelected: boolean;
  readonly onSelect: () => void;
}

/** A phone has it in the folder's menu instead, so crossing that width hands its focus to the menu. */
export function FolderSelectButton({ name, everySelected, onSelect }: FolderSelectButtonProps): JSX.Element {
  const giveFocusToMenuWhenRemoved = useCallback((button: HTMLButtonElement | null) => {
    if (button === null) {
      return;
    }
    // Ref cleanup runs before the focused control is removed.
    return () => {
      if (button === document.activeElement) {
        button.closest('.folder-heading')?.querySelector<HTMLElement>('.folder-menu > summary')?.focus();
      }
    };
  }, []);
  return (
    <button
      class="button button-quiet button-small folder-select"
      ref={giveFocusToMenuWhenRemoved}
      type="button"
      aria-label={`${everySelected ? 'Deselect all in' : 'Select all in'} ${name}`}
      onClick={onSelect}
    >
      {everySelected ? 'Deselect all' : 'Select all'}
    </button>
  );
}

interface FolderMenuProps {
  /** Tells the folder apart from the others, as its button's label does. */
  readonly name: string;
  readonly phone: boolean;
  /** In the menu on a phone alone, whose heading has no room for a button. */
  readonly onSelect: (() => void) | undefined;
  readonly everySelected: boolean;
  readonly actions: readonly { readonly label: string; readonly onPick: () => void }[];
}

export function FolderMenu({ name, phone, onSelect, everySelected, actions }: FolderMenuProps): JSX.Element {
  const menu = useDismissibleMenu();
  useMenuClosedWhenLayoutChanges(menu, phone);
  const close = (): void => {
    if (menu.current !== null) {
      menu.current.open = false;
    }
  };
  return (
    <details class="menu folder-menu" ref={menu}>
      <summary class="button button-quiet button-small" aria-label={`Edit ${name}`}>
        {phone ? '⋯' : 'Edit'}
      </summary>
      <div class="menu-panel menu-panel-end">
        {phone && onSelect !== undefined && (
          <button
            class="menu-item"
            type="button"
            aria-label={`${everySelected ? 'Deselect all in' : 'Select all in'} ${name}`}
            onClick={() => {
              close();
              menu.current?.querySelector('summary')?.focus();
              onSelect();
            }}
          >
            {everySelected ? 'Deselect all in folder' : 'Select all in folder'}
          </button>
        )}
        {actions.map(({ label, onPick }) => (
          <button
            key={label}
            class="menu-item"
            type="button"
            onClick={() => {
              close();
              onPick();
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </details>
  );
}

/** What a `FolderPicker` answers for a new folder, which no folder's name can be. */
export const newFolderChoice = '\u0000new';
const unchosen = '\u0000unchosen';

interface FolderPickerProps {
  readonly id: string;
  readonly folders: readonly string[];
  readonly nameOf?: (folder: string) => string;
  /** What it answers for no folder. */
  readonly noFolder: string;
  readonly value: string | undefined;
  readonly describedBy?: string | undefined;
  readonly onChange: (value: string) => void;
}

export function FolderPicker({
  id,
  folders,
  nameOf = (folder) => folder,
  noFolder,
  value,
  describedBy,
  onChange,
}: FolderPickerProps): JSX.Element {
  return (
    <select
      id={id}
      class="field"
      value={value ?? unchosen}
      aria-describedby={describedBy}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
    >
      {value === undefined && (
        <option value={unchosen} disabled>
          Choose a folder
        </option>
      )}
      <option value={noFolder}>No folder</option>
      {folders.map((folder) => (
        <option key={folder} value={folder}>
          {nameOf(folder)}
        </option>
      ))}
      <option value={newFolderChoice}>New folder…</option>
    </select>
  );
}
