import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
const issueLink = /\/issues\/\d+|(?:^|\s)#\d+\b/u;

function git(...arguments_) {
  return execFileSync('git', arguments_, { encoding: 'utf8', maxBuffer: 64 << 20 });
}

const tracked = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
const trackedSet = new Set(tracked);
const directories = new Set(
  tracked.flatMap((file) =>
    file
      .split('/')
      .slice(0, -1)
      .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
  ),
);
const markdown = tracked.filter((file) => file.endsWith('.md'));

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
  let fenced = false;
  return readText(file)
    .split('\n')
    .map((line) => {
      if (/^\s*```/u.test(line)) {
        fenced = !fenced;
        return '';
      }
      return fenced ? '' : line;
    });
}

// GitHub's heading anchors: lowercase, punctuation dropped, spaces to hyphens,
// and -1, -2 on repeats.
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

let sourceWords;
function inSource(word) {
  if (sourceWords === undefined) {
    sourceWords = new Set();
    for (const file of tracked) {
      if (!file.endsWith('.md')) {
        for (const match of readText(file).matchAll(/[A-Za-z_$][\w$]*/gu)) {
          sourceWords.add(match[0]);
        }
      }
    }
  }
  return sourceWords.has(word);
}

const violations = [];
const unresolvedPaths = [];
const report = (file, line, message) => violations.push({ file, line, message });

for (const file of markdown) {
  const lines = proseLines(file);
  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const text = line.replaceAll(/`[^`]*`/gu, '');

    for (const [, target] of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
      if (/^[a-z][\w+.-]*:/iu.test(target)) {
        continue;
      }
      const [targetPath = '', anchor] = target.split('#');
      const resolved =
        targetPath === ''
          ? file
          : path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURI(targetPath)));
      if (!trackedSet.has(resolved) && !directories.has(resolved.replace(/\/$/u, ''))) {
        report(file, lineNumber, `link to ${target}: no such file`);
      } else if (anchor !== undefined && resolved.endsWith('.md') && !hasAnchor(resolved, anchor)) {
        report(file, lineNumber, `link to ${target}: no such heading`);
      } else if (userDocs.test(file) && sourcePath.test(resolved)) {
        report(file, lineNumber, `link to ${target}: the user guide describes behavior, not source`);
      }
    }

    if (file.startsWith('docs/') && /\*\*Failure:\*\*/u.test(line) && !issueLink.test(line)) {
      report(file, lineNumber, 'a **Failure:** note links the issue that tracks it');
    }

    for (const [, code] of line.matchAll(/`([^`\n]+)`/gu)) {
      if (userDocs.test(file) && sourcePath.test(code)) {
        report(file, lineNumber, `\`${code}\`: the user guide describes behavior, not source`);
        continue;
      }
      if (!codeDocs.test(file)) {
        continue;
      }
      if (repositoryPath.test(code) && !/[*{<\s]/u.test(code)) {
        const target = code.replace(/[:#].*$/u, '').replace(/\/$/u, '');
        if (!trackedSet.has(target) && !directories.has(target)) {
          unresolvedPaths.push({ file, line: lineNumber, target, code });
        }
      } else if (sourceFileName.test(code)) {
        if (!tracked.some((candidate) => candidate === code || candidate.endsWith(`/${code}`))) {
          report(file, lineNumber, `\`${code}\`: no tracked file has this name`);
        }
      } else {
        const name = camelCase.test(code) || pascalCompound.test(code) ? code : member.exec(code)?.[1];
        if (name !== undefined && !inSource(name)) {
          report(file, lineNumber, `\`${code}\`: not found in the code or config`);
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
