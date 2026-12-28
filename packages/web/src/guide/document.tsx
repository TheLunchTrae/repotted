import type { JSX } from 'preact';

import { returnToTopClass, returnToTopLabel, UpArrow } from '../views/layout/return-to-top.js';
import { stickyHeaderClass } from '../views/layout/sticky-header.js';
import type { GuideGroup } from './contents.js';
import { guideAddress, type GuidePage } from './page.js';

const site = 'https://repotted.dev';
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
              <li key={page.slug}>
                <a href={guideAddress(page.slug)} aria-current={page === current ? 'page' : undefined}>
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
      {page.sections.map(({ id, title }) => (
        <li key={id}>
          <a href={`#${id}`}>{title}</a>
        </li>
      ))}
    </ul>
  );
}

function Neighbor({ page, direction }: { readonly page: GuidePage | undefined; readonly direction: string }) {
  return page === undefined ? (
    <span />
  ) : (
    <a class="guide-neighbor" href={guideAddress(page.slug)}>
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
        <title>{`${page.title} - Repotted guide`}</title>
        <meta name="description" content={page.summary} />
        <link rel="canonical" href={`${site}${guideAddress(page.slug)}`} />
        <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any" />
        <link rel="stylesheet" href="/app.css" />
        <link rel="stylesheet" href="/guide.css" />
      </head>
      <body class="guide" id={topId}>
        <a class="guide-skip" href="#content">
          Skip to the page
        </a>
        <header class={`guide-bar ${stickyHeaderClass}`}>
          <p class="guide-name">
            <a class="wordmark" href="/">
              Repotted
            </a>
            <a href={guideAddress('')}>Guide</a>
          </p>
          <a class="button guide-open-app" href="/">
            Open Repotted
          </a>
          <button class="button guide-menu-button" type="button" popovertarget={menuId} aria-label="All pages">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <nav class="guide-menu" id={menuId} popover="auto" aria-label="Guide">
            <PageList groups={groups} current={page} />
          </nav>
        </header>
        <div class="guide-columns">
          <nav class="guide-pages" aria-label="Guide">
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
            {page.introduction}
            {page.sections.map(({ id, title, body }) => (
              <section key={id} aria-labelledby={id}>
                <h2 id={id}>{title}</h2>
                {body}
              </section>
            ))}
            <nav class="guide-neighbors" aria-label="Previous and next">
              <Neighbor page={pages[position - 1]} direction="Previous" />
              <Neighbor page={pages[position + 1]} direction="Next" />
            </nav>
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
