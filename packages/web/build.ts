import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { renderGuide } from '../docs/render-guide.ts';
import { pageEsbuildOptions } from './aliases.ts';

const dist = new URL('dist/', import.meta.url);
await rm(dist, { recursive: true, force: true });
await cp(new URL('static/', import.meta.url), dist, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('src/main.tsx', import.meta.url))],
  outfile: fileURLToPath(new URL('app.js', dist)),
  ...pageEsbuildOptions,
  minify: true,
});

await mkdir(new URL('guide/', dist));
for (const { address, html } of await renderGuide()) {
  await writeFile(new URL(`${address.slice(1)}.html`, dist), html);
}
