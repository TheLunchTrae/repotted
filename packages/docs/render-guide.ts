import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

import type { GuideFile } from './src/pages.ts';

/** Node can't run TSX as it is, so the code that renders the pages is bundled first. */
export async function renderGuide(): Promise<GuideFile[]> {
  const folder = await mkdtemp(path.join(tmpdir(), 'repotted-guide-'));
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
    const { renderGuideFolder } = (await import(pathToFileURL(bundle).href)) as {
      renderGuideFolder: (folder: URL) => Promise<GuideFile[]>;
    };
    return await renderGuideFolder(new URL('en-US/', import.meta.url));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
