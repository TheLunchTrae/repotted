import { readdir, readFile } from 'node:fs/promises';

import { parse } from 'yaml';
import { z } from 'zod';

import { type PageBody, renderMarkdown } from './markdown.js';

export interface GuidePage extends PageBody {
  readonly address: string;
  readonly title: string;
  /** What the page is for, under its title and in search results. */
  readonly summary: string;
}

export interface GuideGroup {
  readonly title: string;
  readonly pages: readonly GuidePage[];
}

export interface GuideFile {
  readonly address: string;
  readonly html: string;
}

export const guideHome = '/guide';

const contentsFile = 'contents.yaml';
const contentsSchema = z.array(z.strictObject({ title: z.string(), pages: z.array(z.string()) }));
const frontmatterSchema = z.strictObject({ title: z.string(), summary: z.string() });
const pageFile = /^---\n(.*?\n)---\n(.*)$/su;

/** Reads the guide from its folder: the pages that contents.yaml lists, in its order. The first is the guide's home. */
export async function readGuide(folder: URL): Promise<readonly GuideGroup[]> {
  const groups = contentsSchema.parse(parse(await readFile(new URL(contentsFile, folder), 'utf8')));
  const names = groups.flatMap(({ pages }) => pages);
  const files = (await readdir(folder)).filter((file) => file.endsWith('.md'));
  const unlisted = files.filter((file) => !names.includes(file.replace('.md', '')));
  if (unlisted.length > 0) {
    throw new Error(`${contentsFile} doesn't list ${unlisted.join(', ')}.`);
  }

  const addressOf = (name: string): string => {
    if (!names.includes(name)) {
      throw new Error(`${contentsFile} lists no page for the link to ${name}.md.`);
    }
    return name === names[0] ? guideHome : `${guideHome}/${name}`;
  };
  const readPage = async (name: string): Promise<GuidePage> => {
    const source = await readFile(new URL(`${name}.md`, folder), 'utf8');
    try {
      const [, frontmatter, markdown] = pageFile.exec(source) ?? [];
      if (frontmatter === undefined || markdown === undefined) {
        throw new Error('A page starts with its title and summary, between two lines of ---.');
      }
      const { title, summary } = frontmatterSchema.parse(parse(frontmatter));
      return { address: addressOf(name), title, summary, ...renderMarkdown({ title, markdown, addressOf }) };
    } catch (error) {
      throw new Error(`${name}.md: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
  return Promise.all(
    groups.map(async ({ title, pages }) => ({ title, pages: await Promise.all(pages.map(readPage)) })),
  );
}
