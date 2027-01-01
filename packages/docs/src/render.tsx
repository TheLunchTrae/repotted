import { renderToString } from 'preact-render-to-string';

import { GuideDocument } from './document.js';
import { type GuideFile, readGuide } from './pages.js';

export async function renderGuideFolder(folder: URL): Promise<GuideFile[]> {
  const groups = await readGuide(folder);
  return groups.flatMap(({ pages }) =>
    pages.map((page) => ({
      address: page.address,
      html: `<!doctype html>${renderToString(<GuideDocument groups={groups} page={page} />)}`,
    })),
  );
}
