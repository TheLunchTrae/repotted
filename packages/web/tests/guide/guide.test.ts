import { profileFileJsonSchema } from '@repotted/core';
import { expect, test } from 'vitest';

import { guideFiles } from '../../src/guide/render.js';

const pages = new Map(guideFiles().map(({ path, html }) => [`/${path.replace('.html', '')}`, html]));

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
