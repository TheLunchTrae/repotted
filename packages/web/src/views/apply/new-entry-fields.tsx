import { visibleText } from '@repotted/core';
import type { JSX } from 'preact';

import type { NewEntryField } from '../../app/apply/new-entry-fields.js';

interface NewEntryFieldsProps {
  /** Undefined for a row that makes nothing. */
  readonly fields: readonly NewEntryField[] | undefined;
}

export function NewEntryFields({ fields = [] }: NewEntryFieldsProps): JSX.Element | null {
  return fields.length === 0 ? null : (
    <ul class="new-entry-fields" role="list">
      {fields.map(({ key, value }, index) => (
        // A row's fields are made once and never move, so each is known by its place.
        <li key={index}>
          <span class="mono small muted">{visibleText(key)}</span>
          <span class="compare-wanted">{visibleText(value)}</span>
        </li>
      ))}
    </ul>
  );
}
