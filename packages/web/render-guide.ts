import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { pageEsbuildOptions } from './aliases.ts';

interface GuideFile {
  readonly path: string;
  readonly html: string;
}

/** Node can't run TSX as it is, so the guide's pages are bundled before they are rendered. */
export async function renderGuide(): Promise<GuideFile[]> {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('src/guide/render.tsx', import.meta.url))],
    ...pageEsbuildOptions,
    write: false,
  });
  const bundle = outputFiles.map((file) => file.text).join('');
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the bundle is of render.tsx, which exports it
  const { guideFiles } = (await import(`data:text/javascript;base64,${Buffer.from(bundle).toString('base64')}`)) as {
    guideFiles: () => GuideFile[];
  };
  return guideFiles();
}
