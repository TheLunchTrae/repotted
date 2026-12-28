import { renderToString } from 'preact-render-to-string';

import { guideGroups } from './contents.js';
import { GuideDocument } from './document.js';
import { guideAddress } from './page.js';

/** Cloudflare serves `guide.html` at /guide and `guide/<slug>.html` at /guide/<slug>. */
export function guideFiles(): { readonly path: string; readonly html: string }[] {
  return guideGroups.flatMap(({ pages }) =>
    pages.map((page) => ({
      path: `${guideAddress(page.slug).slice(1)}.html`,
      html: `<!doctype html>${renderToString(<GuideDocument groups={guideGroups} page={page} />)}`,
    })),
  );
}
