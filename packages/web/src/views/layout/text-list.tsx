import { visibleText } from '@repotted/core';
import type { JSX } from 'preact';

export function TextList({ items }: { readonly items: readonly string[] }): JSX.Element {
  return (
    <ul>
      {items.map((item) => (
        <li key={item}>{visibleText(item)}</li>
      ))}
    </ul>
  );
}
