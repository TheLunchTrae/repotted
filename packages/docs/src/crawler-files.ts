import { docsSite, webApp } from './addresses.js';
import type { GuideGroup, GuidePage, SiteFile } from './pages.js';

/** A page's Markdown, for agents, which read it without the menu and the styles. */
export function markdownAddress({ name }: GuidePage): string {
  return `/${name}.md`;
}

function markdownCopy(page: GuidePage): SiteFile {
  return {
    path: markdownAddress(page).slice(1),
    content: `# ${page.title}\n\n${page.summary}\n\n${page.markdown.trim()}\n`,
  };
}

/** The index that https://llmstxt.org describes. */
function llmsIndex(groups: readonly GuideGroup[]): string {
  const sections = groups.map(({ title, pages }) => {
    const links = pages.map((page) => `- [${page.title}](${docsSite}${markdownAddress(page)}): ${page.summary}`);
    return `## ${title}\n\n${links.join('\n')}\n`;
  });
  return [
    '# Repotted docs\n',
    `> ${groups[0]?.pages[0]?.summary ?? ''}\n`,
    `The app is at ${webApp}. Each page below is Markdown.\n`,
    ...sections,
  ].join('\n');
}

function sitemap(pages: readonly GuidePage[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map(({ address }) => `  <url><loc>${docsSite}${address}</loc></url>`),
    '</urlset>\n',
  ].join('\n');
}

export function crawlerFiles(groups: readonly GuideGroup[]): SiteFile[] {
  const pages = groups.flatMap((group) => group.pages);
  return [
    { path: 'robots.txt', content: `User-agent: *\nAllow: /\n\nSitemap: ${docsSite}/sitemap.xml\n` },
    { path: 'sitemap.xml', content: sitemap(pages) },
    { path: 'llms.txt', content: llmsIndex(groups) },
    ...pages.map(markdownCopy),
  ];
}
