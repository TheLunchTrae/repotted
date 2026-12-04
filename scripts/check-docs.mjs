import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { exit, stderr } from 'node:process';

// Docs that explain the code name it, so a rename or deletion that misses
// them shows up here instead of misleading the next reader.
const codeDocs = /^(?:AGENTS\.md|CONTEXT\.md|docs\/developer\/.+\.md)$/u;
const userDocs = /^docs\/user\//u;
const repositoryPath = /^(?:packages|scripts|docs|examples|types|\.config|\.github\/(?:actions|workflows))\//u;
const sourceFileName = /^[\w./-]+\.(?:ts|tsx|mjs)$/u;
const sourcePath = /(?:^|\/)(?:packages|scripts|src)\/|\.(?:ts|tsx|mjs)$/u;
const camelCase = /^[a-z]+[A-Z][A-Za-z\d]*$/u;
const pascalCompound = /^[A-Z][a-z\d]+[A-Z][A-Za-z\d]*$/u;
const member = /^[A-Za-z_$][\w$]*\.([a-z_$][\w$]*)(?:\(\))?$/u;
const issueLink = /\/issues\/\d+|(?:^|[\s(])#\d+\b/u;

function git(...arguments_) {
  return execFileSync('git', arguments_, { encoding: 'utf8', maxBuffer: 64 << 20 });
}

// Files in the working tree that git doesn't ignore, committed or not.
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
  .split('\0')
  .filter((file) => file !== '' && existsSync(file));
const fileSet = new Set(files);
const directories = new Set(
  files.flatMap((file) =>
    file
      .split('/')
      .slice(0, -1)
      .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
  ),
);
const markdown = files.filter((file) => file.endsWith('.md'));

function readText(file) {
  try {
    const text = readFileSync(file, 'utf8');
    return text.includes('\0') ? '' : text;
  } catch {
    return '';
  }
}

// Fenced code shows commands and file contents, not claims about this repository.
function proseLines(file) {
  let fence;
  return readText(file)
    .split('\n')
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
      if (marker !== undefined && (fence === undefined || marker.startsWith(fence))) {
        fence = fence === undefined ? marker : undefined;
        return '';
      }
      return fence === undefined ? line : '';
    });
}

