import { isRecord } from '../shared/records.js';

const largestVariableBytes = 48 * 1024;

export function variableValueProblem(value: string): string | undefined {
  return new TextEncoder().encode(value).byteLength > largestVariableBytes
    ? 'A variable can hold at most 48 KB'
    : undefined;
}

/**
 * Each takes time in proportion to the text: a repeat has an end where many tokens could start in one run of its
 * characters, and a JSON Web Token is found by its first dot, looking back from there for its start.
 */
const secretFormats: readonly (readonly [RegExp, string])[] = [
  [/\bgh[oprsu]_[A-Za-z0-9]{36}|\bgithub_pat_\w{40}/u, 'a GitHub token'],
  [/\bnpm_[A-Za-z0-9]{36}/u, 'an npm token'],
  [/\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/u, 'an AWS access key ID'],
  [/\bxox[a-z]-[\w-]{10}|\bxapp-\d-[\w-]{10}/u, 'a Slack token'],
  [/hooks\.slack\.com\/services\/T\w+\/B\w+\/\w/u, 'a Slack webhook'],
  [/\bAIza[\w-]{35}/u, 'a Google API key'],
  [/\b[rs]k_live_[A-Za-z0-9]{16}/u, 'a Stripe live key'],
  [/\bsk-(?=[\w-]{0,200}\d)[\w-]{20}/u, 'an API key'],
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/u, 'a private key'],
  [/\.(?<=\beyJ[\w-]{8,}\.)eyJ[\w-]{8,}\.[\w-]{16}/u, 'a JSON Web Token'],
];

/**
 * The same formats with any text around them and in any case, as a token pasted into a name and put in uppercase has.
 * Each asks for more than `secretFormats` where words joined in an ordinary name could pass for one.
 */
const secretFormatsWithinNames: typeof secretFormats = [
  [/gh[oprsu]_[a-z0-9]{36}|github_pat_[a-z0-9]{22}/iu, 'a GitHub token'],
  [/npm_[a-z0-9]{36}/iu, 'an npm token'],
  [/(?:akia|asia)(?:[a-z2-7]{16}(?![a-z0-9])|(?=[a-z]{0,15}[2-7])[a-z2-7]{16})/iu, 'an AWS access key ID'],
  [/xox[a-z]-[\w-]{10}|xapp-\d-[\w-]{10}/iu, 'a Slack token'],
  [/hooks\.slack\.com\/services\/T\w+\/B\w+\/\w/iu, 'a Slack webhook'],
  [/aiza[\w-]{35}/iu, 'a Google API key'],
  [/[rs]k_live_[a-z0-9]{20}/iu, 'a Stripe live key'],
  [/sk-[\w-]{0,40}(?=[a-z]{0,19}\d)[a-z0-9]{20}/iu, 'an API key'],
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/iu, 'a private key'],
  [/\.(?<=eyj[\w-]{8,}\.)eyj[\w-]{8,}\.[\w-]{16}/iu, 'a JSON Web Token'],
];

function formatFoundIn(text: string, formats: typeof secretFormats): string | undefined {
  return formats.find(([format]) => format.test(text))?.[1];
}

/**
 * What a value in a well-known secret format is, as "a GitHub token". A value in any other format gives undefined.
 * Only as much of it is read as a variable can hold.
 */
export function looksLikeSecret(value: string): string | undefined {
  return formatFoundIn(value.slice(0, largestVariableBytes), secretFormats);
}

/** As `looksLikeSecret`, for text given as a secret's name, which never holds a value whatever is around it. */
export function holdsSecretInName(name: string): string | undefined {
  return formatFoundIn(name, secretFormats) ?? formatFoundIn(name, secretFormatsWithinNames);
}

export interface VariableLikeSecret {
  readonly name: string;
  readonly environment?: string;
  readonly message: string;
}

function recordsIn(list: unknown): readonly Readonly<Record<string, unknown>>[] {
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

/** The message never repeats the value. A draft's entries can hold anything. */
export function variablesLikeSecrets(
  { variables, environments }: { readonly variables?: unknown; readonly environments?: unknown },
  { drafts = false }: { readonly drafts?: boolean } = {},
): VariableLikeSecret[] {
  const variablesOf = (list: unknown, environment?: string): VariableLikeSecret[] =>
    recordsIn(list).flatMap(({ name, value }) => {
      const secret = typeof value === 'string' ? looksLikeSecret(value) : undefined;
      if (secret === undefined || typeof name !== 'string') {
        return [];
      }
      const where = environment === undefined ? '' : ` of ${drafts ? 'draft ' : ''}environment "${environment}"`;
      const noun = drafts && environment === undefined ? 'Draft variable' : 'Variable';
      return [
        {
          name,
          ...(environment === undefined ? {} : { environment }),
          message: `${noun} "${name}"${where} looks like ${secret}. A variable isn't hidden in logs; use a secret instead.`,
        },
      ];
    });
  return [
    ...recordsIn(environments).flatMap((entry) => variablesOf(entry['variables'], String(entry['name']))),
    ...variablesOf(variables),
  ];
}
