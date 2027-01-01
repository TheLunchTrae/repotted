import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { exit, stderr } from 'node:process';

import ts from 'typescript';

// The web app writes everything it shows in sentence case: the first word
// and proper names are capitalized, and app concepts such as profile or
// ruleset stay lowercase however central they are.

// Product, brand, and platform names, and GitHub's own names for its
// features and permissions. "the App" is the Repotted App, and "the Worker"
// is its Cloudflare Worker.
const properNames = new Set([
  'Actions',
  'Administration',
  'App',
  'Chrome',
  'Chromium',
  'Cloudflare',
  'CodeQL',
  'Contents',
  'Copilot',
  'Dependabot',
  'Edge',
  'Enterprise',
  'Git',
  'GitHub',
  'Linux',
  'Pages',
  'Repotted',
  'Windows',
  'Worker',
]);
// Names whose words aren't names on their own, such as Advanced Security.
const properPhrases = [
  'Advanced Security',
  'Agentic Autofix',
  'AI Scan',
  'Code Security',
  'Copilot Autofix',
  'Credential Manager',
  'Enterprise Cloud',
  'Git Bash',
  'GitHub Apps',
  'GNOME Keyring',
  'OpenID Connect',
  'Red Hat',
  'Secret Protection',
  'Secret Service',
  'Visual Studio Code',
].map((phrase) => phrase.split(' '));
const determiners = /^(?:an?|each|every|its|our|that|the|their|these|this|those|your)$/iu;
const controlNouns =
  /^(?:button|card|checkbox|column|dialog|editor|field|filter|link|list|menu|option|page|panel|section|switch|tab|toggle)$/iu;
const sources = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.ts', '*.tsx', '*.md'],
  {
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((file) => /^packages\/(?:web\/src|docs\/en-US)\//u.test(file) && existsSync(file));

// `{' '}` between two pieces of text, or whitespace between elements.
function isSpacer(node) {
  if (ts.isJsxText(node)) {
    return node.text.trim() === '';
  }
  return (
    ts.isJsxExpression(node) &&
    node.expression !== undefined &&
    ts.isStringLiteral(node.expression) &&
    node.expression.text.trim() === ''
  );
}

// Whether every text an inserted value can be ends a sentence. A value whose
// text the file doesn't show, such as a prop, doesn't: `{count} Profiles` and
// `{failure} Reload the page.` look alike, so a sentence that follows one is
// checked as if it continued.
function endsSentence(expression, constantsEndingSentences) {
  if (expression === undefined) {
    return false;
  }
  if (ts.isIdentifier(expression)) {
    return constantsEndingSentences.has(expression.text);
  }
  if (ts.isConditionalExpression(expression)) {
    return (
      endsSentence(expression.whenTrue, constantsEndingSentences) &&
      endsSentence(expression.whenFalse, constantsEndingSentences)
    );
  }
  const text = ts.isTemplateExpression(expression) ? expression.templateSpans.at(-1).literal : expression;
  return (ts.isStringLiteralLike(text) || ts.isTemplateTail(text)) && /[.!?:…]\s*$/u.test(text.text);
}

// Cookie and header syntax, and YAML the app writes, are code.
const isCode = (text) => /\p{L}=/u.test(text) || (/\n/u.test(text) && /^\s*(?:- )?[\w-]+:(?: |$)/mu.test(text));

// Each piece of text the app shows. `start` is false for text that continues
// a sentence after an inserted value, as in `{count} profiles`, and `end` is
// false for text that an inserted value completes, as in `New ${kind}` or
// `'Delete ' + name`.
function textsIn(file) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind);
  const texts = [];
  const constantsEndingSentences = new Set();
  const add = (node, text, start, end) => {
    const normalized = text.replaceAll(/\s+/gu, ' ').trim();
    if (/\p{L}/u.test(normalized)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      texts.push({ file, line: line + 1, text: normalized, start, end });
    }
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const siblings = (
        node.parent
          .getChildren(source)
          .find((child) => child.kind === ts.SyntaxKind.SyntaxList)
          ?.getChildren(source) ?? []
      ).filter((sibling) => !isSpacer(sibling));
      const position = siblings.indexOf(node);
      const previous = siblings[position - 1];
      const next = siblings[position + 1];
      const continues =
        previous !== undefined &&
        ts.isJsxExpression(previous) &&
        !endsSentence(previous.expression, constantsEndingSentences);
      add(node, node.text, !continues, next === undefined || !ts.isJsxExpression(next));
    } else if ((ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node)) && !isCode(node.text)) {
      const { parent } = node;
      const joined = ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
      let previous;
      if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        previous = parent.expression;
      } else if (joined && parent.right === node) {
        previous = parent.left;
      }
      const start = previous === undefined || endsSentence(previous, constantsEndingSentences);
      const end = !(ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || (joined && parent.left === node));
      add(node, node.text, start, end);
    }
    ts.forEachChild(node, visit);
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      endsSentence(node.initializer, constantsEndingSentences)
    ) {
      constantsEndingSentences.add(node.name.text);
    }
  };
  visit(source);
  return texts;
}

