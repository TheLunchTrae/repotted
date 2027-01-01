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
  const unlisted = (await readdir(folder)).filter((file) => !names.some((name) => file === `${name}.md`));
  if (unlisted.some((file) => file !== contentsFile)) {
    throw new Error(
      `${contentsFile} lists no page for ${unlisted.filter((file) => file !== contentsFile).join(', ')}.`,
    );
  }

  const addressOf = (name: string): string => {
    if (!names.includes(name)) {
      throw new Error(`A link leads to ${name}.md, and ${contentsFile} lists no such page.`);
    }
    return name === names[0] ? guideHome : `${guideHome}/${name}`;
  };
  const readPage = async (name: string): Promise<GuidePage> => {
    const [, frontmatter, markdown] = pageFile.exec(await readFile(new URL(`${name}.md`, folder), 'utf8')) ?? [];
    if (frontmatter === undefined || markdown === undefined) {
      throw new Error(`${name}.md has to start with its title and summary, between two lines of ---.`);
    }
    return {
      address: addressOf(name),
      ...frontmatterSchema.parse(parse(frontmatter)),
      ...renderMarkdown(markdown, addressOf),
    };
  };
  return Promise.all(
    groups.map(async ({ title, pages }) => ({ title, pages: await Promise.all(pages.map(readPage)) })),
  );
}
