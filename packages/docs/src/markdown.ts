import { Marked, type Token, type Tokens } from 'marked';

export interface PageSection {
  readonly anchor: string;
  readonly title: string;
  readonly html: string;
}

export interface PageBody {
  /** What comes before the first section. */
  readonly introduction: string;
  readonly sections: readonly PageSection[];
}

const isHeading = (token: Token): token is Tokens.Heading => token.type === 'heading';

function plainText(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if ('tokens' in token && Array.isArray(token.tokens)) {
        return plainText(token.tokens);
      }
      return 'text' in token && typeof token.text === 'string' ? token.text : token.raw;
    })
    .join('');
}

/** The anchor that GitHub gives a heading, so a link to a section works there too. */
function anchorOf(heading: Tokens.Heading): string {
  return plainText(heading.tokens)
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replaceAll(/\s/gu, '-');
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

const linkToPage = /^(?:\.\/)?([\w-]+)\.md(#.*)?$/u;
const linkToSectionOrSite = /^(?:#|https:\/\/)/u;

interface MarkdownPage {
  readonly title: string;
  readonly markdown: string;
  /** The address of a page, by the name of its file. */
  readonly addressOf: (name: string) => string;
}

export function renderMarkdown({ title, markdown, addressOf }: MarkdownPage): PageBody {
  let lastHeading = title;
  const marked = new Marked({
    renderer: {
      heading(token) {
        lastHeading = plainText(token.tokens);
        return `<h${token.depth} id="${anchorOf(token)}">${this.parser.parseInline(token.tokens)}</h${token.depth}>`;
      },
      link({ href, tokens }) {
        const [, page, section = ''] = linkToPage.exec(href) ?? [];
        if (page === undefined && !linkToSectionOrSite.test(href)) {
          throw new Error(`Link to a page of the guide by its file, or to anything else by its https address: ${href}`);
        }
        const address = page === undefined ? href : `${addressOf(page)}${section}`;
        return `<a href="${escapeHtml(address)}">${this.parser.parseInline(tokens)}</a>`;
      },
      // A block of code scrolls sideways on its own, so it takes the keyboard's focus to be scrolled with.
      code({ text }) {
        const label = escapeHtml(`Example: ${lastHeading}`);
        return `<pre class="guide-code" tabindex="0" role="group" aria-label="${label}"><code>${escapeHtml(text)}</code></pre>`;
      },
      blockquote({ tokens }) {
        return `<div class="guide-note">${this.parser.parse(tokens)}</div>`;
      },
      table({ header, rows }) {
        const cells = (row: readonly Tokens.TableCell[], open: string, close: string): string =>
          `<tr>${row.map(({ tokens }) => `${open}${this.parser.parseInline(tokens)}${close}`).join('')}</tr>`;
        const head = cells(header, '<th scope="col">', '</th>');
        const body = rows.map((row) => cells(row, '<td>', '</td>')).join('');
        return `<div class="guide-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
      },
      html({ raw }) {
        throw new Error(`Write this in Markdown, not HTML: ${raw.trim()}`);
      },
    },
  });
  const render = (tokens: Token[]): string => marked.parser(tokens);

  const introduction: Token[] = [];
  const sections: { heading: Tokens.Heading; tokens: Token[] }[] = [];
  for (const token of marked.lexer(markdown)) {
    if (isHeading(token) && token.depth === 2) {
      sections.push({ heading: token, tokens: [token] });
    } else {
      (sections.at(-1)?.tokens ?? introduction).push(token);
    }
  }
  return {
    introduction: render(introduction),
    sections: sections.map(({ heading, tokens }) => ({
      anchor: anchorOf(heading),
      title: plainText(heading.tokens),
      html: render(tokens),
    })),
  };
}
