import type { JSX } from 'preact';
import { loadingTexts } from '../layout/loading-lines.js';
import { Loading, LoadingLine } from '../layout/loading.js';

import type { Account, SignInCheckFailure } from '../../app/account/account.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';

function clockTime(time: Date): string {
  return time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function checkFailureMessage(failure: SignInCheckFailure): string {
  switch (failure.kind) {
    case 'sign-in-service-unreachable':
      return "Repotted's sign-in service didn't answer. Check your connection and try again.";
    case 'sign-in-service-failed':
      return `Repotted's sign-in service answered with an error (${failure.status}). Try again; if it keeps happening, the service needs a fix.`;
    case 'sign-in-service-answer-unreadable':
      return `Repotted's sign-in service sent an answer Repotted couldn't read (${failure.status}). Try again; if it keeps happening, the service needs a fix.`;
    case 'github-sign-in-renewal-unavailable':
      return `Your sign-in couldn't be renewed just now (${failure.gitHubAnswer}). Try again in a minute.`;
    case 'github-rate-limited':
      return failure.retryAt === undefined
        ? "GitHub's rate limit for your account is used up. Try again in a few minutes."
        : `GitHub's rate limit for your account is used up until ${clockTime(failure.retryAt)}. Try again then.`;
    case 'github-unavailable':
      return `GitHub is having trouble right now (it answered ${failure.status}). Try again in a few minutes.`;
    case 'github-unreachable':
      return "Repotted can't reach GitHub. Check your connection, and that nothing in this browser blocks api.github.com.";
    case 'github-account-answer-unreadable':
      return "GitHub's answer about your account couldn't be read. Try again.";
    case 'unexpected':
      return `Checking your sign-in failed: ${failure.detail}`;
  }
}

export function SignIn({ account }: { readonly account: Account }): JSX.Element {
  const state = account.state.value;
  return (
    <main class="sign-in">
      <div class="sign-in-card">
        <p class="wordmark">Repotted</p>
        <h1>GitHub repository configuration management</h1>
        <p class="muted">
          Create reusable GitHub repository setups, including settings, rulesets, Actions policies, environments,
          variables, and labels. Apply them to all of your repositories, and update them all at once when a setup
          changes.
        </p>
        {state.status === 'checking' && (
          <Loading>
            <LoadingLine {...loadingTexts.signIn} />
          </Loading>
        )}
        {state.status === 'check-failed' && (
          <>
            <ProblemNotice>{checkFailureMessage(state.failure)}</ProblemNotice>
            <button
              class="button"
              type="button"
              onClick={() => {
                run(account.checkAgain());
              }}
            >
              Try again
            </button>
          </>
        )}
        {state.status === 'signed-out' && (
          <>
            {state.message !== undefined && (
              <p class="notice" role="status">
                {state.message}
              </p>
            )}
            <div class="sign-in-choices">
              <a class="button button-primary" href="/api/auth/sign-in">
                Sign in with GitHub
              </a>
              <a class="button button-quiet" href="https://docs.repotted.dev">
                Read the docs
              </a>
            </div>
            <p class="muted small">
              Repotted signs in with its GitHub App and can reach only the repositories you install the App on.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
