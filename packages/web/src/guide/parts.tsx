import type { ComponentChildren, JSX } from 'preact';

import { guideAddress, type GuideSlug } from './page.js';

/** The words on a control, a page, or a status, as the app shows them. */
export function Ui({ children }: { readonly children: ComponentChildren }): JSX.Element {
  return <strong>{children}</strong>;
}

/** A link to a page of the guide, or to a part of one, by the part's id. */
export function GuideLink({
  to,
  part,
  children,
}: {
  readonly to: GuideSlug;
  readonly part?: string;
  readonly children: ComponentChildren;
}): JSX.Element {
  return <a href={`${guideAddress(to)}${part === undefined ? '' : `#${part}`}`}>{children}</a>;
}

export function Note({ children }: { readonly children: ComponentChildren }): JSX.Element {
  return <div class="guide-note">{children}</div>;
}

export function Steps({ children }: { readonly children: ComponentChildren }): JSX.Element {
  return <ol class="guide-steps">{children}</ol>;
}

/** A block of code that scrolls sideways on its own, so it takes the keyboard's focus to be scrolled with. */
export function CodeBlock({ label, children }: { readonly label: string; readonly children: string }): JSX.Element {
  return (
    <pre class="guide-code" tabIndex={0} role="region" aria-label={label}>
      <code>{children.trim()}</code>
    </pre>
  );
}

export function Table({
  headings,
  children,
}: {
  readonly headings: readonly string[];
  readonly children: ComponentChildren;
}): JSX.Element {
  return (
    <div class="guide-table">
      <table>
        <thead>
          <tr>
            {headings.map((heading) => (
              <th key={heading} scope="col">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
