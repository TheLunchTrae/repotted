import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import type { GuideFile } from './src/pages.ts';

/** Node can't run TSX as it is, so the code that renders the pages is bundled first. */
export async function renderGuide(): Promise<GuideFile[]> {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('src/render.tsx', import.meta.url))],
    bundle: true,
    external: ['node:*'],
    format: 'esm',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    logLevel: 'warning',
    write: false,
  });
  const bundle = outputFiles.map((file) => file.text).join('');
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the bundle is of render.tsx, which exports it
  const { renderGuideFolder } = (await import(
    `data:text/javascript;base64,${Buffer.from(bundle).toString('base64')}`
  )) as { renderGuideFolder: (folder: URL) => Promise<GuideFile[]> };
  return renderGuideFolder(new URL('en-US/', import.meta.url));
}
