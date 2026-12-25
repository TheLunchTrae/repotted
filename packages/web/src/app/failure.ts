import { isSignedOut } from './account/account.js';

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why a request to GitHub failed. A sign-in GitHub refuses goes to the sign-in page, as anywhere. */
export function failureMessage(error: unknown, onSignedOut: () => void): string {
  if (isSignedOut(error)) {
    onSignedOut();
  }
  return messageOf(error);
}

export function succeeds(work: Promise<unknown>): Promise<boolean> {
  return work.then(
    () => true,
    () => false,
  );
}
