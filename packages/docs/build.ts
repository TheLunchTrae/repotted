import { cp, rm, writeFile } from 'node:fs/promises';

import { renderDocs } from './render-docs.ts';

const webAppStatic = new URL('../web/static/', import.meta.url);
const dist = new URL('dist/', import.meta.url);
await rm(dist, { recursive: true, force: true });
await cp(new URL('static/', import.meta.url), dist, { recursive: true });
for (const shared of ['app.css', 'fonts', 'favicon.ico', 'favicon.svg']) {
  await cp(new URL(shared, webAppStatic), new URL(shared, dist), { recursive: true });
}
for (const { path, content } of await renderDocs()) {
  await writeFile(new URL(path, dist), content);
}
