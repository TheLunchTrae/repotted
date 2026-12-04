import { argv, exit, stderr } from 'node:process';

// Pull requests merge by squash, and the squash commit's subject on main is
// the pull request's title followed by its number, as in `fix: keep x (#12)`.

const types = ['build', 'chore', 'ci', 'docs', 'feat', 'fix', 'perf', 'refactor', 'revert', 'style', 'test'];
const limit = 72;
const title = argv[2] ?? '';

const problems = [];
if (!new RegExp(`^(?:${types.join('|')})(?:\\([a-z\\d-]+\\))?!?: \\S`, 'u').test(title)) {
  problems.push(
    `start with a Conventional Commits type such as fix: or docs(scope): (${types.join(', ')}), with a scope of lowercase letters, digits, and hyphens`,
  );
} else if (!/^[^:]+: (?!\p{Lu})/u.test(title)) {
  problems.push('start the description after the type in lowercase');
}
if (title.length > limit) {
  problems.push(`shorten it to ${String(limit)} characters or fewer; it has ${String(title.length)}`);
}
if (/[.!?]$/u.test(title)) {
  problems.push('drop the punctuation that ends it');
}

if (problems.length > 0) {
  stderr.write(`Pull request title "${title}":\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`);
  exit(1);
}
