import { visibleText } from '@repotted/core';
import type { JSX } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { loadingTexts } from '../layout/loading-lines.js';
import { LoadingLine, Spinner } from '../layout/loading.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { ImportedNotice } from './imported-notice.js';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Apply } from '../../app/apply/apply.js';
import { type CompareRow, type ReviewSection, reviewSections, sectionTitles } from '../../app/apply/comparison.js';
import { deletionsOf } from '../../app/apply/deletions.js';
import { foundAnything, type FoundSection, searchAnswer, searchReview } from '../../app/apply/review-search.js';
import { neededInWords, type SecretGroup, type SecretToWrite } from '../../app/apply/secret-groups.js';
import { fillersInWords } from '../../app/apply/secret-values.js';
import { counted } from '../../app/counted.js';
import { repositoryAddress } from '../../app/navigation/addressed-repository.js';
import type { Router } from '../../app/navigation/router.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import type { RepositoryProfiles } from '../../app/repositories/repository-profiles.js';
import { BarActions } from '../layout/action-bar.js';
import { useLeaveQuestion } from '../layout/leave-question.js';
import { Link } from '../layout/link.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { BarActionHelp } from '../layout/tooltip.js';
import { ProfileSettings } from '../profile-editor/profile-editor.js';
import { AppliedProfiles } from './applied-profiles.js';
import { ChangeRow } from './change-row.js';
import { CollapseAll, CollapsibleSection, useCollapsedSections } from './collapsible-section.js';
import { ConfirmApply, unusedValuesInWords, WhatIsWritten } from './confirm-apply.js';
import { OwnershipChoices } from './ownership.js';
import { ReviewNotes, SkippedDrafts, SkippedSetting } from './review-notes.js';
import { ReviewSearch, unsearchedEntries } from './review-search.js';
import { FillerForAllMissing } from './secret-field.js';
import { canGetFiller, SecretFields, SecretGroupCounts } from './secret-fields.js';
import { SectionCounts, UnchangedCounts } from './section-counts.js';
import { UnchangedRow } from './unchanged-row.js';

interface ApplyProps {
  readonly apply: Apply;
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly router: Router;
  /** How many queued applies are written before this page's. */
  readonly earlierApplies: number;
}

const leftOutSection = 'left out';

export function waitingForEarlier(earlier: number): string {
  return `Waiting for ${earlier === 1 ? '1 earlier apply' : `${earlier} earlier applies`} to finish. Then this one is written.`;
}

function nothingToApply(secretGroups: readonly SecretGroup[]): string {
  const secrets = secretGroups.flatMap((group) => group.secrets);
  const needed = neededInWords({
    missing: secrets.filter(({ state }) => state === 'missing').length,
    fillers: secrets.filter(({ holdsFiller }) => holdsFiller).length,
  });
  return `Step 2 of 2: nothing to apply. The repository already has what this apply sets${
    needed === undefined ? '' : `, but ${needed}`
  }.`;
}

function amountsToApply(
  counts: { readonly changes: number; readonly locked: number },
  secrets: readonly SecretToWrite[],
): string {
  const fillers = secrets.filter(({ getsFiller }) => getsFiller).length;
  const secretsToSet = `${counted(secrets.length, 'secret')} to set${fillersInWords(secrets.length, fillers)}`;
  if (counts.changes === 0) {
    return secretsToSet;
  }
  const changes = counted(counts.changes, 'change');
  const locked = counts.locked === 0 ? '' : `, ${counts.locked} that GitHub would refuse`;
  return `${changes}${locked}${secrets.length === 0 ? '' : `${locked === '' ? '' : ','} and ${secretsToSet}`}`;
}

