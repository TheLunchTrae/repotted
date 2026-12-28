import { z } from 'zod';

import { type GitHub, GitHubError, pathSegment } from './client.js';

const app = z.object({ id: z.number().int(), slug: z.string(), name: z.string() });

export type FoundGitHubApp = z.infer<typeof app>;

/** Also takes the app's address on github.com. */
export function gitHubAppSlug(typed: string): string | undefined {
  const trimmed = typed.trim();
  const slug = /^(?:https?:\/\/)?(?:www\.)?github\.com\/apps\/([^/?#]+)\/?(?:[?#].*)?$/iu.exec(trimmed)?.[1] ?? trimmed;
  return /^[a-z0-9][a-z0-9-]*$/iu.test(slug) ? slug.toLowerCase() : undefined;
}

/** GitHub answers for any public app, and for a private one only to its owner. Undefined when it answers that there is none. */
export async function findGitHubApp(github: GitHub, slug: string): Promise<FoundGitHubApp | undefined> {
  let answer: unknown;
  try {
    answer = await github.request('GET', `/apps/${pathSegment(slug)}`);
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404 && error.receivedResponse) {
      return undefined;
    }
    throw error;
  }
  const found = app.safeParse(answer);
  if (!found.success) {
    throw new Error(`GitHub’s answer for the app ${slug} wasn’t an app.`);
  }
  return found.data;
}
