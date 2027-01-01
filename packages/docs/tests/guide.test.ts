import { profileFileJsonSchema } from '@repotted/core';
import { expect, test } from 'vitest';

import { renderMarkdown } from '../src/markdown.js';
import { renderGuideFolder } from '../src/render.js';

const files = await renderGuideFolder(new URL('../en-US/', import.meta.url));
const pages = new Map(files.map(({ address, html }) => [address, html]));

function attributes(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'gu'))].map((match) => match[1] ?? '');
}

test('every link within the guide leads to a page, and to a part of it that exists', () => {
  const broken = [...pages].flatMap(([address, html]) =>
    attributes(html, 'href')
      .filter((href) => href.startsWith('#') || href === '/guide' || href.startsWith('/guide/'))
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
  const page = pages.get('/guide/profile-file') ?? '';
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

const addressOf = (name: string): string => `/guide/${name}`;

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
      '<p>See <a href="/guide/applying#review">applying</a> and <a href="https://github.com/?a=1&amp;b=2">GitHub</a>.</p>\n',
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