// The guide's text, a paragraph, list item, heading, or table cell at a time.
// Code, and bold words that name a control as the app shows it, keep their own
// form, so a word in lowercase stands in for them.
function textsInMarkdown(file) {
  const texts = [];
  let fenced = false;
  let paragraph;
  const finish = () => {
    const text = (paragraph?.text ?? '')
      .replaceAll(/`[^`]*?([.!?:…]?)`/gu, 'code$1')
      .replaceAll(/\*\*[^*]*[^*.:]\*\*/gu, 'control')
      .replaceAll('**', '')
      .replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, '$1');
    if (/\p{L}/u.test(text)) {
      texts.push({ file, line: paragraph.line, text, start: true, end: true });
    }
    paragraph = undefined;
  };
  for (const [index, source] of readFileSync(file, 'utf8').split('\n').entries()) {
    const line = source.replace(/^[\s>]+/u, '');
    if (line.startsWith('```')) {
      fenced = !fenced;
    }
    if (fenced || line === '' || /^(?:```|---$|\|[\s|-]*$)/u.test(line)) {
      finish();
      continue;
    }
    const opening = /^(?:#+ |- |\d+\. |\||title: |summary: (?:>-)?)/u.exec(line)?.[0];
    const text = line.slice(opening?.length ?? 0);
    if (line.startsWith('|')) {
      finish();
      for (const cell of text.split('|')) {
        paragraph = { line: index + 1, text: cell.trim() };
        finish();
      }
    } else if (opening !== undefined || paragraph === undefined) {
      finish();
      paragraph = text === '' ? undefined : { line: index + 1, text };
    } else {
      paragraph.text += ` ${text}`;
    }
  }
  finish();
  return texts;
}

const bare = (word) => word.replace(/^[^\p{L}\p{N}]+/u, '').replace(/(?:['’]s)?[^\p{L}\p{N}]*$/u, '');
const isCapitalized = (word) => /^\p{Lu}\p{Ll}/u.test(word);
// Acronyms, identifiers, key names in code, and numbers keep their own form.
const keepsItsForm = (word) => /^[\p{Lu}\d]{2,}s?$/u.test(word) || /[\d_./@`=+]/u.test(word);

const texts = sources.flatMap((file) => (file.endsWith('.md') ? textsInMarkdown(file) : textsIn(file)));
// Text that names another control quotes that control's label as written.
const labels = new Set(texts.filter(({ start, text }) => start && text.split(' ').length <= 6).map(({ text }) => text));
// The longest label that text starts with, as whole words.
const controlLabel = (rest) =>
  [...labels]
    .filter((label) => rest === label || (rest.startsWith(label) && /^[^\p{L}\p{N}]/u.test(rest.slice(label.length))))
    .toSorted((left, right) => right.length - left.length)[0];

const violations = [];
for (const { file, line, text, start, end } of texts) {
  const sentences = text.split(/(?<=[.!?:…])\s+/u);
  sentences.forEach((sentence, index) => {
    const words = sentence.split(' ');
    const checked = words
      .map((word, position) => ({ word: bare(word), position }))
      .filter(({ word }) => /\p{L}/u.test(word));
    const first = index > 0 || start ? checked.shift() : undefined;
    const capitalized = checked.filter(({ word }) => isCapitalized(word) && !keepsItsForm(word));
    const inPhrase = (position) =>
      properPhrases.some((phrase) =>
        phrase.some((_, offset) =>
          phrase.every((part, index) => bare(words[position - offset + index] ?? '') === part),
        ),
      );
    const unnamed = capitalized.filter(({ word, position }) => !properNames.has(word) && !inPhrase(position));
    // A whole label of two or more words, every one after the first
    // capitalized: Title Case, whatever other labels say.
    const whole = first !== undefined && (end || index < sentences.length - 1);
    const titleCase = whole && checked.length > 0 && capitalized.length === checked.length;
    // Sentences name other controls; a short label is a control itself.
    const shortLabel = whole && sentences.length === 1 && words.length <= 5;
    for (const { word, position } of unnamed) {
      const label = controlLabel(
        words
          .slice(position)
          .join(' ')
          .replace(/^[^\p{L}\p{N}]+/u, ''),
      );
      // "Choose Compare" and "use the Reset all option" name controls;
      // "pick a Ruleset" and "copy your Ruleset" name concepts.
      const afterDeterminer =
        determiners.test(words[position - 1] ?? '') &&
        !controlNouns.test(bare(words[position + (label?.split(' ').length ?? 1)] ?? ''));
      if (titleCase || shortLabel || afterDeterminer || label === undefined) {
        violations.push(
          `${file}:${String(line)}: "${word}" in "${text}" is capitalized; use sentence case, or add a proper name to properNames in scripts/check-text-casing.mjs`,
        );
      }
    }
  });
}

if (violations.length > 0) {
  stderr.write(`${[...new Set(violations)].join('\n')}\n`);
  exit(1);
}
