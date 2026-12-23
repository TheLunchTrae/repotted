import type { ComponentChildren, JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import type { BackgroundWork, BackgroundWorkItem } from '../../app/profiles/background-work.js';
import { run } from '../layout/run.js';

interface Actions<Details> {
  readonly nameOf: (item: BackgroundWorkItem<Details>) => string;
  /** What an item does once its turn has come. */
  readonly doing: string;
  readonly canStop: (item: BackgroundWorkItem<Details>) => boolean;
  /** Opens where a failed item was asked for, to ask for it differently. */
  readonly onChange?: (item: BackgroundWorkItem<Details>) => void;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}

interface SectionProps<Details> extends Actions<Details> {
  readonly title: string;
  readonly work: BackgroundWork<Details>;
  /** Said while any is under way. */
  readonly children: ComponentChildren;
}

function WorkRow<Details>({
  item,
  work,
  nameOf,
  doing,
  canStop,
  onChange,
  onAct,
}: Actions<Details> & {
  readonly item: BackgroundWorkItem<Details>;
  readonly work: BackgroundWork<Details>;
}): JSX.Element {
  const name = nameOf(item);
  const row = useRef<HTMLLIElement>(null);
  // The row goes when its work ends, which would take the keyboard's place on the page with it.
  useLayoutEffect(() => {
    const element = row.current;
    const summary = element?.closest('details')?.querySelector('summary');
    return () => {
      if (element?.contains(document.activeElement) === true) {
        summary?.focus();
      }
    };
  }, []);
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
    <li class="queue-row" ref={row}>
      <strong>{name}</strong>
      {item.progress.status === 'failed' ? (
        <>
          <span class="queue-problem small">{item.progress.problem}</span>
          <span class="queue-row-actions">
            {button('Try again', '', () => {
              run(work.tryAgain(item.id));
            })}
            {onChange !== undefined &&
              button('Change', 'button-quiet ', () => {
                onChange(item);
              })}
            {button('Dismiss', 'button-quiet ', dismiss)}
          </span>
        </>
      ) : (
        <>
          <span class="muted small">{item.progress.status === 'waiting' ? 'Waiting' : doing}</span>
          {canStop(item) && <span class="queue-row-actions">{button('Stop', 'button-quiet ', dismiss)}</span>}
        </>
      )}
    </li>
  );
}

/** A section of the header's card for work that goes on behind the pages. */
export function BackgroundWorkStatus<Details>({
  title,
  work,
  children,
  ...actions
}: SectionProps<Details>): JSX.Element {
  return (
    <section aria-label={title}>
      <p class="menu-heading">
        <strong>{title}</strong>
        {work.underWay.value.length > 0 && <span class="muted">{children}</span>}
      </p>
      <ul class="queue-list">
        {work.list.value.map((item) => (
          <WorkRow key={item.id} item={item} work={work} {...actions} />
        ))}
      </ul>
    </section>
  );
}
