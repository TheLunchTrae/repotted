import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { exit, stderr } from 'node:process';

import ts from 'typescript';

// The web app writes everything it shows in sentence case: the first word
// and proper names are capitalized, and app concepts such as profile or
// ruleset stay lowercase however central they are.

// Product, brand, platform, and key names, and GitHub's own names for its
// features and permissions. "the App" is the Repotted App.
const properNames = new Set([
  'Actions',
  'Administration',
  'Alt',
  'Android',
  'App',
  'Backspace',
  'Chrome',
  'Chromium',
  'Cloudflare',
  'Cmd',
  'Codespaces',
  'Contents',
  'Copilot',
  'Ctrl',
  'Dependabot',
  'Edge',
  'Enter',
  'Enterprise',
  'Esc',
  'Firefox',
  'GitHub',
  'Linux',
  'Members',
  'Metadata',
  'Node',
  'Option',
  'Pages',
  'Repotted',
  'Safari',
  'Shift',
  'Tab',
  'Windows',
  'Workflows',
]);
const textAttributes = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'description',
  'help',
  'label',
  'legend',
  'none',
  'note',
  'placeholder',
  'title',
]);

const sources = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.ts', '*.tsx'],
  {
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((file) => file.startsWith('packages/web/src/'));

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

// Whether every text an inserted value can be ends a sentence.
function endsSentence(expression) {
  if (expression === undefined) {
    return false;
  }
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return /[.!?:…]\s*$/u.test(expression.text);
  }
  if (ts.isTemplateExpression(expression)) {
    return endsSentence(expression.templateSpans.at(-1)?.literal);
  }
  if (ts.isTemplateTail(expression)) {
    return /[.!?:…]\s*$/u.test(expression.text);
  }
  if (ts.isParenthesizedExpression(expression)) {
    return endsSentence(expression.expression);
  }
  if (ts.isConditionalExpression(expression)) {
    return endsSentence(expression.whenTrue) && endsSentence(expression.whenFalse);
  }
  return false;
}

// Each piece of text a view shows. `start` is false for text that continues a
// sentence after an inserted value, as in `{count} profiles`, and `end` is
// false for text that an inserted value completes, as in `New ${kind}`.
function textsIn(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const texts = [];
  const add = (node, text, start, end) => {
    const normalized = text.replaceAll(/\s+/gu, ' ').trim();
    if (/\p{L}/u.test(normalized)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      texts.push({ file, line: line + 1, text: normalized, start, end });
    }
  };
  const addExpression = (expression) => {
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      add(expression, expression.text, true, true);
    } else if (ts.isParenthesizedExpression(expression)) {
      addExpression(expression.expression);
    } else if (ts.isConditionalExpression(expression)) {
      addExpression(expression.whenTrue);
      addExpression(expression.whenFalse);
    } else if (ts.isBinaryExpression(expression)) {
      const operator = expression.operatorToken.kind;
      if (operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken) {
        addExpression(expression.left);
      }
      if (
        operator !== ts.SyntaxKind.EqualsEqualsEqualsToken &&
        operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken
      ) {
        addExpression(expression.right);
      }
    } else if (ts.isTemplateExpression(expression)) {
      add(expression.head, expression.head.text, true, false);
      expression.templateSpans.forEach((span, index) => {
        add(span.literal, span.literal.text, false, index === expression.templateSpans.length - 1);
      });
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
      const continues = previous !== undefined && ts.isJsxExpression(previous) && !endsSentence(previous.expression);
      add(node, node.text, !continues, next === undefined || !ts.isJsxExpression(next));
    } else if (ts.isJsxExpression(node) && node.expression !== undefined && !ts.isJsxAttribute(node.parent)) {
      addExpression(node.expression);
    } else if (
      ts.isJsxAttribute(node) &&
      textAttributes.has(node.name.getText(source)) &&
      node.initializer !== undefined
    ) {
      const { initializer } = node;
      addExpression(
        ts.isJsxExpression(initializer) && initializer.expression !== undefined ? initializer.expression : initializer,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

const bare = (word) => word.replace(/^[^\p{L}\p{N}]+/u, '').replace(/(?:['’]s)?[^\p{L}\p{N}]*$/u, '');
const isCapitalized = (word) => /^\p{Lu}\p{Ll}/u.test(word);
// Acronyms, identifiers, key names in code, and numbers keep their own form.
const keepsItsForm = (word) => /^[\p{Lu}\d]{2,}s?$/u.test(word) || /[\d_./@`=+]/u.test(word);

// Labels a view shows, wherever they are written: in the view, or in the
// state classes and tables that hand labels to it.
function labelsIn(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const labels = [];
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) {
      const text = node.text.replaceAll(/\s+/gu, ' ').trim();
      if (/^\p{Lu}/u.test(text) && text.split(' ').length <= 6) {
        labels.push(text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return labels;
}

const texts = sources.filter((file) => file.endsWith('.tsx')).flatMap(textsIn);
// Text that names another control quotes that control's label as written.
const labels = new Set([
  ...sources.flatMap(labelsIn),
  ...texts.filter(({ start, text }) => start && text.split(' ').length <= 6).map(({ text }) => text),
]);
const namesAControl = (rest) =>
  [...labels].some(
    (label) => rest === label || (rest.startsWith(label) && /^[^\p{L}\p{N}]/u.test(rest.slice(label.length))),
  );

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
    const unnamed = capitalized.filter(({ word }) => !properNames.has(word));
    // A whole label of two or more words, every one after the first
    // capitalized: Title Case, whatever other labels say.
    const whole = first !== undefined && (end || index < sentences.length - 1);
    const titleCase = whole && checked.length > 0 && capitalized.length === checked.length;
    // Sentences name other controls; a short label is a control itself.
    const shortLabel = whole && sentences.length === 1 && words.length <= 5;
    for (const { word, position } of unnamed) {
      if (
        titleCase ||
        shortLabel ||
        !namesAControl(
          words
            .slice(position)
            .join(' ')
            .replace(/^[^\p{L}\p{N}]+/u, ''),
        )
      ) {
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
