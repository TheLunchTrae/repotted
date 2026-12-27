import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';

export interface CollapsedSections {
  readonly isOpen: (section: string) => boolean;
  readonly toggle: (section: string) => void;
  readonly setEach: (sections: readonly string[], open: boolean) => void;
  /** For when another review takes this one's place, so nothing new in it that matters starts out of view. */
  readonly startAfresh: () => void;
}

/** Kept by the page, since its sections go while a review is read again. */
export function useCollapsedSections(startCollapsed: readonly string[] = []): CollapsedSections {
  const [openBySection, setOpenBySection] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen = (section: string): boolean => openBySection.get(section) ?? !startCollapsed.includes(section);
  const setEach = (sections: readonly string[], open: boolean): void => {
    setOpenBySection((before) => new Map([...before, ...sections.map((section) => [section, open] as const)]));
  };
  return {
    isOpen,
    toggle: (section) => {
      setEach([section], !isOpen(section));
    },
    setEach,
    startAfresh: () => {
      setOpenBySection(new Map());
    },
  };
}

interface CollapseAllProps {
  readonly sections: readonly string[];
  readonly collapsed: CollapsedSections;
}

export function CollapseAll({ sections, collapsed }: CollapseAllProps): JSX.Element | null {
  if (sections.length < 2) {
    return null;
  }
  const anyOpen = sections.some(collapsed.isOpen);
  return (
    <button
      class="button button-quiet button-small collapse-all"
      type="button"
      onClick={() => {
        collapsed.setEach(sections, !anyOpen);
      }}
    >
      {anyOpen ? 'Collapse all' : 'Expand all'}
    </button>
  );
}

interface CollapsibleSectionProps {
  readonly name: string;
  /** A repository's name goes in the mono font. */
  readonly mono?: boolean;
  /** What the section holds, which shows while it is collapsed too. */
  readonly summary: ComponentChildren;
  readonly open: boolean;
  /** While a search holds every section open. */
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly besideHeading?: ComponentChildren;
  readonly alwaysShown?: ComponentChildren;
  readonly children: ComponentChildren;
}

export function CollapsibleSection({
  name,
  mono = false,
  summary,
  open,
  disabled = false,
  onToggle,
  besideHeading,
  alwaysShown,
  children,
}: CollapsibleSectionProps): JSX.Element {
  return (
    <section class="settings-group" aria-label={name}>
      <div class="entry-bar">
        <h2 class="section-title">
          <button class="folder-toggle" type="button" aria-expanded={open} disabled={disabled} onClick={onToggle}>
            <span class="section-summary">
              <span class={mono ? 'mono' : undefined}>{name}</span> {summary}
            </span>
          </button>
        </h2>
        {besideHeading}
      </div>
      {alwaysShown}
      {open && children}
    </section>
  );
}
