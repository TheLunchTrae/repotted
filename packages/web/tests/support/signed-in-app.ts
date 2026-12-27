import { signal } from '@preact/signals';
import type { GitHub, GitHubError } from '@repotted/core';
import { h } from 'preact';
import { expect, vi } from 'vitest';

import { Account } from '../../src/app/account/account.js';
import { Session } from '../../src/app/account/session.js';
import type { Keeping } from '../../src/app/storage/kept-files.js';
import { browserFolders } from '../../src/engine/local-folders.js';
import { App } from '../../src/views/app.js';
import { draw, pageDrawn } from './drawn-page.js';
import { browser } from './fake-browser.js';
import { memory } from './preferences.js';

/** The whole app, signed in, with what each repository uses. `hold` keeps GitHub from answering until the sign-in is lost. */
export async function signedInApp(github: GitHub, repositoryProfiles: Readonly<Record<string, unknown>>) {
  let isHeld = (_request: string): boolean => false;
  const reached = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const answering: GitHub = {
    request: async (method, path, body) => {
      if (isHeld(`${method} ${path}`)) {
        reached.resolve(undefined);
        await answer.promise;
      }
      return github.request(method, path, body);
    },
  };
  const account = new Account(new Session(), answering);
  await account.load();
  const page = draw(
    h(App, {
      account,
      github: answering,
      preferences: memory({ 'repository-profiles': repositoryProfiles }),
      router: browser('/').router,
      keeping: signal<Keeping>('keeping'),
      filesKept: () => Promise.resolve(),
      folders: browserFolders(
        () => indexedDB,
        () => undefined,
        {},
      ),
    }),
  );
  const shows = (text: string): Promise<void> =>
    vi.waitFor(() => {
      expect(page.body.text).toContain(text);
    });
  return {
    ...page,
    shows,
    confirmApply: async (): Promise<void> => {
      page.body.all((node) => node.localName === 'form' && node.text.includes('Apply now'))[0]?.fire('submit');
      await pageDrawn();
    },
    hold: (requests: (request: string) => boolean): void => {
      isHeld = requests;
    },
    /** Once a request is held: GitHub refuses that one with `refusal`, or another finds the sign-in gone first. */
    loseSignInAndSignInAgain: async (refusal: GitHubError | undefined): Promise<void> => {
      const signedOut = 'GitHub no longer accepts this sign-in.';
      await reached.promise;
      if (refusal === undefined) {
        account.gitHubRefusedSignIn();
        await shows(signedOut);
        answer.resolve(undefined);
      } else {
        answer.reject(refusal);
      }
      await shows(signedOut);
      isHeld = () => false;
      await account.load();
    },
  };
}
