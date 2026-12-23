import type { JSX } from 'preact';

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
