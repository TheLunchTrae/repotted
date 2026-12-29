import { expect, test } from 'vitest';

import { parseProfile } from '../../src/profiles/profile.js';
import { variableEntry } from '../../src/profiles/schema.js';
import { holdsSecretInName, looksLikeSecret, variablesLikeSecrets } from '../../src/profiles/variable-values.js';

function problemsOf(entry: unknown): string[] {
  return (variableEntry.safeParse(entry).error?.issues ?? []).map((issue) => issue.message);
}

test.each(['TEAM_ID', '_x1', 'github', 'A'])('%s is a variable name', (name) => {
  expect(problemsOf({ name, value: '' })).toEqual([]);
});

test.each(['1TEAM', 'TEAM-ID', 'TEAM ID', '', 'ÉQUIPE'])('%j is no variable name', (name) => {
  const message = 'A variable name is letters, digits and underscores, and cannot start with a digit';
  expect(problemsOf({ name, value: 'x' })).toEqual([message]);
  expect(problemsOf({ name, absent: true })).toEqual([message]);
});

test('a name cannot start with GITHUB_ in any case', () => {
  expect(problemsOf({ name: 'gitHub_TEAM', value: 'x' })).toEqual([
    'A variable name cannot start with GITHUB_, which GitHub keeps for itself',
  ]);
});

test.each([42, true])('%s without quotes is refused with what to do', (value) => {
  expect(problemsOf({ name: 'TEAM', value })).toEqual([
    "value is text, so put a number, true or false in quotes, as '42'",
  ]);
});

test('a value holds 48 KB, counted in bytes', () => {
  expect(problemsOf({ name: 'TEAM', value: 'é'.repeat(24 * 1024) })).toEqual([]);
  expect(problemsOf({ name: 'TEAM', value: 'é'.repeat(24 * 1024) + 'x' })).toEqual([
    'A variable can hold at most 48 KB',
  ]);
});

// Joined here, so no scanner takes this file for one that holds secrets.
test.each([
  ['a GitHub token', ['ghs', 'a1'.repeat(18)], '_'],
  ['a GitHub token', ['github', 'pat', 'a1'.repeat(30)], '_'],
  ['an npm token', ['npm', 'a1'.repeat(18)], '_'],
  ['an AWS access key ID', ['AKIA', 'QWERTYUIOPASDFGH'], ''],
  ['a Slack token', ['xoxb', '1234567890', 'abcdef'], '-'],
  ['a Slack webhook', ['https://hooks.slack.com', 'services', 'T0001', 'B0001', 'abcdef'], '/'],
  ['a Google API key', ['AIza', 'a1b2c'.repeat(7)], ''],
  ['a Stripe live key', ['sk', 'live', 'a1'.repeat(12)], '_'],
  ['an API key', ['sk', 'ant', 'api03', 'a1'.repeat(12)], '-'],
  ['a private key', ['-----BEGIN RSA PRIVATE', 'KEY-----\nabc'], ' '],
  ['a JSON Web Token', ['eyJhbGciOiJI', 'eyJzdWIiOiIx', 'a1'.repeat(12)], '.'],
])('%s is recognized', (described, parts, separator) => {
  expect(looksLikeSecret(parts.join(separator))).toBe(described);
  expect(looksLikeSecret(`key=${parts.join(separator)}`)).toBe(described);
});

