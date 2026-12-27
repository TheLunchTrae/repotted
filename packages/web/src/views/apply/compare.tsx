import type { JSX } from 'preact';
import { useRef } from 'preact/hooks';
import { loadingTexts } from '../layout/loading-lines.js';
import { LoadingLine, Spinner } from '../layout/loading.js';
import { PendingButton } from '../layout/pending-button.js';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Comparison } from '../../app/apply/comparison.js';
import { repositoryAddress } from '../../app/navigation/addressed-repository.js';
import type { Router } from '../../app/navigation/router.js';
import { Link } from '../layout/link.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { TextList } from '../layout/text-list.js';
import { ChangeRow } from './change-row.js';
import { CollapseAll, CollapsibleSection, useCollapsedSections } from './collapsible-section.js';
import { SkippedDrafts } from './review-notes.js';
import { Count, SectionCounts } from './section-counts.js';

interface CompareProps {
  readonly comparison: Comparison;
  readonly router: Router;
}

export function ComparePage({ comparison, router }: CompareProps): JSX.Element {
  const search = useRef<HTMLInputElement>(null);
  const collapsed = useCollapsedSections();
  const state = comparison.state.value;
  const startedFrom = comparison.backLink.value;
  const back =
    startedFrom !== undefined && state.kind !== 'idle' ? (
      <Link class="link back-link" router={router} to={startedFrom.to}>
        {startedFrom.label}
      </Link>
    ) : (
      <Link
        class="link back-link"
        router={router}
        to={state.kind === 'idle' ? '/' : repositoryAddress(state.repository)}
      >
        Back to repositories
      </Link>
    );
  if (state.kind === 'idle') {
    return (
      <div class="page">
        <div class="page-body">
          <h1>Compare a repository with a profile</h1>
          <p>Open a repository on the Repositories page, pick a profile, and choose Compare.</p>
          <p>{back}</p>
        </div>
      </div>
    );
  }
  const counts = comparison.counts.value;
  const shown = comparison.shown.value;
  const searching = comparison.search.value.trim() !== '';
  return (
    <div class="page">
      <article class="page-body" aria-labelledby="compare-heading">
        <p>{back}</p>
        <div class="page-heading">
          <div>
            <h1 id="compare-heading">
              <span class="mono">{state.repository}</span> with {state.profileName}
            </h1>
            <p class="muted" role="status">
              {state.kind === 'comparing' && <Spinner />}
              {state.kind === 'comparing' && <LoadingLine {...loadingTexts.comparison} />}
              {state.kind === 'comparing'
                ? null
                : state.kind === 'failed'
                  ? "The comparison couldn't be made."
                  : counts.differences === 0
                    ? state.warnings.length > 0
                      ? 'No differences in what the comparison could read.'
                      : 'The repository already has everything the profile applies.'
                    : `${counts.differences === 1 ? '1 difference' : `${counts.differences} differences`}${
                        counts.locked === 0 ? '' : `, ${counts.locked} that Repotted can't change`
                      }. Comparing only reads from GitHub.`}
              {state.kind === 'compared' &&
                counts.matches > 0 &&
                ` ${counts.matches === 1 ? '1 thing the profile sets needs' : `${counts.matches} things the profile sets need`} no change${
                  comparison.showOnlyDifferences.value || comparison.showOnlyLockedDifferences.value
                    ? ', folded away'
                    : ''
                }.`}
            </p>
          </div>
        </div>
        <p>
          <PendingButton
            pending={state.kind === 'comparing'}
            class="button"
            type="button"
            onClick={() => {
              run(comparison.again());
            }}
          >
            Compare again
          </PendingButton>
        </p>
        {state.kind === 'failed' && <ProblemNotice>{state.message}</ProblemNotice>}
        {state.kind === 'compared' && (
          <>
            {state.warnings.length > 0 && (
              <div class="notice notice-drift">
                <p>The comparison left some things out:</p>
                <TextList items={state.warnings} />
              </div>
            )}
            <SkippedDrafts drafts={state.skippedDrafts} />
            {counts.locked > 0 && state.appAccess !== undefined && (
              <p>
                <a
                  class="button"
                  href={state.appAccess === 'install' ? repottedAppInstallUrl : state.appAccess.settings}
                  target="_blank"
                  rel="noreferrer"
                >
                  {state.appAccess === 'install' ? 'Install the App' : 'Review App access'}
                </a>
              </p>
            )}
            {counts.differences + counts.matches > 0 && (
              <div class="filters" role="search" aria-label="This comparison">
                <input
                  class="field"
                  type="search"
                  ref={search}
                  placeholder="Search this comparison"
                  aria-label="Search this comparison"
                  value={comparison.search.value}
                  onInput={(event) => {
                    comparison.search.value = event.currentTarget.value;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      comparison.search.value = '';
                    }
                  }}
                />
                {counts.matches + counts.locked > 0 && (
                  <div class="segments" role="group" aria-label="Show only">
                    {counts.matches > 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={comparison.showOnlyDifferences.value}
                          onChange={(event) => {
                            comparison.showOnlyDifferences.value = event.currentTarget.checked;
                          }}
                        />
                        <span>Differs from GitHub</span>
                      </label>
                    )}
                    {counts.locked > 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={comparison.showOnlyLockedDifferences.value}
                          onChange={(event) => {
                            comparison.showOnlyLockedDifferences.value = event.currentTarget.checked;
                          }}
                        />
                        <span>Can't change</span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}
            {shown.length === 0 && searching && (
              <div class="empty">
                <h2>No matching settings</h2>
                <p>
                  {comparison.showOnlyDifferences.value || comparison.showOnlyLockedDifferences.value
                    ? `No difference matches "${comparison.search.value.trim()}".`
                    : `Nothing in this comparison matches "${comparison.search.value.trim()}".`}
                </p>
                <button
                  class="button"
                  type="button"
                  onClick={() => {
                    comparison.search.value = '';
                    search.current?.focus();
                  }}
                >
                  Clear search
                </button>
              </div>
            )}
            {!searching && <CollapseAll sections={shown.map((section) => section.section)} collapsed={collapsed} />}
            <div class="groups">
              {shown.map((section) => (
                <CollapsibleSection
                  key={section.section}
                  name={section.title}
                  summary={
                    <>
                      <SectionCounts rows={section.rows} />
                      <Count amount={section.matches.length} one="with no change" many="with no change" />
                    </>
                  }
                  open={searching || collapsed.isOpen(section.section)}
                  disabled={searching}
                  onToggle={() => {
                    collapsed.toggle(section.section);
                  }}
                >
                  <ul class="rows" role="list">
                    {section.rows.map((row) => (
                      <ChangeRow key={`${row.label} ${row.key}`} row={row} wantedIntro="; the profile wants " />
                    ))}
                    {section.matches.map((row) => (
                      <li key={`matches ${row.label} ${row.key}`} class="compare-row">
                        <span class="compare-what">
                          <strong>{row.label}</strong>
                          <span class="mono small muted">{row.key}</span>
                        </span>
                        <span class="compare-values muted">
                          {row.value !== undefined && <span class="visually-hidden">The profile sets </span>}
                          {row.value}
                        </span>
                        <span class="pill">No change</span>
                      </li>
                    ))}
                  </ul>
                </CollapsibleSection>
              ))}
            </div>
          </>
        )}
      </article>
    </div>
  );
}
