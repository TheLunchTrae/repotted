# The docs site

<https://docs.repotted.dev> holds Repotted's user documentation, the user guide,
which has no other copy. `packages/docs` holds its text and the code that builds
the site.

## Change the text

Each page is a Markdown file in `packages/docs/en-US`, named for its address:
`applying.md` is at `/applying`. It starts with its title and summary,
which also show in search results, and its sections are level 2 headings:

```markdown
---
title: Review and apply
summary: What a review shows, and what an apply writes.
---

## Read the review
```

Everything after that is ordinary Markdown, with these few rules:

- Link to another page by its file, and to a section by its heading, as in
  `[the review](applying.md#read-the-review)`. GitHub and editors follow these
  links too. The anchor is the heading in lowercase, with hyphens for its
  spaces, so when a heading changes, the links to it change too. No two
  headings on a page can have the same words. A link to anything outside the
  guide is a whole `https` address.
- Write the words on a control in bold, as the app shows them.
- A quote (`>`) is a note, which stands out from the text.
- HTML isn't allowed, and stops the build.

`contents.yaml` lists the pages in reading order, in the groups that the menu
shows. To add a page, write its file and list its name there. The first page is
the site's home, at `/`.

The folder is named for its language, so a translation would be a folder beside
it. Only `en-US` is built.

## What checks it

- `scripts/check-docs.mjs` fails on a link to a page, section, or file that
  doesn't exist, within the guide and between it and the rest of the repository.
- `scripts/check-text-casing.mjs` holds the text to sentence case, as it does
  the app's.
- `packages/docs/tests/` checks that each link on the built pages leads
  somewhere, that the pages hold nothing the Content Security Policy refuses,
  and that the page on the profile file names every section a profile can hold,
  with its keys.
- The layout check, `mise run ts:web:layout`, opens every page at each width.

Nothing checks what the rest of the text says, so a change to what Repotted does
or says changes the guide in the same pull request.

## How it becomes pages

The pages are plain HTML files that the build renders, with no script. They
aren't part of the app, for three reasons:

- The app works in one tab at a time, and asks before it leaves unsaved work.
  A page of its own can be read beside it, so the app's links to the docs open a
  new tab, through `packages/web/src/views/layout/docs-link.tsx`.
- Someone who decides whether to sign in can read it first, and a search engine
  can too.
- The app's bundle doesn't grow with the text, and the docs can change while the
  app stays.

In `packages/docs/src`, `pages.ts` reads the folder, `markdown.ts` turns a
page's Markdown into HTML with [Marked](https://marked.js.org/), and
`document.tsx` is the frame around it. On a phone the list of pages is a popover
that a button in the header opens, since that needs no script. The link to the
top needs none either: it is far down the page, and `docs.css` sticks it to the
bottom once it is scrolled to.

The site looks like the app because it takes the app's own files. `build.ts`
copies `app.css`, the fonts, and the tab icon from `packages/web/static`, and
`document.tsx` uses the parts that `packages/web/package.json` exports. So a
change to a color, a font, or a button reaches both. `packages/docs/static/docs.css`
holds only the pages' own layout, where the text is a step larger than the
app's, since it's there to be read.

## Search engines and agents

`crawler-files.ts` writes these from the same Markdown, so they always match the
pages:

- `robots.txt`, which lets every crawler in, AI ones included, and names the
  sitemap.
- `sitemap.xml`, with the address of each page.
- `llms.txt`, an index for agents in the form that
  [llmstxt.org](https://llmstxt.org/) describes. It leads to a copy of each page
  as plain Markdown, such as `/applying.md`.

Each page names its canonical address, its Markdown, and what a link preview
shows. `static/_headers` keeps the Markdown copies and the previews out of
search results, so neither competes with the pages.

The app has a `robots.txt`, `sitemap.xml`, and `llms.txt` of its own in
`packages/web/static`, and they send agents to the docs.

## Run it locally

```sh
mise run ts:install
cd packages/docs
pnpm run dev
```

Wrangler serves the site at `http://localhost:8787`, rebuilding on changes.
`mise run ts:docs:check` builds it and runs `wrangler deploy --dry-run`, which
uploads nothing. The gate runs it.

## Deploy

The Deploy Web workflow deploys the docs beside the app, as
[its section](web-app.md#deploy) says. The site is a Cloudflare Worker of its
own, `repotted-docs`, which has no code, only the files in `dist/`. Cloudflare
serves `applying.html` at `/applying`, and `404.html` at any address with no
page. `static/_headers` holds the Content Security Policy, which allows no script
at all.
