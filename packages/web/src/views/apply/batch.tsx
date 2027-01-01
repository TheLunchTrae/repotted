import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { loadingTexts } from '../layout/loading-lines.js';
import { LoadingLine, Spinner } from '../layout/loading.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { ImportedNotice } from './imported-notice.js';

import type { BatchApply, BatchMemberView, BatchProgress } from '../../app/apply/batch-apply.js';
import { holdsFiller, lacksSecret } from '../../app/apply/batch-secrets.js';
import { exclusionLabel, type LinkedReviewNote, reviewSections, sectionTitles } from '../../app/apply/comparison.js';
import { foundAnything, type FoundInReview, searchAnswer, searchBatch } from '../../app/apply/review-search.js';
import { fillersInWords } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
import type { Router } from '../../app/navigation/router.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { nounsOfAssigned, partsOf } from '../../app/repositories/assigned-variables.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import { BarActions } from '../layout/action-bar.js';
import { GitHubLink } from '../layout/github-link.js';
import { useLeaveQuestion } from '../layout/leave-question.js';
import { Link } from '../layout/link.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { TextList } from '../layout/text-list.js';
import { ProfileSettings } from '../profile-editor/profile-editor.js';
import { AppliedProfiles } from './applied-profiles.js';
import { waitingForEarlier } from './apply.js';
import { BatchSecretCounts, BatchSecretFields } from './batch-secrets.js';
import { ChangeRow } from './change-row.js';
import {
  CollapseAll,
  type CollapsedSections,
  CollapsibleSection,
  useCollapsedSections,
} from './collapsible-section.js';
import { ConfirmApply, unusedValuesInWords, WhatIsWrittenToSeveral } from './confirm-apply.js';
import { ReviewNotes, SkippedDrafts, SkippedSetting } from './review-notes.js';
import { ReviewSearch, unsearchedEntries } from './review-search.js';
import { FillerForAllMissing } from './secret-field.js';
import { Count, RowsToNotice } from './section-counts.js';
import { UnchangedRow } from './unchanged-row.js';

function statusOf(member: BatchMemberView): { readonly text: string; readonly tone: string } {
  switch (member.status) {
    case 'changes':
      return { text: counted(member.changes, 'change'), tone: 'pill pill-drift' };
    case 'in-line':
      return { text: 'Already in line', tone: 'pill' };
    case 'needs-access':
      return { text: 'Needs access', tone: 'pill pill-remove' };
    case 'failed':
      return { text: "Couldn't compare", tone: 'pill pill-remove' };
    case 'left-out':
      return { text: 'Left out', tone: 'pill' };
  }
}

const allRepositories = 'All repositories';
const secretsSection = 'Secrets';

type About = NonNullable<LinkedReviewNote['about']>;

interface MemberProps {
  readonly member: BatchMemberView;
  readonly batch: BatchApply;
  readonly assignments: RepositoryProfiles;
  readonly reviewingOrApplying: boolean;
  /** Undefined for a batch with no edits to go back to. */
  readonly onEdit: ((about: About) => void) | undefined;
  readonly editDisabled: boolean;
  readonly collapsed: CollapsedSections;
  /** What a search finds in the repository; undefined without one. */
  readonly found: FoundInReview | undefined;
}

