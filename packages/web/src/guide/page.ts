import type { JSX } from 'preact';

/** The address of each page under /guide; the first page has none. */
export type GuideSlug =
  | ''
  | 'how-it-works'
  | 'first-apply'
  | 'access'
  | 'keeping-profiles'
  | 'repositories'
  | 'profiles'
  | 'assigning'
  | 'applying'
  | 'shared-definitions'
  | 'variables-and-secrets'
  | 'import-and-export'
  | 'troubleshooting'
  | 'profile-file'
  | 'command-line'
  | 'agents'
  | 'json-output';

export interface GuideSection {
  /** The section's address on its page. Links from elsewhere use it, so it stays when the title changes. */
  readonly id: string;
  readonly title: string;
  readonly body: JSX.Element;
}

export interface GuidePage {
  readonly slug: GuideSlug;
  readonly title: string;
  /** What the page is for, under its title and in search results. */
  readonly summary: string;
  readonly introduction?: JSX.Element;
  readonly sections: readonly GuideSection[];
}

export function guideAddress(slug: GuideSlug): string {
  return slug === '' ? '/guide' : `/guide/${slug}`;
}
