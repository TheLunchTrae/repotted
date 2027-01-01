import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test as base } from '@playwright/test';

import {
  boxOf,
  elementsPastViewportEdges,
  expectHeaderInViewOnceScrolled,
} from '../../../web/tests/layout/page-fit.ts';
import { renderDocs } from '../../render-docs.ts';

const origin = 'https://repotted.test';
const docsStatic = new URL('../../static/', import.meta.url);
const webAppStatic = new URL('../../../web/static/', import.meta.url);

const test = base.extend<object, { pages: ReadonlyMap<string, string> }>({
  pages: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from its first parameter, and this one has none
    async ({}, use) => {
      const pages = (await renderDocs()).filter(({ path }) => path.endsWith('.html'));
      await use(
        new Map(
          pages.map(({ path, content }) => [path === 'index.html' ? '/' : `/${path.replace('.html', '')}`, content]),
        ),
      );
    },
    { scope: 'worker' },
  ],
  // Serves the pages and the files that build.ts puts beside them. Any other address is refused.
  context: async ({ context, pages }, use) => {
    await context.route('**/*', async (route) => {
      const { origin: requested, pathname } = new URL(route.request().url());
      const page = pages.get(pathname);
      if (requested !== origin) {
        await route.abort();
      } else if (page === undefined) {
        const own = fileURLToPath(new URL(pathname.slice(1), docsStatic));
        await route.fulfill({ path: existsSync(own) ? own : fileURLToPath(new URL(pathname.slice(1), webAppStatic)) });
      } else {
        await route.fulfill({ body: page, contentType: 'text/html' });
      }
    });
    await use(context);
  },
});

test('every page fits beside its menu and its list of sections on a desktop', async ({ page, pages }) => {
  for (const width of [821, 1181]) {
    await page.setViewportSize({ width, height: 900 });
    for (const address of pages.keys()) {
      await page.goto(address);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(elementsPastViewportEdges), `${address} fits at ${width}px`).toEqual([]);
    }
  }
});

test('every page fits, and its menu goes to the other pages', async ({ page, pages }) => {
  for (const address of pages.keys()) {
    await page.goto(address);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(elementsPastViewportEdges), `${address} fits`).toEqual([]);
  }

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'What Repotted is for' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'All pages', exact: true });
  if (await menu.isVisible()) {
    await menu.click();
  }
  await page.getByRole('link', { name: 'How Repotted works', exact: true }).first().click();
  await expect(page).toHaveURL('/how-it-works');
});

test('the header stays in view, and a link to a section leaves its heading under it', async ({ page }) => {
  await page.goto('/applying');
  await expectHeaderInViewOnceScrolled(page);

  await page.goto('/applying#read-the-review');
  const heading = page.locator('#read-the-review');
  await expect(heading).toBeInViewport({ ratio: 1 });
  const headerBottom = await page.getByRole('banner').evaluate((header) => header.getBoundingClientRect().bottom);
  await expect
    .poll(() => heading.evaluate((element) => element.getBoundingClientRect().top))
    .toBeGreaterThanOrEqual(headerBottom);
});

test('a scrolled page has a link to its top, which covers nothing at its end', async ({ page }) => {
  await page.goto('/applying');
  const toTop = page.getByRole('link', { name: 'Return to top', exact: true });
  await expect(toTop).not.toBeInViewport();
  await page.evaluate(() => {
    scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(toTop).toBeInViewport({ ratio: 1 });
  const lastLinks = page.getByRole('navigation', { name: 'Previous and next', exact: true });
  expect((await boxOf(toTop)).top).toBeGreaterThanOrEqual((await boxOf(lastLinks)).bottom);

  await toTop.click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(toTop).not.toBeInViewport();
});
