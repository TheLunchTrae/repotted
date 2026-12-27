import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { LeaveQuestion, Router } from '../../app/navigation/router.js';

/** While the page is drawn, leaving it asks `ask`'s question first, whenever it has one. */
export function useLeaveQuestion(router: Router, ask: () => LeaveQuestion | undefined): void {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => router.holdWhileLeaving(() => latest.current()), [router]);
}

function repositoriesNamed(repositories: readonly string[]): JSX.Element {
  const [first] = repositories;
  return repositories.length === 0 ? (
    <>these repositories</>
  ) : repositories.length === 1 && first !== undefined ? (
    <span class="mono">{first}</span>
  ) : (
    <>{repositories.length} repositories</>
  );
}

function Wording({ question }: { readonly question: LeaveQuestion }): JSX.Element {
  switch (question.kind) {
    case 'one-off-edits':
      return (
        <>
          <h2 id="leave-question-heading">Discard your one-off edits?</h2>
          <p>
            Your one-off edits to {repositoriesNamed(question.repositories)} aren't saved to a profile. Leaving this
            page discards them with the apply.
            {question.withSecretValues === true &&
              ' It also discards the secret values you entered, which Repotted never keeps.'}
          </p>
        </>
      );
    case 'secret-values':
      return (
        <>
          <h2 id="leave-question-heading">Discard the secret values you entered?</h2>
          <p>
            What you entered for {repositoriesNamed(question.repositories)} isn't set on GitHub yet. Repotted never
            keeps values, so leaving this page discards them.
          </p>
        </>
      );
    case 'unused-secret-values':
      return (
        <>
          <h2 id="leave-question-heading">Discard the secret values this apply doesn't use?</h2>
          <p>
            The apply goes on if you leave, with the values it does use. Repotted never keeps values, so leaving this
            page discards the rest.
          </p>
        </>
      );
    case 'new-profile':
      return (
        <>
          <h2 id="leave-question-heading">Discard this new profile?</h2>
          <p>
            {question.name === '' ? 'The new profile' : <strong>{question.name}</strong>} isn't created yet. Leaving
            discards what you entered.
          </p>
        </>
      );
    case 'import':
      return (
        <>
          <h2 id="leave-question-heading">Discard this import?</h2>
          <p>
            {question.name === '' ? 'The import' : <strong>{question.name}</strong>} isn't added yet. Leaving discards
            it and any changes you made to it.
          </p>
        </>
      );
  }
}

/** Asks about work that leaving the page shown would lose, while the router holds a leave for an answer. */
export function LeaveQuestionDialog({ router }: { readonly router: Router }): JSX.Element | null {
  const leaving = router.leaving.value;
  const dialog = useRef<HTMLDialogElement>(null);
  // Each question opens the dialog afresh: a back pressed just after Stay asks again before the closed one is drawn away.
  useEffect(() => {
    if (leaving !== undefined && dialog.current?.open === false) {
      dialog.current.showModal();
    }
  }, [leaving]);
  if (leaving === undefined) {
    return null;
  }
  return (
    <dialog
      class="dialog"
      ref={dialog}
      aria-labelledby="leave-question-heading"
      // Answered here, not on close: the close event comes a task later, after a back pressed just after Stay
      // may have asked again, and would put that question away unanswered.
      onCancel={() => {
        router.stay();
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'leave') {
            router.leave();
          } else {
            router.stay();
          }
        }}
      >
        <Wording question={leaving.question} />
        {leaving.question.kind === 'one-off-edits' && leaving.question.savable && (
          <p class="muted small">
            Choose <strong>Save edits to profile</strong> first to keep them.
          </p>
        )}
        <div class="form-actions">
          <button class="button" type="submit" value="leave">
            Leave
          </button>
          {/* The dialog opens with the keyboard on Stay, so Enter never discards work by itself. */}
          <button class="button button-primary" type="submit" value="stay" autofocus>
            Stay
          </button>
        </div>
      </form>
    </dialog>
  );
}
