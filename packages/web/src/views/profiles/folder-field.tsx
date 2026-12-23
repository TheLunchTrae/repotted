import type { DefinitionKind } from '@repotted/core';
import type { JSX } from 'preact';

import { libraryFolder } from '../../app/profiles/definition-types.js';

interface FolderFieldProps {
  /** The library the file goes in, or undefined for profiles. */
  readonly kind: DefinitionKind | undefined;
  readonly folders: readonly string[];
  readonly folder: string;
  readonly disabled?: boolean;
  readonly onPick: (folder: string) => void;
}

export function FolderField({ kind, folders, folder, disabled, onPick }: FolderFieldProps): JSX.Element | null {
  if (folders.length === 0) {
    return null;
  }
  const outside = libraryFolder(kind);
  return (
    <label class="form-field">
      <span>Folder</span>
      <select
        class="field"
        disabled={disabled}
        value={folder}
        onChange={(event) => {
          onPick(event.currentTarget.value);
        }}
      >
        <option value={outside}>None</option>
        {folders.map((path) => (
          <option key={path} value={path}>
            {outside === '' ? path : path.slice(outside.length + 1)}
          </option>
        ))}
      </select>
    </label>
  );
}