test.each([
  ['a GitHub token', ['ghp', 'a1'.repeat(18)], '_'],
  ['a GitHub token', ['github', 'pat', `11${'a1'.repeat(10)}`, 'a1'.repeat(29)], '_'],
  ['an npm token', ['npm', 'a1'.repeat(18)], '_'],
  ['an AWS access key ID', ['AKIA', 'QWERTY2IOPASDFGH'], ''],
  ['a Slack token', ['xoxb', '1234567890', 'abcdef'], '-'],
  ['a Slack webhook', ['https://hooks.slack.com', 'services', 'T0001', 'B0001', 'abcdef'], '/'],
  ['a Google API key', ['AIza', 'a1b2c'.repeat(7)], ''],
  ['a Stripe live key', ['sk', 'live', 'a1'.repeat(12)], '_'],
  ['an API key', ['sk', 'ant', 'api03', 'a1'.repeat(12)], '-'],
  ['a private key', ['-----BEGIN RSA PRIVATE', 'KEY-----\nabc'], ' '],
  ['a JSON Web Token', ['eyJhbGciOiJI', 'eyJzdWIiOiIx', 'a1'.repeat(12)], '.'],
])('%s is found in a name with any text around it and in any case', (described, parts, separator) => {
  const token = parts.join(separator);
  for (const name of [token, `API_KEY_${token}`, `API_KEY${token}`, `${token}_OLD`, `API_KEY${token}OLD`]) {
    expect(holdsSecretInName(name)).toBe(described);
    expect(holdsSecretInName(name.toUpperCase())).toBe(described);
    expect(holdsSecretInName(name.toLowerCase())).toBe(described);
  }
});

test('an AWS access key ID without a digit is found where nothing goes on after it', () => {
  const id = ['AKIA', 'QWERTYUIOPASDFGH'].join('');
  for (const name of [id, `KEY${id}`, `KEY_${id}_OLD`]) {
    expect(holdsSecretInName(name)).toBe('an AWS access key ID');
  }
});

test.each([
  'risk-engine-production-key-2',
  'AKIA_ROLE',
  'DISK_LIVE_ENVIRONMENT_PASSWORD_2',
  'GHP_TOKEN',
  'NPM_TOKEN',
  'MY_GITHUB_PAT_FOR_THE_DEPLOYMENT_OF_EVERY_APP_IN_PRODUCTION',
  'SLOVAKIACERTIFICATEPASSWORD',
  'ASIAPACIFICPRODUCTIONCERTIFICATE',
  'STRIPE_SK_LIVE_KEY',
  'APP_STORE_CONNECT_DISTRIBUTION_CERTIFICATE_PASSWORD',
])('%s is an ordinary name', (name) => {
  expect(holdsSecretInName(name)).toBeUndefined();
});

test.each([
  'A1B2C3D4E5',
  '69a6de70-03db-47e3-e053-5b8c7c11a4d1',
  'https://example.com',
  'sk-loading-spinner-circle',
  '',
])('%j is no known secret', (value) => {
  expect(looksLikeSecret(value)).toBeUndefined();
});

test('a draft value over 48 KB is a warning that names the draft, wherever it is', async () => {
  const value = 'x'.repeat(48 * 1024 + 1);
  const draft = `{ name: LONG, draft: true, value: ${value} }`;
  const { warnings } = await parseProfile(
    `variables: [${draft}]\nenvironments: [{ name: qa, draft: true, variables: [{ name: LONG, value: ${value} }] }]\n`,
    '.',
  );
  expect(warnings).toEqual([
    'Draft environment "qa": A variable can hold at most 48 KB at variables[0].value',
    'Draft variable "LONG": A variable can hold at most 48 KB at value',
  ]);
});

test('only as much of a value as a variable can hold is searched for a secret', () => {
  const token = ['ghp', 'a1'.repeat(18)].join('_');
  const padding = 'x '.repeat(24 * 1024);
  const variablesWith = (value: string) => ({ variables: [{ name: 'LONG', draft: true, value }] });
  expect(variablesLikeSecrets(variablesWith(`${token} ${padding}`), { drafts: true })).toHaveLength(1);
  expect(variablesLikeSecrets(variablesWith(`${padding}${token}`), { drafts: true })).toEqual([]);
});

test.each(['sk-', 'eyJ-', 'eyJabcdefgh.', '-----BEGIN A ', 'hooks.slack.com/services/T', 'ghp_', 'a '])(
  'a long text that repeats %j is checked without delay',
  (repeated) => {
    const text = repeated.repeat((512 * 1024) / repeated.length);
    const started = performance.now();
    expect(looksLikeSecret(text)).toBeUndefined();
    expect(holdsSecretInName(text)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(5000);
  },
);
