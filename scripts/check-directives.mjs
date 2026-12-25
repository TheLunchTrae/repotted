import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { exit, stderr } from 'node:process';

import ts from 'typescript';

const sources = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.[jt]s', '*.[jt]sx', '*.[cm][jt]s'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => existsSync(file));

function isMalformedDirective(comment) {
  const isLineComment = comment.startsWith('//');
  const body = (isLineComment ? comment.slice(2) : comment.slice(2, -2)).trim();
  const isDirective =
    /^(?:eslint|oxlint)-(?:disable(?:-line|-next-line)?|enable)(?=\s|$)/u.test(body) ||
    (!isLineComment &&
      (/^(?:eslint-env|exported|globals?)(?=\s|$)/u.test(body) ||
        /^eslint\s+[^\s,:]+(?:\s*,\s*[^\s,:]+)*\s*:/u.test(body)));
  const isAccepted = isLineComment && /^eslint-disable-next-line\s+[^\s,]+(?:\s*,\s*[^\s,]+)*\s+--\s+\S/u.test(body);
  return isDirective && !isAccepted;
}

// Lists every comment by asking TypeScript's scanner for the comments around
// each token of the parsed file. Parsing first keeps the text of strings,
// templates, and regular expressions out of the result. The walk skips JSDoc
// nodes, whose tags sit inside a comment it already finds, and drops what the
// scanner reads as comments inside JSX text, which is not trivia.
function commentRanges(sourceFile) {
  const { text } = sourceFile;
  const comments = new Map();
  const jsxText = [];
  const add = (ranges) => {
    for (const range of ranges ?? []) {
      comments.set(range.pos, range);
    }
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      jsxText.push(node);
    } else if (ts.isTokenKind(node.kind)) {
      add(ts.getLeadingCommentRanges(text, node.pos));
      add(ts.getTrailingCommentRanges(text, node.end));
    } else if (!ts.isJSDoc(node)) {
      for (const child of node.getChildren(sourceFile)) {
        visit(child);
      }
    }
  };
  visit(sourceFile);

  return [...comments.values()]
    .filter((comment) => !jsxText.some((node) => comment.pos >= node.pos && comment.pos < node.end))
    .sort((left, right) => left.pos - right.pos);
}

const violations = sources.flatMap((file) => {
  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  return commentRanges(sourceFile)
    .filter(({ pos, end }) => isMalformedDirective(text.slice(pos, end)))
    .map(({ pos }) => {
      const { line } = sourceFile.getLineAndCharacterOfPosition(pos);
      return `${file}:${String(line + 1)}: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>`;
    });
});

if (violations.length > 0) {
  stderr.write(`${violations.join('\n')}\n`);
  exit(1);
}
