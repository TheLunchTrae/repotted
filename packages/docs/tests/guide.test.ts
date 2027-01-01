import { profileFileJsonSchema } from '@repotted/core';
import { expect, test } from 'vitest';

import { renderMarkdown } from '../src/markdown.js';
import { renderSite } from '../src/render.js';

const files = new Map(
  (await renderSite(new URL('../en-US/', import.meta.url))).map(({ path, content }) => [`/${path}`, content]),
);
const pages = new Map(
  [...files]
    .filter(([path]) => path.endsWith('.html'))
    .map(([path, html]) => [path === '/index.html' ? '/' : path.replace('.html', ''), html]),
);

function attributes(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'gu'))].map((match) => match[1] ?? '');
}

test('every link within the docs leads to a page, and to a part of it that exists', () => {
  const broken = [...pages].flatMap(([address, html]) =>
    attributes(html, 'href')
      .filter((href) => href.startsWith('#') || (href.startsWith('/') && !href.includes('.')))
      .filter((href) => {
        const [path = '', part] = href.split('#');
        const target = pages.get(path === '' ? address : path);
        return target === undefined || (part !== undefined && !attributes(target, 'id').includes(part));
      })
      .map((href) => `${address}: ${href}`),
  );

  expect(broken).toEqual([]);
});

test('no two parts of a page have the same address', () => {
  for (const [address, html] of pages) {
    const ids = attributes(html, 'id');
    expect(new Set(ids).size, address).toBe(ids.length);
  }
});

interface JsonSchema {
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly items?: JsonSchema;
  readonly oneOf?: readonly JsonSchema[];
  readonly anyOf?: readonly JsonSchema[];
}

function keysOf({ properties = {}, items, oneOf = [], anyOf = [] }: JsonSchema): string[] {
  return [...Object.keys(properties), ...[...(items === undefined ? [] : [items]), ...oneOf, ...anyOf].flatMap(keysOf)];
}

test('the page on the profile file names every section that a profile can hold, with its keys', () => {
  const page = pages.get('/profile-file') ?? '';
  const { properties = {} } = profileFileJsonSchema() as JsonSchema;
  const keys = Object.entries(properties).flatMap(([section, schema]) => [section, ...keysOf(schema)]);

  expect(keys).toContain('delete_branch_on_merge');
  expect(keys.filter((key) => !new RegExp(`\\b${key}\\b`, 'u').test(page))).toEqual([]);
});

test('the pages hold nothing that the Content Security Policy refuses', () => {
  for (const [address, html] of pages) {
    expect(html, address).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/u);
  }
});

const docsSite = 'https://docs.repotted.dev';

test('the sitemap lists every page at its canonical address, and robots.txt names the sitemap', () => {
  const listed = [...(files.get('/sitemap.xml') ?? '').matchAll(/<loc>([^<]*)<\/loc>/gu)].map(([, address]) => address);
  const canonical = [...pages.values()].flatMap((html) => /rel="canonical" href="([^"]*)"/u.exec(html)?.[1] ?? []);

  expect(listed).toHaveLength(pages.size - 1);
  expect(listed.toSorted()).toEqual(canonical.toSorted());
  expect(files.get('/robots.txt')).toContain(`Sitemap: ${docsSite}/sitemap.xml`);
});

test('llms.txt lists the Markdown of every page', () => {
  const listed = [...(files.get('/llms.txt') ?? '').matchAll(/\]\(([^)]*)\)/gu)].map(([, address = '']) => address);

  expect(listed).toHaveLength(pages.size - 1);
  for (const address of listed) {
    expect(files.get(address.replace(docsSite, '')), address).toMatch(/^# .+\n\n.+\n\n/u);
  }
});

const addressOf = (name: string): string => `/${name}`;

test('Markdown becomes the HTML that the style sheet expects', () => {
  const { introduction, sections } = renderMarkdown({
    title: 'The plan',
    markdown: [
      'See [applying](./applying.md#review) and [GitHub](https://github.com/?a=1&b=2).',
      '',
      '```sh',
      'repotted plan',
      '```',
      '',
      '## What `plan` prints',
      '',
      '> A note.',
      '',
      '| Key | Value |',
      '| --- | --- |',
      '| `a\\|b` | 1 < 2 |',
      '',
      '```yaml',
      'name: "<app>"',
      '```',
    ].join('\n'),
    addressOf,
  });

  expect(introduction).toBe(
    [
      '<p>See <a href="/applying#review">applying</a> and <a href="https://github.com/?a=1&amp;b=2">GitHub</a>.</p>\n',
      '<pre class="guide-code" tabindex="0" role="group" aria-label="Example: The plan"><code>repotted plan</code></pre>',
    ].join(''),
  );
  expect(sections).toEqual([
    {
      anchor: 'what-plan-prints',
      title: 'What plan prints',
      html: [
        '<h2 id="what-plan-prints">What <code>plan</code> prints</h2>',
        '<div class="guide-note"><p>A note.</p>\n</div>',
        '<div class="guide-table"><table><thead><tr><th scope="col">Key</th><th scope="col">Value</th></tr></thead>',
        '<tbody><tr><td><code>a|b</code></td><td>1 &lt; 2</td></tr></tbody></table></div>',
        '<pre class="guide-code" tabindex="0" role="group" aria-label="Example: What plan prints">',
        '<code>name: &quot;&lt;app>&quot;</code></pre>',
      ].join(''),
    },
  ]);
});

test.each([
  ['<br>', 'Write this in Markdown, not HTML: <br>'],
  ['[README](../../../README.md)', 'by its https address: ../../../README.md'],
])('the build stops on %s', (markdown, message) => {
  expect(() => renderMarkdown({ title: 'Page', markdown, addressOf })).toThrow(message);
});
