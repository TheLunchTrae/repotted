import { returnToTopClass, returnToTopLabel, UpArrow } from '@repotted/web/return-to-top';
import { stickyHeaderClass } from '@repotted/web/sticky-header';
import type { JSX } from 'preact';

import { docsSite, webApp } from './addresses.js';
import { markdownAddress } from './crawler-files.js';
import type { GuideGroup, GuidePage } from './pages.js';

const menuId = 'all-pages';
const topId = 'top';

function PageList({ groups, current }: { readonly groups: readonly GuideGroup[]; readonly current: GuidePage }) {
  return (
    <>
      {groups.map(({ title, pages }) => (
        <div key={title} class="guide-group">
          <p class="section-label">{title}</p>
          <ul>
            {pages.map((page) => (
              <li key={page.address}>
                <a href={page.address} aria-current={page === current ? 'page' : undefined}>
                  {page.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function OnThisPage({ page }: { readonly page: GuidePage }): JSX.Element {
  return (
    <ul>
      {page.sections.map(({ anchor, title }) => (
        <li key={anchor}>
          <a href={`#${anchor}`}>{title}</a>
        </li>
      ))}
    </ul>
  );
}

function Neighbor({ page, direction }: { readonly page: GuidePage | undefined; readonly direction: string }) {
  return page === undefined ? (
    <span />
  ) : (
    <a class="guide-neighbor" href={page.address}>
      <span class="muted small">{direction}</span>
      <span>{page.title}</span>
    </a>
  );
}

export function GuideDocument({
  groups,
  page,
}: {
  readonly groups: readonly GuideGroup[];
  readonly page: GuidePage;
}): JSX.Element {
  const pages = groups.flatMap((group) => group.pages);
  const position = pages.indexOf(page);
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>{`${page.title} - Repotted docs`}</title>
        <meta name="description" content={page.summary} />
        {position !== -1 && (
          <>
            <link rel="canonical" href={`${docsSite}${page.address}`} />
            <link rel="alternate" type="text/markdown" href={markdownAddress(page)} />
            <meta property="og:type" content="website" />
            <meta property="og:site_name" content="Repotted docs" />
            <meta property="og:title" content={page.title} />
            <meta property="og:description" content={page.summary} />
            <meta property="og:url" content={`${docsSite}${page.address}`} />
          </>
        )}
        <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any" />
        <link rel="stylesheet" href="/app.css" />
        <link rel="stylesheet" href="/docs.css" />
      </head>
      <body class="guide" id={topId}>
        <a class="guide-skip" href="#content">
          Skip to the page
        </a>
        <header class={`guide-bar ${stickyHeaderClass}`}>
          <p class="guide-name">
            <a class="wordmark" href={webApp}>
              Repotted
            </a>
            <a href="/">Docs</a>
          </p>
          <a class="button guide-open-app" href={webApp}>
            Open Repotted
          </a>
          <button class="button guide-menu-button" type="button" popovertarget={menuId} aria-label="All pages">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <nav class="guide-menu" id={menuId} popover="auto" aria-label="Docs">
            <PageList groups={groups} current={page} />
          </nav>
        </header>
        <div class="guide-columns">
          <nav class="guide-pages" aria-label="Docs">
            <PageList groups={groups} current={page} />
          </nav>
          <main id="content" class="guide-content">
            <h1>{page.title}</h1>
            <p class="guide-summary muted">{page.summary}</p>
            {page.sections.length > 1 && (
              <details class="guide-on-this-page-menu">
                <summary>On this page</summary>
                <nav aria-label="On this page">
                  <OnThisPage page={page} />
                </nav>
              </details>
            )}
            {page.introduction !== '' && (
              <div class="guide-introduction" dangerouslySetInnerHTML={{ __html: page.introduction }} />
            )}
            {page.sections.map(({ anchor, html }) => (
              <section key={anchor} aria-labelledby={anchor} dangerouslySetInnerHTML={{ __html: html }} />
            ))}
            {position !== -1 && (
              <nav class="guide-neighbors" aria-label="Previous and next">
                <Neighbor page={pages[position - 1]} direction="Previous" />
                <Neighbor page={pages[position + 1]} direction="Next" />
              </nav>
            )}
          </main>
          {page.sections.length > 1 && (
            <nav class="guide-on-this-page" aria-label="On this page">
              <p class="section-label">On this page</p>
              <OnThisPage page={page} />
            </nav>
          )}
        </div>
        <div class="guide-return">
          <a class={returnToTopClass} href={`#${topId}`} aria-label={returnToTopLabel} title={returnToTopLabel}>
            <UpArrow />
          </a>
        </div>
      </body>
    </html>
  );
}
