import { isRecord } from '../shared/records.js';

const largestVariableBytes = 48 * 1024;

export function variableValueProblem(value: string): string | undefined {
  return new TextEncoder().encode(value).byteLength > largestVariableBytes
    ? 'A variable can hold at most 48 KB'
    : undefined;
}

const secretFormats: readonly (readonly [RegExp, string])[] = [
  [/\bgh[oprsu]_[A-Za-z0-9]{36,}|\bgithub_pat_\w{40,}/u, 'a GitHub token'],
  [/\bnpm_[A-Za-z0-9]{36}/u, 'an npm token'],
  [/\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/u, 'an AWS access key ID'],
  [/\bxox[a-z]-[\w-]{10,}|\bxapp-\d-[\w-]{10,}/u, 'a Slack token'],
  [/hooks\.slack\.com\/services\/T\w+\/B\w+\/\w+/u, 'a Slack webhook'],
  [/\bAIza[\w-]{35}/u, 'a Google API key'],
  [/\b[rs]k_live_[A-Za-z0-9]{16,}/u, 'a Stripe live key'],
  [/\bsk-(?=[\w-]*\d)[\w-]{20,}/u, 'an API key'],
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/u, 'a private key'],
  [/\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{16,}/u, 'a JSON Web Token'],
];

/** What a value in a well-known secret format is, as "a GitHub token". A value in any other format gives undefined. */
export function looksLikeSecret(value: string): string | undefined {
  return secretFormats.find(([format]) => format.test(value))?.[1];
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
