import type { JSX, RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

import type { ApplyQueue, QueuedApply } from '../../app/apply/apply-queue.js';
import { fillersInWords } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
import { repositoryAddress } from '../../app/navigation/addressed-repository.js';
import type { Router } from '../../app/navigation/router.js';
import type { SharedPreferences } from '../../app/preferences/shared-preferences.js';
import { definitionTypes } from '../../app/profiles/definition-types.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { Link } from '../layout/link.js';
import { Spinner } from '../layout/loading.js';
import { usePhone } from '../layout/phone.js';
import { run } from '../layout/run.js';
import { useDismissibleMenu } from '../layout/shell.js';
import { BackgroundWorkStatus } from '../profiles/background-work-status.js';
import { SavesStatus } from '../profiles/saves-status.js';
import { ListSavesStatus } from '../repositories/list-saves-status.js';

/** What the row's apply writes, or what is written of it already. */
function amountsInWords({
  changes,
  changesWritten,
  secretsToSet,
  fillersToSet,
  secretsSet,
  fillersSet,
}: QueuedApply): string {
  if (changesWritten) {
    return [
      ...(changes > 0 ? [`${counted(changes, 'change')} written`] : []),
      ...(secretsSet > 0 ? [`${counted(secretsSet, 'secret')} set${fillersInWords(secretsSet, fillersSet)}`] : []),
    ].join(', ');
  }
  return changes + secretsToSet === 0
    ? 'Nothing to write'
    : [
        ...(changes > 0 ? [counted(changes, 'change')] : []),
        ...(secretsToSet > 0
          ? [`${counted(secretsToSet, 'secret')}${fillersInWords(secretsToSet, fillersToSet)}`]
          : []),
      ].join(' and ');
}

const waitingStatus: Readonly<Record<'waiting' | 'writing' | 'held', string>> = {
  waiting: 'Waiting',
  writing: 'Writing',
  held: 'Waiting for you to continue',
};

function QueuedRow({
  apply,
  queue,
  router,
  onAct,
  onEnterValues,
}: {
  readonly apply: QueuedApply;
  readonly queue: ApplyQueue;
  readonly router: Router;
  readonly onEnterValues: (repository: string) => void;
  /** Before a button that goes away with what it does. */
  readonly onAct: () => void;
}): JSX.Element {
  return (
    <li class="queue-row">
      <strong class="mono">{apply.repository}</strong>
      <span class="muted small">
        {[apply.profileName, amountsInWords(apply)].filter((text) => text !== '').join(': ')}
      </span>
      {apply.status !== 'waiting' && apply.status !== 'writing' && apply.status !== 'held' ? (
        <span class="problem small">{apply.message}</span>
      ) : (
        <span class="muted small">
          {apply.status !== 'writing'
            ? waitingStatus[apply.status]
            : apply.changesWritten
              ? 'Setting secrets'
              : apply.changes + apply.secretsToSet === 0
                ? 'Checking'
                : waitingStatus.writing}
        </span>
      )}
      {apply.message !== undefined && (
        <span class="queue-row-actions">
          {apply.status === 'failed' && (
            <button
              class="button button-small"
              type="button"
              aria-label={`Try again: ${apply.repository}`}
              onClick={() => {
                onAct();
                run(queue.tryAgain(apply.id));
              }}
            >
              Try again
            </button>
          )}
          {apply.status === 'values-gone' ? (
            <button
              class="button button-small"
              type="button"
              aria-label={`${apply.secretsNotSet === 1 ? 'Enter value' : 'Enter values'}: ${apply.repository}`}
              onClick={() => {
                onAct();
                onEnterValues(apply.repository);
              }}
            >
              {apply.secretsNotSet === 1 ? 'Enter value' : 'Enter values'}
            </button>
          ) : (
            <Link class="button button-quiet button-small" router={router} to={repositoryAddress(apply.repository)}>
              Open repository
            </Link>
          )}
          <button
            class="button button-quiet button-small"
            type="button"
            aria-label={`Dismiss: ${apply.repository}`}
            onClick={() => {
              onAct();
              run(queue.dismiss(apply.id));
            }}
          >
            Dismiss
          </button>
        </span>
      )}
    </li>
  );
}

/** The card goes when its work ends, which would take the keyboard's place on the page with it. */
function FocusKeptWhenCardGoes({ card }: { readonly card: RefObject<HTMLDetailsElement | null> }): null {
  useLayoutEffect(() => {
    // The ref is empty by the time the card goes.
    const element = card.current;
    return () => {
      if (element?.contains(document.activeElement) === true) {
        document.querySelector<HTMLElement>('.account-menu > summary')?.focus();
      }
    };
  }, [card]);
  return null;
}

interface QueueStatusProps {
  readonly queue: ApplyQueue;
  readonly profiles: Profiles;
  readonly preferences: SharedPreferences;
  readonly router: Router;
  /** The page that waits for its apply says how far the queue is itself. */
  readonly hidesApplies: boolean;
  /** Whether this browser still has the profiles after a reload. */
  readonly keepsFiles: boolean;
  /** For secrets whose values went with an earlier visit: opens a review of the repository, which asks for them. */
  readonly onEnterValues: (repository: string) => void;
}

/**
 * The header's card for the work that goes on behind the page: how far the
 * applies that are queued are, the button that continues a queue too old to
 * carry on by itself, the changes to profiles and the repository list on their way to GitHub, and
 * what didn't finish of any of them.
 */
export function QueueStatus({
  queue,
  profiles,
  preferences,
  router,
  hidesApplies,
  keepsFiles,
  onEnterValues,
}: QueueStatusProps): JSX.Element | null {
  const menu = useDismissibleMenu();
  // A small phone's bar has room for a word or two beside the wordmark and the account.
  const narrow = usePhone('(max-width: 480px)');
  const applies = hidesApplies ? [] : queue.applies.value;
  const progress = hidesApplies ? undefined : queue.progress.value;
  const held = hidesApplies ? undefined : queue.held.value;
  const saves = profiles.savesToGitHub.value;
  const { list: moves, underWay: movesUnderWay } = profiles.backgroundChanges;
  const listSaves = preferences.savesToGitHub.value;
  const savingList = preferences.savingToGitHub.value;
  const saving = profiles.savingToGitHub.value || savingList || movesUnderWay.value.length > 0;
  const beingSaved =
    (profiles.savingToGitHub.value ? (saves?.changes.length ?? 0) : 0) +
    (savingList ? (listSaves?.changes.length ?? 0) : 0) +
    movesUnderWay.value.length;
  const unfinishedApplies = applies.filter((apply) => apply.message !== undefined && !apply.changesWritten).length;
  const secretsNotSet = applies.reduce((sum, apply) => sum + apply.secretsNotSet, 0);
  const unsavedChanges =
    moves.value.length -
    movesUnderWay.value.length +
    (savingList ? 0 : (listSaves?.changes.length ?? 0)) +
    (saves === undefined ? 0 : saves.conflicts.length + (saves.problem === undefined ? 0 : saves.changes.length));
  const { list: captures, underWay: capturesUnderWay } = profiles.captures;
  const capturing = capturesUnderWay.value.length > 0;
  const working = progress !== undefined || (held === undefined && (saving || capturing));
  const unfinishedCaptures = captures.value.length - capturesUnderWay.value.length;
  const problems = unfinishedApplies + secretsNotSet + unsavedChanges + unfinishedCaptures;
  const [problemNoun, problemNounPlural, problemOutcome] =
    problems === unfinishedApplies
      ? (['apply', 'applies', 'not finished'] as const)
      : problems === unsavedChanges
        ? (['change', 'changes', 'not saved'] as const)
        : problems === unfinishedCaptures
          ? (['capture', 'captures', 'not finished'] as const)
          : problems === secretsNotSet
            ? (['secret', 'secrets', 'not finished'] as const)
            : (['item', 'items', 'not finished'] as const);
  const heldAmount =
    held === undefined
      ? ''
      : held.changes > 0
        ? counted(held.changes, 'change')
        : counted(held.repositories, 'repository', 'repositories');
  // Each part with whether a small phone hides it, where it is still read aloud.
  const summary: readonly (readonly [text: string, hiddenWhenNarrow: boolean])[] =
    progress !== undefined
      ? [
          ['Applying ', true],
          [`${Math.min(progress.finished + 1, progress.total)} of ${progress.total}`, false],
        ]
      : held !== undefined
        ? narrow
          ? // Not the word on the panel's button, since this one only opens the panel.
            [
              [heldAmount.split(' ')[0] ?? '', false],
              [` ${heldAmount.split(' ')[1] ?? ''}`, true],
              [' waiting', false],
            ]
          : [[`Continue with ${heldAmount}`, false]]
        : saving
          ? [
              ['Saving', false],
              [` ${counted(beingSaved, 'change')}`, true],
            ]
          : capturing
            ? [
                // The narrowest header has no room for the longer word.
                [narrow ? 'Reading' : 'Capturing', false],
                [` ${counted(capturesUnderWay.value.length, 'repository', 'repositories')}`, true],
              ]
            : problems > 0
              ? [
                  [String(problems), false],
                  [` ${problems === 1 ? problemNoun : problemNounPlural}`, true],
                  [` ${problemOutcome}`, false],
                ]
              : // Queued a moment ago, before its turn comes.
                [['Starting', false]];
  // Said once for each turn the queue takes, not for each repository it finishes.
  const problemAnnouncement =
    problems > 0 ? `${counted(problems, problemNoun, problemNounPlural)} ${problemOutcome}.` : '';
  const workAnnouncement =
    progress !== undefined
      ? 'Applying changes to GitHub.'
      : held !== undefined
        ? `${heldAmount} queued earlier. Nothing is written until you continue.`
        : saving
          ? 'Saving to GitHub.'
          : capturing
            ? 'Capturing from GitHub.'
            : '';
  const announcement = [workAnnouncement, problemAnnouncement].filter((part) => part !== '').join(' ');
  // A button that goes away with what it does would take the keyboard's place with it, so the card's own button takes it first.
  const closePanel = (): void => {
    if (menu.current !== null) {
      menu.current.open = false;
      menu.current.querySelector('summary')?.focus();
    }
  };
  return (
    <>
      <p class="visually-hidden" role="status">
        {announcement}
      </p>
      {(applies.length > 0 ||
        saves !== undefined ||
        listSaves !== undefined ||
        moves.value.length > 0 ||
        captures.value.length > 0) && (
        <details class="menu queue-menu" ref={menu}>
          <FocusKeptWhenCardGoes card={menu} />
          <summary
            class={`button button-small${
              progress !== undefined
                ? ''
                : held !== undefined
                  ? ' button-primary'
                  : problems > 0 && !working
                    ? ' queue-summary-problem'
                    : ''
            }`}
          >
            {working && <Spinner />}
            <span class="queue-summary-text">
              {summary.map(([text, hiddenWhenNarrow]) => (
                <span key={text} class={narrow && hiddenWhenNarrow ? 'visually-hidden' : undefined}>
                  {text}
                </span>
              ))}
            </span>
            {problems > 0 && (working || held !== undefined) && (
              <span class="queue-problem-mark">
                <span class="visually-hidden">
                  , {counted(problems, problemNoun, problemNounPlural)} {problemOutcome}
                </span>
              </span>
            )}
          </summary>
          <div
            class="menu-panel menu-panel-end queue-panel"
            onClick={(event) => {
              if (event.target instanceof HTMLAnchorElement && menu.current !== null) {
                menu.current.open = false;
              }
            }}
          >
            {applies.length > 0 && (
              <section aria-label="Applies to GitHub">
                <p class="menu-heading">
                  <strong>Applies to GitHub</strong>
                  {progress !== undefined && (
                    <span class="muted">
                      {progress.current === undefined ? (
                        'Starting'
                      ) : (
                        <>
                          {progress.current.changes + progress.current.secretsToSet > 0 ? 'Writing to' : 'Checking'}{' '}
                          <span class="mono">{progress.current.repository}</span>
                        </>
                      )}
                      .{' '}
                      {queue.holdsSecretValues.value
                        ? "You can keep working in this tab. Repotted doesn't keep the values of secrets, so closing it loses those still to set."
                        : 'You can keep working, and a reload carries on from here.'}
                    </span>
                  )}
                </p>
                {progress !== undefined && progress.total > 1 && (
                  <progress
                    class="queue-progress"
                    max={progress.total}
                    value={progress.finished}
                    aria-label="Repositories applied"
                  />
                )}
                {held !== undefined && (
                  <div class="queue-held">
                    <p class="small">
                      Queued {new Date(held.since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })},{' '}
                      {held.signInLost
                        ? 'and stopped when GitHub no longer accepted your sign-in.'
                        : 'and not finished within an hour.'}{' '}
                      Nothing is written until you continue. Each repository is checked first, and gets only the changes
                      you reviewed.
                    </p>
                    <p class="queue-row-actions">
                      <button
                        class="button button-primary button-small"
                        type="button"
                        onClick={() => {
                          closePanel();
                          run(queue.continueHeld());
                        }}
                      >
                        Continue
                      </button>
                      <button
                        class="button button-quiet button-small"
                        type="button"
                        onClick={() => {
                          closePanel();
                          run(queue.discardHeld());
                        }}
                      >
                        Discard
                      </button>
                    </p>
                  </div>
                )}
                <ul class="queue-list">
                  {applies.map((apply) => (
                    <QueuedRow
                      key={apply.id}
                      apply={apply}
                      queue={queue}
                      router={router}
                      onAct={closePanel}
                      onEnterValues={onEnterValues}
                    />
                  ))}
                </ul>
              </section>
            )}
            {captures.value.length > 0 && (
              <BackgroundWorkStatus
                title="Captures"
                work={profiles.captures}
                nameOf={({ repository, profile }) => `${repository} as ${profile.name.trim()}`}
                doing="Reading from GitHub"
                canStop={({ isMade }) => !isMade}
                onChange={(capture) => {
                  const library = definitionTypes.find((item) => item.kind === capture.profile.definitionKind);
                  router.go(library === undefined ? '/profiles/new' : `${library.path}?new`, {
                    onLeave: () => {
                      profiles.changeCapture(capture);
                    },
                  });
                }}
                onAct={closePanel}
              >
                You can keep working in this tab. Closing it stops them.
              </BackgroundWorkStatus>
            )}
            {moves.value.length > 0 && (
              <BackgroundWorkStatus
                title="Moves and deletes"
                work={profiles.backgroundChanges}
                nameOf={({ name }) => name}
                doing="Writing"
                canStop={() => false}
                onAct={closePanel}
              >
                You can keep working in this tab. Closing it stops those that are still waiting.
              </BackgroundWorkStatus>
            )}
            {saves !== undefined && (
              <SavesStatus
                saves={saves}
                profiles={profiles}
                router={router}
                keepsFiles={keepsFiles}
                onAct={closePanel}
              />
            )}
            {listSaves !== undefined && (
              <ListSavesStatus saves={listSaves} preferences={preferences} onAct={closePanel} />
            )}
          </div>
        </details>
      )}
    </>
  );
}
