import type { ComponentChildren, JSX } from 'preact';

import type { BackgroundWork, BackgroundWorkItem } from '../../app/profiles/background-work.js';
import { run } from '../layout/run.js';

interface SectionProps<Details> {
  readonly title: string;
  readonly work: BackgroundWork<Details>;
  readonly nameOf: (item: BackgroundWorkItem<Details>) => string;
  /** What an item does once its turn has come. */
  readonly doing: string;
  readonly canStop: boolean;
  /** Said while any is under way. */
  readonly children: ComponentChildren;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}

/** A section of the header's card for work that goes on behind the pages. */
export function BackgroundWorkStatus<Details>({
  title,
  work,
  nameOf,
  doing,
  canStop,
  children,
  onAct,
}: SectionProps<Details>): JSX.Element {
  return (
    <section aria-label={title}>
      <p class="menu-heading">
        <strong>{title}</strong>
        {work.underWay.value.length > 0 && <span class="muted">{children}</span>}
      </p>
      <ul class="queue-list">
        {work.list.value.map((item) => {
          const name = nameOf(item);
          const button = (label: string, look: string, act: () => void): JSX.Element => (
            <button
              class={`button ${look}button-small`}
              type="button"
              aria-label={`${label}: ${name}`}
              onClick={() => {
                onAct();
                act();
              }}
            >
              {label}
            </button>
          );
          const dismiss = (): void => {
            work.dismiss(item.id);
          };
          return (
            <li key={item.id} class="queue-row">
              <strong>{name}</strong>
              {item.progress.status === 'failed' ? (
                <>
                  <span class="queue-problem small">{item.progress.problem}</span>
                  <span class="queue-row-actions">
                    {button('Try again', '', () => {
                      run(work.tryAgain(item.id));
                    })}
                    {button('Dismiss', 'button-quiet ', dismiss)}
                  </span>
                </>
              ) : (
                <>
                  <span class="muted small">{item.progress.status === 'waiting' ? 'Waiting' : doing}</span>
                  {canStop && <span class="queue-row-actions">{button('Stop', 'button-quiet ', dismiss)}</span>}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
