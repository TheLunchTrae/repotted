import { renderToString } from 'preact-render-to-string';

import { GuideDocument } from './document.js';
import { type GuideFile, type GuidePage, readGuide } from './pages.js';

/** Cloudflare shows 404.html at any address that has no page. */
const notFoundPage: GuidePage = {
  address: '/404',
  title: 'Page not found',
  summary: 'This address has no page. The menu lists the ones there are.',
  introduction: '',
  sections: [],
};

export async function renderGuideFolder(folder: URL): Promise<GuideFile[]> {
  const groups = await readGuide(folder);
  return [...groups.flatMap(({ pages }) => pages), notFoundPage].map((page) => ({
    address: page.address,
    html: `<!doctype html>${renderToString(<GuideDocument groups={groups} page={page} />)}`,
  }));
}