// GitHub's heading anchors come from the rendered text: lowercase,
// punctuation dropped, spaces to hyphens, and -1, -2 on repeats.
function anchors(file) {
  const seen = new Map();
  const result = new Set();
  for (const line of proseLines(file)) {
    const heading = /^#{1,6} (.*)$/u.exec(line);
    if (heading?.[1] === undefined) {
      continue;
    }
    const slug = heading[1]
      .replace(/ #+$/u, '')
      .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
      .replaceAll(/&(?:#\d+|#x[\da-f]+|[a-z]+);/giu, '')
      // Underscores that mark emphasis go; those in code spans stay.
      .replaceAll(/(`[^`]*`)|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, (_, code = '') => code)
      .trim()
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
      .replaceAll(/\s/gu, '-');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    result.add(count === 0 ? slug : `${slug}-${String(count)}`);
  }
  return result;
}

const anchorCache = new Map();
function hasAnchor(file, anchor) {
  if (!anchorCache.has(file)) {
    anchorCache.set(file, anchors(file));
  }
  return anchorCache.get(file).has(anchor);
}

function ignored(paths) {
  if (paths.length === 0) {
    return new Set();
  }
  try {
    return new Set(
      execFileSync('git', ['check-ignore', '--no-index', '--stdin'], { input: paths.join('\n'), encoding: 'utf8' })
        .split('\n')
        .filter(Boolean),
    );
  } catch (error) {
    // check-ignore exits 1 when it ignores none of them.
    if (error.status === 1) {
      return new Set();
    }
    throw error;
  }
}

const sourceWords = new Set(
  files.filter((file) => !file.endsWith('.md')).flatMap((file) => readText(file).match(/[A-Za-z_$][\w$]*/gu) ?? []),
);

// The user guide may name a reader's own files, such as their `main.ts`,
// but not this repository's, which it names with a folder.
const namesThisRepository = (code) => {
  const target = code.replace(/[:#].*$/u, '').replace(/\/$/u, '');
  return (
    target.startsWith('packages/') ||
    fileSet.has(target) ||
    directories.has(target) ||
    (target.includes('/') && files.some((file) => file.endsWith(`/${target}`)))
  );
};

const violations = [];
const unresolvedPaths = [];
const report = (file, line, message) => violations.push({ file, line, message });

// A line and the lines that wrap it: a table row or a list item's first line
// ends at the next row, item, heading, or blank line.
function withContinuation(lines, index) {
  const end = lines.findIndex((next, at) => at > index && /^\s*(?:$|[-*+|#]|\d+\.)/u.test(next));
  return lines.slice(index, end === -1 ? undefined : end).join(' ');
}

function checkLink(file, lineNumber, target) {
  if (/^[a-z][\w+.-]*:/iu.test(target)) {
    return;
  }
  const [targetPath = '', anchor] = target.split('#');
  let decoded = targetPath;
  try {
    decoded = decodeURI(targetPath);
  } catch {
    // A malformed escape names no file; report it as written.
  }
  let resolved = file;
  if (decoded.startsWith('/')) {
    resolved = path.posix.normalize(decoded.slice(1));
  } else if (decoded !== '') {
    resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), decoded));
  }
  if (!fileSet.has(resolved) && !directories.has(resolved.replace(/\/$/u, ''))) {
    report(file, lineNumber, `link to ${target}: no such file`);
  } else if (anchor !== undefined && resolved.endsWith('.md') && !hasAnchor(resolved, anchor)) {
    report(file, lineNumber, `link to ${target}: no such heading`);
  } else if (userDocs.test(file) && sourcePath.test(resolved) && namesThisRepository(resolved)) {
    report(file, lineNumber, `link to ${target}: the user guide describes behavior, not source`);
  }
}

for (const file of markdown) {
  const lines = proseLines(file);
  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const text = line.replaceAll(/`[^`]*`/gu, '');

    for (const [, target] of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
      checkLink(file, lineNumber, target);
    }
    // A reference definition, not a footnote such as [^1]: text.
    const definition = /^ {0,3}\[(?!\^)[^\]]+\]:\s*<?([^\s>]+)>?/u.exec(text);
    if (definition?.[1] !== undefined) {
      checkLink(file, lineNumber, definition[1]);
    }

    if (file.startsWith('docs/') && /\*\*Failure:\*\*/u.test(line) && !issueLink.test(withContinuation(lines, index))) {
      report(file, lineNumber, 'a **Failure:** note links the issue that tracks it');
    }

    for (const match of line.matchAll(/`([^`\n]+)`/gu)) {
      const [span, code = ''] = match;
      // A code span that links to a web page names something outside, such
      // as a web platform or GitHub API, with its documentation.
      const linked =
        line[match.index - 1] === '[' && /^\]\([a-z][\w+.-]*:/iu.test(line.slice(match.index + span.length));
      if (userDocs.test(file) && sourcePath.test(code) && namesThisRepository(code)) {
        report(file, lineNumber, `\`${code}\`: the user guide describes behavior, not source`);
        continue;
      }
      if (!codeDocs.test(file) || linked) {
        continue;
      }
      if (repositoryPath.test(code) && !/[*{<\s]/u.test(code)) {
        const target = code.replace(/[:#].*$/u, '').replace(/\/$/u, '');
        if (!fileSet.has(target) && !directories.has(target)) {
          unresolvedPaths.push({ file, line: lineNumber, target, code });
        }
      } else if (sourceFileName.test(code)) {
        if (!files.some((candidate) => candidate === code || candidate.endsWith(`/${code}`))) {
          report(file, lineNumber, `\`${code}\`: no tracked file has this name`);
        }
      } else {
        const name = camelCase.test(code) || pascalCompound.test(code) ? code : member.exec(code)?.[1];
        if (name !== undefined && !sourceWords.has(name)) {
          report(
            file,
            lineNumber,
            `\`${code}\`: not found in the code or config; link it to its documentation if it names an outside API`,
          );
        }
      }
    }
  });
}

// A doc may name an output or local-only file, such as a build product.
const ignoredPaths = ignored(unresolvedPaths.map(({ target }) => target));
for (const { file, line, target, code } of unresolvedPaths) {
  if (!ignoredPaths.has(target)) {
    report(file, line, `\`${code}\`: no such file or folder`);
  }
}

if (violations.length > 0) {
  violations.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);
  stderr.write(`${violations.map(({ file, line, message }) => `${file}:${String(line)}: ${message}`).join('\n')}\n`);
  exit(1);
}
