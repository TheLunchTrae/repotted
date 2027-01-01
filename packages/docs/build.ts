import { cp, rm, writeFile } from 'node:fs/promises';

import { renderGuide } from './render-guide.ts';

const webAppStatic = new URL('../web/static/', import.meta.url);
const dist = new URL('dist/', import.meta.url);
await rm(dist, { recursive: true, force: true });
await cp(new URL('static/', import.meta.url), dist, { recursive: true });
for (const shared of ['app.css', 'fonts', 'favicon.ico', 'favicon.svg']) {
  await cp(new URL(shared, webAppStatic), new URL(shared, dist), { recursive: true });
}
for (const { address, html } of await renderGuide()) {
  await writeFile(new URL(address === '/' ? 'index.html' : `${address.slice(1)}.html`, dist), html);
}