function Member({
  member,
  batch,
  assignments,
  reviewingOrApplying: working,
  onEdit,
  editDisabled,
  collapsed,
  found,
}: MemberProps): JSX.Element {
  const variables = assignments.shownVariablesOf(member.repository);
  const { nouns } = nounsOfAssigned(partsOf(member.profiles, (name) => variables.includes(name)));
  const status = statusOf(member);
  const out = member.status === 'left-out';
  const searching = found !== undefined;
  const sections = found?.sections ?? reviewSections(member.sections, member.skippedSettings);
  const shownLeftOut = found?.leftOut ?? member.leftOut;
  const unchanged = found?.sections.flatMap((section) => section.unchanged) ?? [];
  return (
    <CollapsibleSection
      name={member.repository}
      mono
      summary={
        <>
          <span class={status.tone}>{status.text}</span>{' '}
          {member.status === 'needs-access' && <Count amount={member.changes} one="change" />}
          <RowsToNotice rows={[...member.sections.flatMap((section) => section.rows), ...member.skippedSettings]} />
          <Count amount={batch.secrets.toSetIn(member.repository).length} one="secret to set" many="secrets to set" />
          <Count amount={member.warnings.length + member.skippedDrafts.length} one="note" />
          <Count amount={shownLeftOut.length} one="left out" many="left out" />
        </>
      }
      open={searching || collapsed.isOpen(member.repository)}
      disabled={searching}
      onToggle={() => {
        collapsed.toggle(member.repository);
      }}
      besideHeading={
        <div class="batch-member-actions">
          {(out || member.status === 'failed') && (
            <button
              class="button button-quiet button-small"
              type="button"
              disabled={working}
              aria-label={`Remove ${member.repository} from the batch`}
              onClick={() => {
                run(batch.remove(member.repository));
              }}
            >
              Remove from batch
            </button>
          )}
          <label class="check">
            <input
              type="checkbox"
              checked={!out}
              disabled={working}
              aria-label={`Apply to ${member.repository} in this batch`}
              onChange={(event) => {
                run(batch.leaveOutRepository(member.repository, !event.currentTarget.checked));
              }}
            />
            <span>In this batch</span>
          </label>
          <GitHubLink repository={member.repository} />
        </div>
      }
      alwaysShown={<ProblemNotice>{member.comparisonFailureMessage}</ProblemNotice>}
    >
      {member.profiles.length > 0 && (
        <p class="muted small">
          {nouns.charAt(0).toUpperCase()}
          {nouns.slice(1)}, in order: {member.profiles.join(', ')}
        </p>
      )}
      {member.authoritative.length > 0 && (
        <p class="muted small">
          Full section ownership: {member.authoritative.map((section) => sectionTitles[section]).join(', ')}.
        </p>
      )}
      {member.warnings.length > 0 && (
        <ReviewNotes class="muted small" notes={member.warnings} onEdit={onEdit} editDisabled={editDisabled} />
      )}
      <SkippedDrafts drafts={member.skippedDrafts} />
      {sections.length > 0 && (
        <ul class="rows" role="list">
          {sections.flatMap((section) =>
            section.rows.map((row) =>
              row.kind === 'skipped' ? (
                <SkippedSetting
                  key={`${section.section} skipped ${row.label} ${row.key} ${row.reason}`}
                  row={row}
                  onEdit={onEdit}
                  editDisabled={editDisabled}
                  forWhom={member.repository}
                />
              ) : (
                <ChangeRow
                  key={`${section.section} ${row.label} ${row.key}`}
                  row={row}
                  wantedIntro="; after the apply, "
                  onLeaveOut={(key) => {
                    run(batch.leaveOut(member.repository, key, true));
                  }}
                  leaveOutDisabled={working}
                  forWhom={member.repository}
                />
              ),
            ),
          )}
          {unchanged.map((row) => (
            <UnchangedRow key={`unchanged ${row.label} ${row.key}`} row={row} />
          ))}
        </ul>
      )}
      {shownLeftOut.length > 0 && (
        <p class="muted small">
          Left out here:{' '}
          {shownLeftOut.map((key) => (
            <span key={key} class="left-out-key">
              <span>{exclusionLabel(key)}</span>{' '}
              <button
                class="link link-in-text"
                type="button"
                disabled={working}
                aria-label={`Put back ${exclusionLabel(key)} for ${member.repository}`}
                onClick={() => {
                  run(batch.leaveOut(member.repository, key, false));
                }}
              >
                Put back
              </button>
            </span>
          ))}
        </p>
      )}
    </CollapsibleSection>
  );
}

function RepositoriesToChange({
  repositories,
  muted = false,
}: {
  readonly repositories: readonly string[];
  readonly muted?: boolean;
}): JSX.Element {
  return (
    <ul class={muted ? 'batch-repositories muted' : 'batch-repositories'} aria-label="Repositories to change">
      {repositories.map((repository) => (
        <li key={repository} class="mono">
          {repository}
        </li>
      ))}
    </ul>
  );
}

function progressText({ writes, finished, total, checksTheRest }: BatchProgress): string {
  const done = `${writes ? 'Writing to GitHub' : 'Checking on GitHub'}: ${finished} of ${total} done`;
  return checksTheRest ? `${done}. Checking those already in line…` : `${done}…`;
}

