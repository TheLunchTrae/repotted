import { renderToString } from 'preact-render-to-string';

import { crawlerFiles } from './crawler-files.js';
import { GuideDocument } from './document.js';
import { type GuidePage, readGuide, type SiteFile } from './pages.js';

/** Cloudflare shows 404.html at any address that has no page. */
const notFoundPage: GuidePage = {
  name: '404',
  address: '/404',
  title: 'Page not found',
  summary: 'This address has no page. The menu lists the ones there are.',
  markdown: '',
  introduction: '',
  sections: [],
};

export async function renderSite(folder: URL): Promise<SiteFile[]> {
  const groups = await readGuide(folder);
  const pages = [...groups.flatMap((group) => group.pages), notFoundPage].map((page) => ({
    path: page.address === '/' ? 'index.html' : `${page.address.slice(1)}.html`,
    content: `<!doctype html>${renderToString(<GuideDocument groups={groups} page={page} />)}`,
  }));
  return [...pages, ...crawlerFiles(groups)];
}
