import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { exit, stderr } from 'node:process';

import ts from 'typescript';

// The web app writes everything it shows in sentence case: the first word
// and proper names are capitalized, and app concepts such as profile or
// ruleset stay lowercase however central they are.

// Product, brand, platform, and key names, and GitHub's own names for its
// features and permissions. "the App" is the Repotted App, and "the Worker"
// is its Cloudflare Worker.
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
  'CodeQL',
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
  'Worker',
  'Workflows',
]);
// Names whose words aren't names on their own, such as Advanced Security.
const properPhrases = [
  'Advanced Security',
  'Agentic Autofix',
  'AI Scan',
  'Code Security',
  'Copilot Autofix',
  'Enterprise Cloud',
  'OpenID Connect',
  'Secret Protection',
].map((phrase) => phrase.split(' '));
// Props that hold names, paths, or markup rather than words a person reads.
const codeAttributes = new Set(['class', 'className', 'd', 'href', 'id', 'key', 'pattern', 'src', 'style', 'viewBox']);
// Calls whose string arguments are keys, selectors, or patterns, not text.
const codeCalls = new Set([
  'addEventListener',
  'closest',
  'endsWith',
  'get',
  'getAttribute',
  'getItem',
  'has',
  'includes',
  'indexOf',
  'match',
  'querySelector',
  'querySelectorAll',
  'RegExp',
  'removeEventListener',
  'removeItem',
  'replace',
  'replaceAll',
  'setAttribute',
  'setItem',
  'split',
  'startsWith',
  'test',
]);
const determiners = /^(?:an?|each|every|its|our|that|the|their|these|this|those|your)$/iu;
const controlNouns =
  /^(?:button|card|checkbox|column|dialog|editor|field|filter|link|list|menu|option|page|panel|section|switch|tab|toggle)$/iu;
const comparisons = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.InKeyword,
]);

const sources = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.ts', '*.tsx'],
  {
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((file) => file.startsWith('packages/web/src/') && existsSync(file));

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

function binds(binding, name) {
  if (ts.isIdentifier(binding)) {
    return binding.text === name;
  }
  return binding.elements.some((element) => !ts.isOmittedExpression(element) && binds(element.name, name));
}

// The initializer of the const an identifier names, found through the scopes
// around it. A parameter or prop of that name comes first and shows no text.
function constValue(identifier) {
  for (let scope = identifier.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => binds(parameter.name, identifier.text))) {
      return undefined;
    }
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements) {
        if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
          const declaration = statement.declarationList.declarations.find((candidate) =>
            binds(candidate.name, identifier.text),
          );
          if (declaration !== undefined) {
            return ts.isIdentifier(declaration.name) ? declaration.initializer : undefined;
          }
        }
      }
    }
  }
  return undefined;
}

// Whether every text an inserted value can be ends a sentence, or in JSX it
// shows only elements or nothing. A value whose text the file doesn't show,
// such as a prop, doesn't: `{count} Profiles` and `{failure} Reload the page.`
// look alike, so a sentence that follows one is checked as if it continued.
// `followed` holds the consts already read, so consts that name each other end
// the search.
function endsSentence(expression, followed = new Set()) {
  if (expression === undefined) {
    return false;
  }
  if (
    expression.kind === ts.SyntaxKind.FalseKeyword ||
    expression.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(expression) && expression.text === 'undefined')
  ) {
    return true;
  }
  if (ts.isIdentifier(expression)) {
    if (followed.has(expression.text)) {
      return false;
    }
    followed.add(expression.text);
    return endsSentence(constValue(expression), followed);
  }
  if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression) || ts.isJsxFragment(expression)) {
    return true;
  }
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return endsSentence(expression.right, followed);
  }
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return /[.!?:…]\s*$/u.test(expression.text);
  }
  if (ts.isTemplateExpression(expression)) {
    return endsSentence(expression.templateSpans.at(-1)?.literal, followed);
  }
  if (ts.isTemplateTail(expression)) {
    return /[.!?:…]\s*$/u.test(expression.text);
  }
  if (ts.isParenthesizedExpression(expression)) {
    return endsSentence(expression.expression, followed);
  }
  if (ts.isConditionalExpression(expression)) {
    return endsSentence(expression.whenTrue, new Set(followed)) && endsSentence(expression.whenFalse, followed);
  }
  return false;
}

// Cookie and header syntax, and YAML the app writes, are code.
const isCode = (text) => /\p{L}=/u.test(text) || (/\n/u.test(text) && /^\s*(?:- )?[\w-]+:(?: |$)/mu.test(text));

// The expression a string literal is the value of, past the parentheses,
// branches, and joins that only pass it along.
function valueOf(node) {
  let current = node;
  if (ts.isTemplateHead(node)) {
    current = node.parent;
  } else if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
    current = node.parent.parent;
  }
  for (;;) {
    const { parent } = current;
    if (ts.isTemplateSpan(parent)) {
      current = parent.parent;
    } else if (
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent) ||
      (ts.isConditionalExpression(parent) && parent.condition !== current) ||
      (ts.isBinaryExpression(parent) &&
        !comparisons.has(parent.operatorToken.kind) &&
        !(parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.left === current))
    ) {
      current = parent;
    } else {
      return current;
    }
  }
}

// Whether a string literal is text a person reads, not a key, a type, a
// module, or a value compared or searched for.
function isShownText(node, source) {
  const value = valueOf(node);
  const { parent } = value;
  if (ts.isBinaryExpression(parent) || ts.isConditionalExpression(parent)) {
    return false;
  }
  if (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    ts.isLiteralTypeNode(parent) ||
    ts.isModuleDeclaration(parent) ||
    ts.isElementAccessExpression(parent) ||
    ts.isCaseClause(parent) ||
    ts.isComputedPropertyName(parent)
  ) {
    return false;
  }
  if (
    (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent)) &&
    parent.name === value
  ) {
    return false;
  }
  if (ts.isJsxAttribute(parent) || (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent))) {
    const attribute = ts.isJsxAttribute(parent) ? parent : parent.parent;
    return !codeAttributes.has(attribute.name.getText(source));
  }
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression !== value) {
    const callee = parent.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) {
      return false;
    }
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText(source);
    return !codeCalls.has(name);
  }
  return true;
}

// Each piece of text the app shows. `start` is false for text that continues
// a sentence after an inserted value, as in `{count} profiles`, and `end` is
// false for text that an inserted value completes, as in `New ${kind}` or
// `'Delete ' + name`.
function textsIn(file) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind);
  const texts = [];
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
      const continues = previous !== undefined && ts.isJsxExpression(previous) && !endsSentence(previous.expression);
      add(node, node.text, !continues, next === undefined || !ts.isJsxExpression(next));
    } else if (
      (ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node)) &&
      !isCode(node.text) &&
      isShownText(node, source)
    ) {
      const { parent } = node;
      const joined = ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
      let previous;
      if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        previous = parent.expression;
      } else if (joined && parent.right === node) {
        previous = parent.left;
      }
      const start = previous === undefined || endsSentence(previous);
      const end = !(ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || (joined && parent.left === node));
      add(node, node.text, start, end);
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

const texts = sources.flatMap(textsIn);
// Text that names another control quotes that control's label as written.
const labels = new Set([
  ...sources.flatMap(labelsIn),
  ...texts.filter(({ start, text }) => start && text.split(' ').length <= 6).map(({ text }) => text),
]);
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
