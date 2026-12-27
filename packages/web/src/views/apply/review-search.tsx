import type { ComponentChildren, JSX } from 'preact';
import { useRef } from 'preact/hooks';

export const unsearchedEntries = 'Something removed or left out whole is found by its name, not by what it holds.';

interface ReviewSearchProps {
  readonly search: string;
  readonly onSearch: (search: string) => void;
  /** Undefined while there are no words to search for. */
  readonly answer: string | undefined;
  readonly foundAnything: boolean;
  /** Of what the search doesn't look at, a sentence each. */
  readonly notSearched: readonly string[];
  /** Beside the search while there are no words in it. */
  readonly children: ComponentChildren;
}

export function ReviewSearch({
  search,
  onSearch,
  answer,
  foundAnything,
  notSearched,
  children,
}: ReviewSearchProps): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div class="review-search">
      <div class="filters" role="search" aria-label="This review">
        <input
          class="field"
          type="search"
          ref={field}
          placeholder="Search this review"
          aria-label="Search this review"
          value={search}
          onInput={(event) => {
            onSearch(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              onSearch('');
            }
          }}
        />
        {answer === undefined && children}
      </div>
      <div role="status">
        {answer !== undefined && (
          <p>
            <strong>{answer}</strong>
          </p>
        )}
      </div>
      {answer !== undefined && (
        <div class="muted small">
          {!foundAnything && <p>What this apply changes would show here under its name, key, or value.</p>}
          {notSearched.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          <p>A search changes only what this page shows, not what is applied.</p>
        </div>
      )}
      {answer !== undefined && !foundAnything && (
        <button
          class="button"
          type="button"
          onClick={() => {
            onSearch('');
            field.current?.focus();
          }}
        >
          Clear search
        </button>
      )}
    </div>
  );
}
