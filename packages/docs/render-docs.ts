import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

import type { SiteFile } from './src/pages.ts';

/** Node can't run TSX as it is, so the code that renders the site is bundled first. */
export async function renderDocs(): Promise<SiteFile[]> {
  const folder = await mkdtemp(path.join(tmpdir(), 'repotted-docs-'));
  const bundle = path.join(folder, 'render.mjs');
  try {
    await build({
      entryPoints: [fileURLToPath(new URL('src/render.tsx', import.meta.url))],
      outfile: bundle,
      bundle: true,
      external: ['node:*'],
      format: 'esm',
      jsx: 'automatic',
      jsxImportSource: 'preact',
      logLevel: 'warning',
    });
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the bundle is of render.tsx, which exports it
    const { renderSite } = (await import(pathToFileURL(bundle).href)) as {
      renderSite: (folder: URL) => Promise<SiteFile[]>;
    };
    return await renderSite(new URL('en-US/', import.meta.url));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
