import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { exit, stderr } from 'node:process';

// Docs that explain the code name it, so a rename or deletion that misses
// them shows up here instead of misleading the next reader.
const codeDocs = /^(?:AGENTS\.md|CONTEXT\.md|docs\/developer\/.+\.md)$/u;
const repositoryPath = /^(?:packages|scripts|docs|examples|types|\.config|\.github\/(?:actions|workflows))\//u;
const sourceFileName = /^[\w./-]+\.(?:ts|tsx|mjs)$/u;
const camelCase = /^[a-z]+[A-Z][A-Za-z\d]*$/u;
const pascalCompound = /^[A-Z][a-z\d]+[A-Z][A-Za-z\d]*$/u;
const guidePage = /^packages\/web\/src\/guide\/pages\/.+\.tsx$/u;
const linkToGuide = /https:\/\/repotted\.dev\/guide(?:\/([\w-]+))?(?:#([\w-]+))?/gu;
const guideLinkToRepository = /https:\/\/github\.com\/TheLunchTrae\/repotted\/blob\/main\/([^"#]+)(?:#([^"]+))?/gu;
const member = /^[A-Za-z_$][\w$]*\.([a-z_$][\w$]*)(?:\(\))?$/u;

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

// Fenced code shows commands and file contents, not claims about this repository.
function proseLines(file) {
  let fence;
  return readFileSync(file, 'utf8')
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

// GitHub's heading anchors are lowercase, with punctuation dropped and spaces
// turned into hyphens.
function anchors(file) {
  return new Set(
    proseLines(file)
      .flatMap((line) => /^#{1,6} (.*)$/u.exec(line)?.[1] ?? [])
      .map((heading) =>
        heading
          .toLowerCase()
          .replaceAll(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
          .replaceAll(/\s/gu, '-'),
      ),
  );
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
  files
    .filter((file) => !file.endsWith('.md'))
    .flatMap((file) => readFileSync(file, 'utf8').match(/[A-Za-z_$][\w$]*/gu) ?? []),
);

const violations = [];
const unresolvedPaths = [];
const report = (file, line, message) => violations.push({ file, line, message });

function checkLink(file, lineNumber, target) {
  if (/^[a-z][\w+.-]*:/iu.test(target)) {
    return;
  }
  const [targetPath = '', anchor] = target.split('#');
  const resolved = targetPath === '' ? file : path.posix.join(path.posix.dirname(file), targetPath);
  if (!fileSet.has(resolved) && !directories.has(resolved.replace(/\/$/u, ''))) {
    report(file, lineNumber, `link to ${target}: no such file`);
  } else if (anchor !== undefined && resolved.endsWith('.md') && !hasAnchor(resolved, anchor)) {
    report(file, lineNumber, `link to ${target}: no such heading`);
  }
}

const guideSections = new Map(
  files
    .filter((file) => guidePage.test(file))
    .map((file) => {
      const source = readFileSync(file, 'utf8');
      return [
        /^ {2}slug: '([^']*)'/mu.exec(source)?.[1],
        new Set([...source.matchAll(/^ {6}id: '([^']+)'/gmu)].map(([, id]) => id)),
      ];
    }),
);

function checkLinksBetweenGuideAndRepository(file) {
  const text = readFileSync(file, 'utf8');
  const lineAt = (index) => text.slice(0, index).split('\n').length;
  for (const { 0: link, 1: slug = '', 2: section, index } of text.matchAll(linkToGuide)) {
    const sections = guideSections.get(slug);
    if (sections === undefined) {
      report(file, lineAt(index), `link to ${link}: the guide has no such page`);
    } else if (section !== undefined && !sections.has(section)) {
      report(file, lineAt(index), `link to ${link}: the page has no such section`);
    }
  }
  if (guidePage.test(file)) {
    for (const { 0: link, 1: target, 2: anchor, index } of text.matchAll(guideLinkToRepository)) {
      if (!fileSet.has(target)) {
        report(file, lineAt(index), `link to ${link}: no such file`);
      } else if (anchor !== undefined && !hasAnchor(target, anchor)) {
        report(file, lineAt(index), `link to ${link}: no such heading`);
      }
    }
  }
}

for (const file of files.filter((name) => /\.(?:md|tsx?)$/u.test(name))) {
  checkLinksBetweenGuideAndRepository(file);
}

// A code span can wrap onto the next line of its paragraph.
const codeSpan = /`((?:[^`\n]|\n(?![^\S\n]*(?:\n|$)))+)`/gu;

for (const file of markdown) {
  const prose = proseLines(file).join('\n');
  const lineAt = (index) => prose.slice(0, index).split('\n').length;

  const withoutCode = prose.replaceAll(codeSpan, (span) => span.replaceAll(/[^\n]/gu, ' '));
  for (const { index, 1: target } of withoutCode.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
    checkLink(file, lineAt(index), target);
  }

  for (const { 0: span, 1: code, index } of prose.matchAll(codeSpan)) {
    const line = lineAt(index);
    // A code span that links to a web page names something outside, such
    // as a web platform or GitHub API, with its documentation.
    const linked = prose[index - 1] === '[' && /^\]\([a-z][\w+.-]*:/iu.test(prose.slice(index + span.length));
    if (!codeDocs.test(file) || linked) {
      continue;
    }
    if (repositoryPath.test(code) && !/[*{<\s]/u.test(code)) {
      const target = code.replace(/[:#].*$/u, '').replace(/\/$/u, '');
      if (!fileSet.has(target) && !directories.has(target)) {
        unresolvedPaths.push({ file, line, target, code });
      }
    } else if (sourceFileName.test(code)) {
      if (!files.some((candidate) => candidate === code || candidate.endsWith(`/${code}`))) {
        report(file, line, `\`${code}\`: no tracked file has this name`);
      }
    } else {
      const name = camelCase.test(code) || pascalCompound.test(code) ? code : member.exec(code)?.[1];
      if (name !== undefined && !sourceWords.has(name)) {
        report(
          file,
          line,
          `\`${code}\`: not found in the code or config; link it to its documentation if it names an outside API`,
        );
      }
    }
  }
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
