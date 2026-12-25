import { setTimeout as delay } from 'node:timers/promises';

import { z } from 'zod';

export class AuthError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AuthError';
  }
}

export class GrantRefusedError extends AuthError {
  constructor(message: string) {
    super(message);
    this.name = 'GrantRefusedError';
  }
}

/** GitHub answered with a server error, which says nothing about the sign-in. */
class GitHubUnavailableError extends AuthError {}

export const storedToken = z.object({
  access_token: z.string().min(1),
  /** Epoch milliseconds; absent when the App does not expire user tokens. */
  expires_at: z.number().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_expires_at: z.number().optional(),
});

export type StoredToken = z.infer<typeof storedToken>;

export interface DeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly pollIntervalSeconds: number;
  readonly expiresAtEpochMilliseconds: number;
}

export interface FlowEnvironment {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly now: () => number;
}

export const defaultEnvironment: FlowEnvironment = {
  fetch: (url, init) => fetch(url, init),
  sleep: (milliseconds) => delay(milliseconds),
  now: () => Date.now(),
};

const deviceCodeResponse = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri: z.string(),
  interval: z.number(),
  expires_in: z.number(),
});

const errorResponse = z.object({ error: z.string(), error_description: z.string().optional() });

// GitHub answers token requests with 200 and either a token or an error code.
const tokenResponse = z.union([
  z.object({
    access_token: z.string().min(1),
    expires_in: z.number().optional(),
    refresh_token: z.string().min(1).optional(),
    refresh_token_expires_in: z.number().optional(),
  }),
  errorResponse,
]);

async function post(environment: FlowEnvironment, url: string, fields: Record<string, string>): Promise<unknown> {
  const response = await environment.fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  if (response.status >= 500) {
    throw new GitHubUnavailableError(`GitHub sign-in failed: HTTP ${response.status}`);
  }
  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = errorResponse.safeParse(data);
    if (parsed.success) {
      throw new GrantRefusedError(`GitHub sign-in failed: ${parsed.data.error_description ?? parsed.data.error}`);
    }
    throw new AuthError(`GitHub sign-in failed: HTTP ${response.status}`);
  }
  return data;
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AuthError('GitHub sign-in failed: GitHub answered in a form Repotted does not recognise');
  }
  return parsed.data;
}

function toStored(environment: FlowEnvironment, token: z.infer<typeof tokenResponse>): StoredToken {
  if ('error' in token) {
    throw new GrantRefusedError(`GitHub sign-in failed: ${token.error_description ?? token.error}`);
  }
  const now = environment.now();
  return {
    access_token: token.access_token,
    ...(token.expires_in === undefined ? {} : { expires_at: now + token.expires_in * 1000 }),
    ...(token.refresh_token === undefined ? {} : { refresh_token: token.refresh_token }),
    ...(token.refresh_token_expires_in === undefined
      ? {}
      : { refresh_expires_at: now + token.refresh_token_expires_in * 1000 }),
  };
}

export async function requestDeviceCode(clientId: string, environment: FlowEnvironment): Promise<DeviceCode> {
  const code = parse(
    deviceCodeResponse,
    await post(environment, 'https://github.com/login/device/code', { client_id: clientId }),
  );
  return {
    deviceCode: code.device_code,
    userCode: code.user_code,
    verificationUri: code.verification_uri,
    pollIntervalSeconds: code.interval,
    expiresAtEpochMilliseconds: environment.now() + code.expires_in * 1000,
  };
}

export async function waitForToken(
  clientId: string,
  code: DeviceCode,
  environment: FlowEnvironment,
): Promise<StoredToken> {
  let pollIntervalSeconds = code.pollIntervalSeconds;
  let whyUnreachable: string | undefined;
  while (environment.now() < code.expiresAtEpochMilliseconds) {
    await environment.sleep(pollIntervalSeconds * 1000);
    let answer: unknown;
    try {
      answer = await post(environment, 'https://github.com/login/oauth/access_token', {
        client_id: clientId,
        device_code: code.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
    } catch (error) {
      if (error instanceof AuthError && !(error instanceof GitHubUnavailableError)) {
        throw error;
      }
      whyUnreachable = error instanceof Error ? error.message : String(error);
      pollIntervalSeconds += 5;
      continue;
    }
    whyUnreachable = undefined;
    const token = parse(tokenResponse, answer);
    if ('error' in token && token.error === 'authorization_pending') {
      continue;
    }
    if ('error' in token && token.error === 'slow_down') {
      // GitHub asks for five more seconds between polls each time.
      pollIntervalSeconds += 5;
      continue;
    }
    return toStored(environment, token);
  }
  throw new AuthError(
    whyUnreachable === undefined
      ? 'The sign-in code expired before it was entered. Sign in again.'
      : `The sign-in code expired while GitHub could not be reached: ${whyUnreachable}. Sign in again.`,
  );
}

// Device-flow tokens refresh without a client secret.
export async function refreshToken(
  clientId: string,
  refresh: string,
  environment: FlowEnvironment,
): Promise<StoredToken> {
  return toStored(
    environment,
    parse(
      tokenResponse,
      await post(environment, 'https://github.com/login/oauth/access_token', {
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: refresh,
      }),
    ),
  );
}