export function ApplyPage({
  apply,
  repositories,
  profiles,
  assignments,
  router,
  earlierApplies,
}: ApplyProps): JSX.Element {
  const [reviewingAgain, reviewAgain] = usePendingAction();
  const [savingProfile, saveProfile] = usePendingAction();
  const [reviewing, review] = usePendingAction();
  const state = apply.state.value;
  const backToEdits = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const collapsed = useCollapsedSections(
    state.kind === 'reviewed'
      ? state.secretGroups.filter((group) => !group.startsOpen).map((group) => group.section)
      : [],
  );
  const [search, setSearch] = useState('');
  const showEverything = (): void => {
    collapsed.startAfresh();
    setSearch('');
  };
  useLeaveQuestion(router, () => {
    const current = apply.state.peek();
    if (current.kind === 'idle') {
      return undefined;
    }
    const withSecretValues = apply.secretValues.holdsTyped;
    if (withSecretValues && current.kind === 'applying') {
      return { kind: 'unused-secret-values' };
    }
    return apply.holdsOneOffEdits.peek()
      ? {
          kind: 'one-off-edits',
          repositories: [current.repository],
          savable: current.kind === 'editing' && current.hasProfileToSaveTo && !current.builtIn,
          withSecretValues,
        }
      : withSecretValues
        ? { kind: 'secret-values', repositories: [current.repository] }
        : undefined;
  });
  const editor = apply.editor.value;
  // A review note's Edit goes back to the edits at what it names, as a new object each time, so the same note goes again.
  const [editing, setEditing] = useState<{ readonly about: CompareRow['about'] } | undefined>(undefined);
  const landOn = useMemo(
    () => (editing === undefined ? undefined : editor?.placeOf(editing.about.section, editing.about.key)),
    [editing, editor],
  );
  const back = (
    <Link class="link back-link" router={router} to={state.kind === 'idle' ? '/' : repositoryAddress(state.repository)}>
      Back to repositories
    </Link>
  );
  if (state.kind === 'idle') {
    return (
      <div class="page">
        <div class="page-body">
          <h1>Apply a profile to a repository</h1>
          <p>Open a repository on the Repositories page, pick a profile, and choose Apply.</p>
          <p>{back}</p>
        </div>
      </div>
    );
  }
  const counts = apply.counts.value;
  const { nouns: assignedNouns } = assignments.nounsOf(assignments.profilesOf(state.repository));
  const found = state.kind === 'reviewed' ? searchReview(state, search) : undefined;
  const searching = found !== undefined;
  const sections: readonly (ReviewSection & Partial<FoundSection>)[] =
    state.kind === 'reviewed' ? (found?.sections ?? reviewSections(state.sections, state.skippedSettings)) : [];
  const leftOut = state.kind === 'reviewed' ? (found?.leftOut ?? state.leftOut) : [];
  const secretGroups = state.kind === 'reviewed' ? (found?.secretGroups ?? state.secretGroups) : [];
  const missingSecrets = secretGroups.flatMap(({ secrets }) => secrets.filter(canGetFiller));
  const firstWithMissing = secretGroups.find(({ secrets }) => secrets.some(canGetFiller));
  const secretsToSet = apply.secretsToSet.value;
  const changesExistingSettings = editor?.startsFromGitHub === true;
  const secretsWithoutValue = apply.secretsWithoutValue.value;
  const reviewedChanges =
    counts.changes + (changesExistingSettings ? secretsToSet.length + secretsWithoutValue.length : 0);
  const editAt = (about: CompareRow['about']): void => {
    setEditing({ about });
    showEverything();
    run(apply.backToEdits());
  };
  const working = state.kind === 'reading' || state.kind === 'reviewing' || state.kind === 'applying';
  const discard = (
    <button
      class="button button-quiet"
      type="button"
      disabled={working}
      onClick={() => {
        run(
          apply.close().then(() => {
            router.go('/');
          }),
        );
      }}
    >
      Discard apply
    </button>
  );
  return (
    <div class="page">
      <article class="page-body" aria-labelledby="apply-title">
        <p>{back}</p>
        <div class="page-heading">
          <div>
            <h1 id="apply-title" aria-label={`Apply to ${state.repository}`}>
              Apply to <span class="mono">{repositories.shortNameOf(state.repository)}</span>
            </h1>
            <AppliedProfiles names={state.profileNames} variables={assignments.shownVariablesOf(state.repository)} />
            <p class="muted" role="status">
              {working && <Spinner />}
              {state.kind === 'reading' && <LoadingLine {...loadingTexts.existingSettings} />}
              {state.kind === 'reviewing' && <LoadingLine {...loadingTexts.applyReview} />}
              {state.kind === 'editing'
                ? state.fromProfile
                  ? 'Step 1 of 2: one-off edits. They apply on top of the profile for this apply only.'
                  : state.startsFromGitHub
                    ? 'Step 1 of 2: change or delete anything the repository has now. Only your changes are written.'
                    : 'Step 1 of 2: the settings to change, this once. Nothing else on the repository is touched.'
                : state.kind === 'reading' || state.kind === 'reviewing'
                  ? null
                  : state.kind === 'applying'
                    ? earlierApplies > 0
                      ? waitingForEarlier(earlierApplies)
                      : 'Writing to GitHub…'
                    : state.kind === 'failed'
                      ? apply.editor.value === undefined && !state.hasEditsToGoBackTo
                        ? "The apply couldn't start. Try again once that is put right, or discard the apply."
                        : "The apply couldn't be reviewed. Review again once that is put right, or discard the apply."
                      : changesExistingSettings && reviewedChanges > 0
                        ? `Step 2 of 2: ${amountsToApply({ ...counts, changes: reviewedChanges }, [])}.${
                            secretsWithoutValue.length === 0
                              ? ''
                              : ` ${counted(secretsWithoutValue.length, 'secret still needs', 'secrets still need')} a value.`
                          } Nothing is written until you apply.`
                        : counts.changes + secretsToSet.length === 0
                          ? [
                              nothingToApply(state.kind === 'reviewed' ? state.secretGroups : []),
                              unusedValuesInWords(apply.unusedSecretValues.value),
                            ]
                              .join(' ')
                              .trim()
                          : `Step 2 of 2: ${amountsToApply(counts, secretsToSet)}. Nothing is written until you apply.`}
            </p>
          </div>
        </div>
        {state.kind === 'failed' && <ProblemNotice>{state.message}</ProblemNotice>}
        {state.kind === 'editing' && editor !== undefined && (
          <>
            <ImportedNotice imported={apply.imported.value} />
            <ProblemNotice>{apply.editError.value}</ProblemNotice>
            {state.leftOut.length > 0 && (
              <div class="notice">
                <p>This apply leaves these out, so they can't be edited here until they are put back:</p>
                <ul class="left-out">
                  {state.leftOut.map((key) => (
                    <li key={key}>
                      <span class="mono small">{visibleText(key)}</span>{' '}
                      <button
                        class="link link-in-text"
                        type="button"
                        aria-label={`Put back ${visibleText(key)}`}
                        disabled={apply.holdsInvalidEdits.value}
                        onClick={() => {
                          run(apply.leaveOut(key, false));
                        }}
                      >
                        Put back
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {state.offersOwnership && (
              <OwnershipChoices
                value={state.authoritative}
                ownedByPersonalAccount={repositories.ownerTypeOf(state.repository) === 'user'}
                disabled={apply.holdsInvalidEdits.value}
                onChange={(sections) => {
                  run(apply.setAuthoritative(sections));
                }}
              />
            )}
            <ProfileSettings
              key={editor.file}
              name={state.profileNames.join(', ')}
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
                extraBarActions: (
                  <>
                    {discard}
                    {state.hasProfileToSaveTo && !state.builtIn && (
                      <span class="bar-action">
                        <PendingButton
                          pending={savingProfile}
                          class="button"
                          type="button"
                          disabled={savingProfile || reviewing || editor.saving.value || apply.holdsInvalidEdits.value}
                          onClick={() => {
                            run(saveProfile(() => apply.saveToProfile()));
                          }}
                        >
                          Save edits to profile
                        </PendingButton>
                        <BarActionHelp
                          about="Save edits to profile"
                          text="Writes these edits into the profile itself, so they reach every repository that uses it at its next apply. To change only this repository, click Review changes."
                        />
                      </span>
                    )}
                  </>
                ),
                primaryActionInsteadOfSave: (
                  <PendingButton
                    pending={reviewing}
                    class="button button-primary"
                    type="button"
                    disabled={
                      savingProfile ||
                      reviewing ||
                      editor.saving.value ||
                      apply.holdsInvalidEdits.value ||
                      (state.startsFromGitHub && editor.changeCount.value === 0)
                    }
                    onClick={() => {
                      run(review(() => apply.review()));
                    }}
                  >
                    Review changes
                  </PendingButton>
                ),
              }}
            />
          </>
        )}
        {state.kind === 'reviewed' && (
          <>
            {(state.plan.authoritative?.length ?? 0) > 0 && (
              <p class="notice notice-drift">
                Full ownership: {state.plan.authoritative?.map((section) => sectionTitles[section]).join(', ')}. Every
                removal is included below.
              </p>
            )}
            <ProblemNotice>{state.notice}</ProblemNotice>
            {state.assignment.kind === 'add' && (
              <div class="assign-choice">
                <label class="check">
                  <input
                    type="checkbox"
                    checked={apply.addToRepositoryProfiles.value}
                    onChange={(event) => {
                      apply.addToRepositoryProfiles.value = event.currentTarget.checked;
                    }}
                  />
                  <span>
                    Add <strong>{state.assignment.profileName}</strong> to this repository's profiles when it applies
                  </span>
                </label>
                <p class="muted small">
                  {state.assignment.recordsVersions
                    ? 'Deselect it for a one-time apply. The repository keeps no record of the profile.'
                    : 'Deselect it for a one-time apply. Since this apply leaves some of the profile out, edits it, or skips a setting GitHub refused to show, the profile is added as not applied yet.'}
                </p>
              </div>
            )}
            {apply.canRecordWithoutChanges.value && (
              <p class="muted small">
                {state.assignment.kind === 'add'
                  ? `Mark as applied changes nothing in the repository. It adds ${state.assignment.profileName} to the repository's profiles and records it as applied.`
                  : `Mark as applied changes nothing in the repository. It records this version of its ${assignedNouns}, so it no longer shows as changed or not applied.`}
              </p>
            )}
            {state.assignment.kind === 'own' && !apply.canRecordWithoutChanges.value && (
              <p class="muted small">
                {state.assignment.recordsVersions
                  ? `Applying records this version of the repository's ${assignedNouns} as applied.`
                  : `This apply leaves some of the repository's ${assignedNouns} out, edits them, or skips a setting GitHub refused to show, so it doesn't record them as applied.`}
              </p>
            )}
            {state.warnings.length > 0 && (
              <div class="notice notice-drift">
                <p>Review notes:</p>
                <ReviewNotes notes={state.warnings} editDisabled={working} onEdit={editAt} />
              </div>
            )}
            <SkippedDrafts drafts={state.skippedDrafts} />
            {counts.locked > 0 && (
              <div class="notice notice-drift">
                <p>
                  Apply waits while GitHub would refuse a change: it would stop there and leave the changes after it
                  unwritten. Leave each such change out, or grant what it needs and review again.
                </p>
                {state.appAccess !== undefined && (
                  <p class="notice-actions">
                    <a
                      class="button button-small"
                      href={state.appAccess === 'install' ? repottedAppInstallUrl : state.appAccess.settings}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {state.appAccess === 'install' ? 'Install the App' : 'Review App access'}
                    </a>
                  </p>
                )}
              </div>
            )}
            {(searching ||
              sections.length > 0 ||
              leftOut.length > 0 ||
              state.matching.length > 0 ||
              secretGroups.length > 0) && (
              <ReviewSearch
                search={search}
                onSearch={setSearch}
                answer={found === undefined ? undefined : searchAnswer(search, found.amounts)}
                foundAnything={found !== undefined && foundAnything(found.amounts)}
                notSearched={
                  found?.holdsUnsearchedEntries === true && found.amounts.differences === 0 ? [unsearchedEntries] : []
                }
              >
                <CollapseAll
                  sections={[
                    ...sections.map((section) => section.section),
                    ...(leftOut.length > 0 ? [leftOutSection] : []),
                    ...secretGroups.map((group) => group.section),
                  ]}
                  collapsed={collapsed}
                />
              </ReviewSearch>
            )}
            <div class="groups">
              {sections.map((section) => (
                <CollapsibleSection
                  key={section.section}
                  name={section.title}
                  summary={
                    <>
                      <SectionCounts rows={section.rows} one={changesExistingSettings ? 'change' : 'difference'} />
                      <UnchangedCounts rows={section.unchanged ?? []} />
                    </>
                  }
                  open={searching || collapsed.isOpen(section.section)}
                  disabled={searching}
                  onToggle={() => {
                    collapsed.toggle(section.section);
                  }}
                >
                  <ul class="rows" role="list">
                    {section.rows.map((row) =>
                      row.kind === 'skipped' ? (
                        <SkippedSetting
                          key={`skipped ${row.label} ${row.key} ${row.reason}`}
                          row={row}
                          editDisabled={working}
                          onEdit={editAt}
                        />
                      ) : (
                        <ChangeRow
                          key={`${row.label} ${row.key}`}
                          row={row}
                          wantedIntro="; after the apply, "
                          onLeaveOut={(key) => {
                            run(apply.leaveOut(key, true));
                          }}
                          onEdit={changesExistingSettings ? editAt : undefined}
                        />
                      ),
                    )}
                    {section.unchanged?.map((row) => (
                      <UnchangedRow key={`unchanged ${row.label} ${row.key}`} row={row} />
                    ))}
                  </ul>
                </CollapsibleSection>
              ))}
              {leftOut.length > 0 && (
                <CollapsibleSection
                  name="Left out of this apply"
                  summary={<span class="muted small">{leftOut.length}</span>}
                  open={searching || collapsed.isOpen(leftOutSection)}
                  disabled={searching}
                  onToggle={() => {
                    collapsed.toggle(leftOutSection);
                  }}
                >
                  <p class="muted small">The profile keeps these. Only this apply leaves them as they are.</p>
                  <ul class="rows" role="list">
                    {leftOut.map((key) => (
                      <li key={key} class="compare-row">
                        <span class="compare-what mono">{visibleText(key)}</span>
                        <button
                          class="button button-quiet button-small"
                          type="button"
                          aria-label={`Put back ${visibleText(key)}`}
                          onClick={() => {
                            run(apply.leaveOut(key, false));
                          }}
                        >
                          Put back
                        </button>
                      </li>
                    ))}
                  </ul>
                </CollapsibleSection>
              )}
              {secretGroups.map((group) => (
                <CollapsibleSection
                  key={group.section}
                  name={group.title}
                  summary={
                    <SecretGroupCounts group={group} values={apply.secretValues} areChanges={changesExistingSettings} />
                  }
                  open={searching || collapsed.isOpen(group.section)}
                  disabled={searching}
                  onToggle={() => {
                    collapsed.toggle(group.section);
                  }}
                  besideHeading={
                    group === firstWithMissing &&
                    !searching &&
                    collapsed.isOpen(group.section) && (
                      <FillerForAllMissing places={missingSecrets} values={apply.secretValues} />
                    )
                  }
                >
                  <SecretFields
                    group={group}
                    values={apply.secretValues}
                    appAccess={state.appAccess}
                    saysFillerRisk={group === firstWithMissing}
                    onLeaveAsItIs={
                      changesExistingSettings
                        ? (secret) => {
                            if (group.secrets.length === 1) {
                              backToEdits.current?.focus();
                            }
                            run(apply.leaveSecretAsItIs(secret));
                          }
                        : undefined
                    }
                  />
                </CollapsibleSection>
              ))}
            </div>
          </>
        )}
        {/* Before the action bar, so the bar stays the page's last child. */}
        {confirming && (
          <ConfirmApply
            heading={`Apply to ${state.repository}?`}
            deletions={state.kind === 'reviewed' ? deletionsOf(state.plan) : []}
            onApply={() => {
              run(apply.apply().then(showEverything));
            }}
            onClose={() => {
              setConfirming(false);
            }}
          >
            <WhatIsWritten
              changes={reviewedChanges}
              changesIncludeSecrets={changesExistingSettings}
              secrets={secretsToSet}
              unusedValues={apply.unusedSecretValues.value}
            />
          </ConfirmApply>
        )}
        {state.kind !== 'editing' && (
          <div class="save-bar">
            <BarActions
              mainAction={
                apply.canRecordWithoutChanges.value ? (
                  <button
                    class="button button-primary"
                    type="button"
                    onClick={() => {
                      run(apply.apply());
                    }}
                  >
                    Mark as applied
                  </button>
                ) : (
                  <PendingButton
                    pending={state.kind === 'applying'}
                    class="button button-primary"
                    type="button"
                    disabled={!apply.canApply.value}
                    onClick={() => {
                      setConfirming(true);
                    }}
                  >
                    Apply
                  </PendingButton>
                )
              }
              otherActions={
                <>
                  {discard}
                  <button
                    class="button"
                    type="button"
                    ref={backToEdits}
                    disabled={working || (state.kind === 'failed' && !state.hasEditsToGoBackTo)}
                    onClick={() => {
                      setEditing(undefined);
                      showEverything();
                      run(apply.backToEdits());
                    }}
                  >
                    Back to edits
                  </button>
                  <PendingButton
                    pending={reviewingAgain}
                    class="button"
                    type="button"
                    disabled={working}
                    onClick={() => {
                      showEverything();
                      run(reviewAgain(() => apply.reviewAgain()));
                    }}
                  >
                    {state.kind === 'failed' && !state.hasEditsToGoBackTo ? 'Try again' : 'Review again'}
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