function whatIsReady(batch: BatchApply): string {
  const ready = batch.ready.value;
  const toSet = batch.secrets.toSet.value;
  const secrets = toSet.length;
  if (ready.length === 0) {
    const found = batch.secrets.list.value.flatMap(({ repositories }) => repositories);
    const needed = [
      ...(found.some(lacksSecret) ? ['lack a secret'] : []),
      ...(found.some(holdsFiller) ? ['hold a filler value'] : []),
    ].join(' or ');
    return [
      `No repository has changes that can be written${needed === '' ? '' : `, but some ${needed}`}.`,
      batch.canRecordWithoutChanges.value
        ? 'Mark as applied changes nothing in the repositories. It records the reviewed profiles as applied to those already in line, unless something was left out or skipped there.'
        : '',
      unusedValuesInWords(batch.secrets.unusedValues.value),
    ]
      .filter((sentence) => sentence !== '')
      .join(' ');
  }
  const repositories = counted(ready.length, 'repository', 'repositories');
  return `${
    secrets === 0
      ? `${repositories} with changes to write`
      : `${repositories} to write to, with ${counted(secrets, 'secret')} to set${fillersInWords(
          secrets,
          toSet.filter(({ secret }) => secret.getsFiller).length,
        )}`
  }. Nothing is written until you apply.`;
}

function whatIsLeft(
  { left, notCompared }: Extract<BatchApply['state']['value'], { kind: 'applied' }>,
  holdsValues: boolean,
): string {
  if (left === 0) {
    return 'Every repository is finished, and the batch has ended.';
  }
  return [
    `${counted(left, 'repository is', 'repositories are')} still in the batch.`,
    ...(notCompared.length === 0
      ? []
      : [
          `${
            notCompared.length > 3
              ? counted(notCompared.length, 'repository', 'repositories')
              : new Intl.ListFormat('en').format(notCompared)
          } couldn't be compared, so this apply set nothing there.`,
        ]),
    ...(holdsValues ? ["What you entered for secrets that aren't set is still here. Review again to use it."] : []),
  ].join(' ');
}

interface BatchProps {
  readonly batch: BatchApply;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly router: Router;
  /** How many queued applies are written before this page's. */
  readonly earlierApplies: number;
}

export function BatchPage({ batch, profiles, assignments, router, earlierApplies }: BatchProps): JSX.Element {
  const [reviewingAgain, reviewAgain] = usePendingAction();
  const [reviewing, review] = usePendingAction();
  const state = batch.state.value;
  const [confirming, setConfirming] = useState(false);
  const { secrets } = batch;
  const collapsed = useCollapsedSections(secrets.startsOpen.value ? [] : [secretsSection]);
  const [search, setSearch] = useState('');
  const showEverything = (): void => {
    collapsed.startAfresh();
    setSearch('');
  };
  // A review note's Edit goes back to the edits at what it names, as a new object each time, so the same note goes again.
  const [editing, setEditing] = useState<{ readonly about: About } | undefined>(undefined);
  const editor = batch.editor.value;
  const landOn = useMemo(
    () => (editing === undefined ? undefined : editor?.placeOf(editing.about.section, editing.about.key)),
    [editing, editor],
  );
  useLeaveQuestion(router, () => {
    const current = batch.state.peek();
    const withSecretValues = secrets.values.holdsTyped;
    if (withSecretValues && current.kind === 'applying') {
      return { kind: 'unused-secret-values' };
    }
    if (!batch.holdsOneOffEdits.peek()) {
      return withSecretValues
        ? {
            kind: 'secret-values',
            repositories: [...new Set(secrets.toSet.peek().map(({ repository }) => repository))],
          }
        : undefined;
    }
    const repositories =
      current.kind === 'editing'
        ? current.repositories
        : current.kind === 'reviewing' || current.kind === 'reviewed'
          ? current.members.map((member) => member.repository)
          : [];
    return { kind: 'one-off-edits', repositories, savable: false, withSecretValues };
  });
  const back = (
    <Link class="link back-link" router={router} to="/">
      Back to repositories
    </Link>
  );
  if (state.kind === 'idle') {
    return (
      <div class="page">
        <div class="page-body">
          <h1>Apply a profile to several repositories</h1>
          {batch.leftProblemsToQueue.value && (
            <p class="notice notice-drift" role="status">
              The batch you left has ended, and something in it wasn't written. The card in the header says what, and
              why.
            </p>
          )}
          <p>
            Select repositories on the Repositories page, then pick a profile and choose Review apply, or choose Change
            settings once.
          </p>
          <p>{back}</p>
        </div>
      </div>
    );
  }
  const ready = batch.ready.value;
  const readyRepositories = ready.map((member) => member.repository);
  const reviewingOrApplying = state.kind === 'reviewing' || state.kind === 'applying';
  const members = batch.members.value;
  const searched = members.filter((member) => member.status !== 'left-out' && member.status !== 'failed');
  const found = searchBatch(searched, search, secrets.list.value);
  const searching = found !== undefined;
  const shownMembers = members.filter((member) => {
    const foundHere = found?.byRepository.get(member.repository);
    return foundHere === undefined || foundAnything(foundHere.amounts);
  });
  const shownChanges = batch.changes.value.filter(({ key }) => !searching || found.leaveOutKeys.has(key));
  const shownLeftOut = batch.leftOut.value.filter((key) => !searching || found.leaveOutKeys.has(key));
  const shownSecrets = found?.secrets ?? secrets.list.value;
  const notSearched = members.length - searched.length;
  const collapseAll = (
    <CollapseAll
      sections={[
        ...(secrets.list.value.length > 0 ? [secretsSection] : []),
        ...(editor === undefined ? [allRepositories] : []),
        ...members.map((member) => member.repository),
      ]}
      collapsed={collapsed}
    />
  );
  const refused = state.kind === 'reviewed' ? state.refused : [];
  const leftOutReasons = state.kind === 'reviewed' ? state.leftOutReasons : [];
  const discard = (
    <button
      class="button button-quiet"
      type="button"
      disabled={reviewingOrApplying}
      onClick={() => {
        run(
          batch.close().then(() => {
            if (batch.state.value.kind === 'idle') {
              router.go('/');
            }
          }),
        );
      }}
    >
      Discard batch
    </button>
  );
  return (
    <div class="page">
      <article class="page-body" aria-labelledby="batch-title">
        <p>{back}</p>
        <div class="page-heading">
          <div>
            <h1 id="batch-title">Apply to several repositories</h1>
            <AppliedProfiles names={state.profileName === '' ? [] : [state.profileName]} />
            <p class="muted" role="status">
              {(state.kind === 'reviewing' || state.kind === 'applying') && <Spinner />}
              {state.kind === 'reviewing' && <LoadingLine {...loadingTexts.batchReview} />}
              {state.kind === 'editing'
                ? `Step 1 of 2: the settings to change on ${counted(state.repositories.length, 'repository', 'repositories')}, this once. Nothing else on them is touched.`
                : state.kind === 'reviewing'
                  ? null
                  : state.kind === 'applying'
                    ? earlierApplies > 0
                      ? waitingForEarlier(earlierApplies)
                      : progressText(state.progress)
                    : state.kind === 'failed'
                      ? "The batch couldn't be reviewed."
                      : state.kind === 'applied'
                        ? whatIsLeft(state, secrets.values.holdsTyped)
                        : whatIsReady(batch)}
            </p>
            {state.kind === 'editing' && <RepositoriesToChange repositories={state.repositories} muted />}
            {state.kind === 'applying' && (
              <progress
                class="batch-progress"
                max={state.progress.total}
                value={state.progress.finished}
                aria-label="Repositories finished"
              />
            )}
            {ready.length > 0 && <RepositoriesToChange repositories={readyRepositories} muted />}
          </div>
        </div>
        {state.kind === 'failed' && <ProblemNotice>{state.message}</ProblemNotice>}
        {state.kind === 'editing' && <ImportedNotice imported={batch.imported.value} />}
        {state.kind === 'editing' && editor !== undefined && (
          <ProfileSettings
            key={editor.file}
            name=""
            editor={editor}
            sharedDefinitions={{ profiles, router }}
            landOn={landOn}
            onLanded={() => {
              setEditing(undefined);
            }}
            saving={{
              save: () => editor.save((work) => work()),
              discardDraft: () => Promise.resolve(),
              onGitHub: false,
              saveLabel: 'Save edits',
              extraBarActions: discard,
              primaryActionInsteadOfSave: (
                <PendingButton
                  pending={reviewing}
                  class="button button-primary"
                  type="button"
                  disabled={reviewing || editor.saving.value || editor.cannotGoOnToReview.value}
                  onClick={() => {
                    run(review(() => batch.review()));
                  }}
                >
                  Review changes
                </PendingButton>
              ),
            }}
          />
        )}
        {(state.kind === 'applying' || state.kind === 'applied') && state.results.length > 0 && (
          <ul class="rows" role="list" aria-label="How each repository ended">
            {state.results.map((result) => (
              <li key={result.repository} class="compare-row">
                <strong class="mono compare-what">{result.repository}</strong>
                <span class={result.finished ? 'compare-values' : 'compare-values problem'}>{result.said}</span>
                <GitHubLink repository={result.repository} />
              </li>
            ))}
          </ul>
        )}
        {(state.kind === 'reviewed' || members.length > 0) && (
          <>
            {refused.length > 0 && (
              <div class="notice notice-drift" role="status">
                <p>
                  {editor === undefined
                    ? 'Some repositories kept the change:'
                    : "Some repositories couldn't take the edits, so they are left out:"}
                </p>
                <TextList items={refused} />
              </div>
            )}
            {leftOutReasons.length > 0 && (
              <div class="notice notice-drift" role="status">
                <p>Some repositories are left out of this batch:</p>
                <TextList items={leftOutReasons} />
              </div>
            )}
            {editor === undefined && batch.addOffer.value !== undefined && (
              <div class="assign-choice">
                <label class="check">
                  <input
                    type="checkbox"
                    checked={batch.addToRepositoryProfiles.value}
                    disabled={reviewingOrApplying}
                    onChange={(event) => {
                      batch.addToRepositoryProfiles.value = event.currentTarget.checked;
                    }}
                  />
                  <span>
                    Add <strong>{batch.addOffer.value}</strong> to each repository's profiles when it applies
                  </span>
                </label>
                <p class="muted small">
                  Deselect it for a one-time apply. The repositories keep no record of the profile. One whose apply
                  leaves some of the profile out, edits it, skips a setting GitHub refused to show, or differs from its
                  section ownership gets it as not applied yet.
                </p>
              </div>
            )}
            {searched.length === 0 ? (
              collapseAll
            ) : (
              <ReviewSearch
                search={search}
                onSearch={setSearch}
                answer={
                  found === undefined
                    ? undefined
                    : searchAnswer(
                        search,
                        found.amounts,
                        ` in ${counted(found.repositoriesWithDifferences, 'repository', 'repositories')}`,
                      )
                }
                foundAnything={found !== undefined && foundAnything(found.amounts)}
                notSearched={[
                  ...(notSearched === 0
                    ? []
                    : [
                        `${counted(notSearched, 'repository is', 'repositories are')} not searched: left out of this batch, or not compared.`,
                      ]),
                  ...(found?.holdsUnsearchedEntries === true && found.amounts.differences === 0
                    ? [unsearchedEntries]
                    : []),
                ]}
              >
                {collapseAll}
              </ReviewSearch>
            )}
            {shownSecrets.length > 0 && (
              <CollapsibleSection
                name={secretsSection}
                summary={<BatchSecretCounts secrets={secrets} />}
                open={searching || collapsed.isOpen(secretsSection)}
                disabled={searching}
                onToggle={() => {
                  collapsed.toggle(secretsSection);
                }}
                besideHeading={
                  !searching &&
                  collapsed.isOpen(secretsSection) && (
                    <FillerForAllMissing places={secrets.missingPlaces.value} values={secrets.values} />
                  )
                }
              >
                <BatchSecretFields secrets={secrets} shown={shownSecrets} />
              </CollapsibleSection>
            )}
            {editor === undefined && (!searching || shownChanges.length + shownLeftOut.length > 0) && (
              <CollapsibleSection
                name={allRepositories}
                summary={
                  <>
                    <Count amount={shownChanges.length} one="setting or entry" many="settings and entries" />
                    <Count amount={shownLeftOut.length} one="left out" many="left out" />
                  </>
                }
                open={searching || collapsed.isOpen(allRepositories)}
                disabled={searching}
                onToggle={() => {
                  collapsed.toggle(allRepositories);
                }}
              >
                <p class="muted small">
                  Each change that can be left out, and the repositories it affects. Repositories that need access wait
                  until access is granted. Leaving a change out everywhere leaves it out of every repository's apply;
                  the profile keeps it.
                </p>
                {shownChanges.length > 0 && (
                  <ul class="rows" role="list">
                    {shownChanges.map((change) => (
                      <li key={change.key} class="compare-row">
                        <strong class="compare-what">{change.label}</strong>
                        <div class="compare-values muted">
                          <ul class="batch-repositories small" aria-label={`Repositories affected by ${change.label}`}>
                            {change.repositories.map((repository) => (
                              <li key={repository}>
                                <span class="mono">{repository}</span>
                                {members.find((member) => member.repository === repository)?.status ===
                                  'needs-access' && ' (needs access)'}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <button
                          class="button button-quiet button-small"
                          type="button"
                          disabled={reviewingOrApplying}
                          aria-label={`Leave out ${change.label} everywhere`}
                          onClick={() => {
                            run(batch.everywhere(change.key, true));
                          }}
                        >
                          Leave out everywhere
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {shownLeftOut.length > 0 && (
                  <ul class="rows" role="list" aria-label="Left out">
                    {shownLeftOut.map((key) => (
                      <li key={key} class="compare-row">
                        <strong class="compare-what">{exclusionLabel(key)}</strong>
                        <span class="compare-values muted">Left out</span>
                        <button
                          class="button button-quiet button-small"
                          type="button"
                          disabled={reviewingOrApplying}
                          aria-label={`Put back ${exclusionLabel(key)} everywhere`}
                          onClick={() => {
                            run(batch.everywhere(key, false));
                          }}
                        >
                          Put back everywhere
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </CollapsibleSection>
            )}
            <div class="groups">
              {shownMembers.map((member) => (
                <Member
                  key={member.repository}
                  member={member}
                  collapsed={collapsed}
                  found={found?.byRepository.get(member.repository)}
                  batch={batch}
                  assignments={assignments}
                  reviewingOrApplying={reviewingOrApplying}
                  editDisabled={reviewingOrApplying || !batch.canEdit.value}
                  onEdit={
                    editor === undefined
                      ? undefined
                      : (about) => {
                          setEditing({ about });
                          showEverything();
                          run(batch.backToEdits());
                        }
                  }
                />
              ))}
            </div>
          </>
        )}
        {/* Before the action bar, so the bar stays the page's last child. */}
        {confirming && (
          <ConfirmApply
            heading={`Apply to ${counted(ready.length, 'repository', 'repositories')}?`}
            onApply={() => {
              run(batch.apply().then(showEverything));
            }}
            onClose={() => {
              setConfirming(false);
            }}
          >
            <WhatIsWrittenToSeveral
              hasChanges={ready.some((member) => member.changes > 0)}
              secrets={secrets.toSet.value}
              unusedValues={secrets.unusedValues.value}
            />
            {secrets.toSet.value.length > 0 && <p>Repositories it writes to:</p>}
            <RepositoriesToChange repositories={readyRepositories} />
          </ConfirmApply>
        )}
        {state.kind !== 'editing' && (
          <div class="save-bar">
            <BarActions
              mainAction={
                <PendingButton
                  pending={state.kind === 'applying'}
                  class="button button-primary"
                  type="button"
                  disabled={!(batch.canApply.value || batch.canRecordWithoutChanges.value)}
                  onClick={() => {
                    if (batch.canRecordWithoutChanges.value) {
                      run(batch.apply());
                    } else {
                      setConfirming(true);
                    }
                  }}
                >
                  {batch.canRecordWithoutChanges.value
                    ? 'Mark as applied'
                    : ready.length === 0
                      ? 'Apply'
                      : `Apply to ${counted(ready.length, 'repository', 'repositories')}`}
                </PendingButton>
              }
              otherActions={
                <>
                  {discard}
                  {editor !== undefined && (
                    <button
                      class="button"
                      type="button"
                      disabled={reviewingOrApplying || !batch.canEdit.value}
                      onClick={() => {
                        setEditing(undefined);
                        showEverything();
                        run(batch.backToEdits());
                      }}
                    >
                      Back to edits
                    </button>
                  )}
                  <PendingButton
                    pending={reviewingAgain}
                    class="button"
                    type="button"
                    disabled={reviewingOrApplying || !batch.canReviewAgain.value}
                    onClick={() => {
                      showEverything();
                      run(reviewAgain(() => batch.reviewAgain()));
                    }}
                  >
                    Review again
                  </PendingButton>
                </>
              }
            />
          </div>
        )}
      </article>
    </div>
  );
}
