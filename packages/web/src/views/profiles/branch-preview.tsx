import { visibleText } from '@repotted/core';
import type { JSX } from 'preact';

import { useEffect, useState } from 'preact/hooks';
import { loadingTexts } from '../layout/loading-lines.js';
import { Loading, LoadingLine, Spinner } from '../layout/loading.js';
import { PendingButton } from '../layout/pending-button.js';

import type { ComparedProfile } from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';
import type { Router } from '../../app/navigation/router.js';
import { diffLines, foldUnchanged } from '../../app/profile-editor/line-diff.js';
import type { BranchPreview, PreviewedProfile, PreviewRow, PreviewStatus } from '../../app/profiles/branch-preview.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { NewEntryFields } from '../apply/new-entry-fields.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { CancelButton, useModal } from '../layout/shell.js';
import { Diff } from '../profile-editor/save-preview.js';

export function previewAddress(branch: string): string {
  return `/profiles?preview=${encodeURIComponent(branch)}`;
}

const statuses: Readonly<Record<PreviewStatus, { readonly label: string; readonly pill: string }>> = {
  added: { label: 'Added', pill: 'pill pill-add' },
  removed: { label: 'Removed', pill: 'pill pill-remove' },
  changed: { label: 'Changed', pill: 'pill pill-drift' },
  renamed: { label: 'Moved', pill: 'pill pill-drift' },
  'through-reference': { label: 'Changed by a shared definition', pill: 'pill' },
};

const kinds = { changes: 'Changes', adds: 'Adds', removes: 'Removes' } as const;

interface PickerProps {
  readonly preview: BranchPreview;
  readonly repository: string;
  readonly onPick: (branch: string) => void;
  readonly onClose: () => void;
}

export function PreviewPicker({ preview, repository, onPick, onClose }: PickerProps): JSX.Element {
  const dialog = useModal();
  const [typed, setTyped] = useState('');
  useEffect(() => {
    run(preview.listBranches(repository));
  }, [preview, repository]);
  const list = preview.branches.value;
  const pick = (branch: string): void => {
    dialog.current?.close();
    onPick(branch);
  };
  return (
    <dialog class="dialog" ref={dialog} aria-labelledby="preview-pick" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          pick(typed.trim());
        }}
      >
        <h2 id="preview-pick">Preview a branch</h2>
        <p>
          See what a branch of <span class="mono">{repository}</span> changes in the profiles, before it is merged.
          Previewing only reads from GitHub.
        </p>
        {list.kind === 'loading' && (
          <Loading>
            <LoadingLine {...loadingTexts.branches} />
          </Loading>
        )}
        {list.kind === 'failed' && <ProblemNotice>Couldn't list the branches: {list.message}</ProblemNotice>}
        {list.kind === 'listed' &&
          (list.branches.length === 0 ? (
            <p class="muted">
              <span class="mono">{repository}</span> has no branch besides{' '}
              <span class="mono">{list.defaultBranch}</span>.
            </p>
          ) : (
            <ul class="rows preview-branches" role="list" aria-label="Branches">
              {list.branches.map((branch) => (
                <li key={branch}>
                  <button
                    class="tree-item"
                    type="button"
                    onClick={() => {
                      pick(branch);
                    }}
                  >
                    <span class="tree-name mono">{branch}</span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        {list.kind === 'listed' && list.moreBranchesThanListed && (
          <p class="muted small">GitHub lists the first 100 branches. Type the name of any other.</p>
        )}
        <label class="field-label" for="preview-branch">
          Branch name
        </label>
        <div class="preview-typed">
          <input
            id="preview-branch"
            class="field mono"
            type="text"
            autocomplete="off"
            spellcheck={false}
            value={typed}
            onInput={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
          <button class="button" type="submit" disabled={typed.trim() === ''}>
            Preview
          </button>
        </div>
        <div class="form-actions">
          <CancelButton dialog={dialog} />
        </div>
      </form>
    </dialog>
  );
}

function Row({ row, base }: { readonly row: PreviewRow; readonly base: string }): JSX.Element {
  return (
    <li class="compare-row">
      <span class="compare-what">
        <strong>{visibleText(row.label)}</strong>
        <span class="mono small muted">{visibleText(row.key)}</span>
        {row.fromOtherFile !== undefined && (
          <span class="muted small">
            From <span class="mono">{row.fromOtherFile}</span>
          </span>
        )}
      </span>
      <span class="compare-values">
        <span class="visually-hidden">
          {kinds[row.kind]}: on {base},
        </span>
        <span class={row.kind === 'adds' ? 'muted' : 'compare-now'}>{visibleText(row.before)}</span>
        <span aria-hidden="true">→</span>
        <span class="visually-hidden">; on the branch, </span>
        <span class={row.kind === 'removes' ? 'compare-removed' : 'compare-wanted'}>{visibleText(row.after)}</span>
      </span>
      <NewEntryFields fields={row.fields} />
    </li>
  );
}

interface ChangedProfileProps {
  readonly profile: PreviewedProfile;
  readonly indexInList: number;
  readonly base: string;
  readonly repositories: readonly string[];
  readonly onCompare: (repository: string, profile: PreviewedProfile) => void;
}

function ChangedProfile({
  profile,
  indexInList: index,
  base,
  repositories,
  onCompare,
}: ChangedProfileProps): JSX.Element {
  const [yaml, setYaml] = useState(false);
  const [picked, setPicked] = useState('');
  // The repository list can arrive after the profile shows, so the first one stands in until one is picked.
  const repository = picked !== '' && repositories.includes(picked) ? picked : (repositories[0] ?? '');
  const status = statuses[profile.status];
  const rows = profile.sections.reduce((sum, section) => sum + section.rows.length, 0);
  const lines =
    yaml && profile.changedFileText !== undefined
      ? foldUnchanged(
          diffLines(
            profile.changedFileText.before === '' ? [] : profile.changedFileText.before.replace(/\n$/u, '').split('\n'),
            profile.changedFileText.after === '' ? [] : profile.changedFileText.after.replace(/\n$/u, '').split('\n'),
          ),
        )
      : [];
  const heading = `preview-profile-${index}`;
  return (
    <section class="preview-profile" aria-labelledby={heading}>
      <div class="preview-profile-heading">
        <h2 id={heading}>
          {profile.folder === '' ? '' : <span class="muted">{profile.folder}/</span>}
          {profile.name}
        </h2>
        <span class={status.pill}>{status.label}</span>
      </div>
      {profile.movedFromPath !== undefined && (
        <p class="muted small">
          Moved from <span class="mono">{profile.movedFromPath}</span>.
        </p>
      )}
      {profile.problemOnBranch !== undefined && (
        <p class="notice notice-problem">On the branch this profile doesn't load: {profile.problemOnBranch}</p>
      )}
      {profile.problemFixedByBranch !== undefined && (
        <p class="muted small">
          It doesn't load here ({profile.problemFixedByBranch}), so everything it applies on the branch shows as added.
        </p>
      )}
      {profile.status === 'removed' ? (
        <p class="muted">The branch deletes this profile.</p>
      ) : (
        profile.problemOnBranch === undefined &&
        (rows === 0 ? (
          <p class="muted">
            {profile.status === 'added'
              ? 'It applies nothing yet.'
              : profile.status === 'renamed'
                ? 'It applies the same as before.'
                : 'Nothing it applies changes: the branch changes only its drafts, comments or layout.'}
          </p>
        ) : (
          profile.sections.map((section) => (
            <div key={section.section} class="preview-section">
              <h3>{section.title}</h3>
              <ul class="rows" role="list">
                {section.rows.map((row, index) => (
                  // A preview's rows are made once and never move, so each is known by its place.
                  <Row key={index} row={row} base={base} />
                ))}
              </ul>
            </div>
          ))
        ))
      )}
      <div class="preview-profile-actions">
        {profile.changedFileText !== undefined && (
          <button
            class="button button-quiet button-small"
            type="button"
            aria-expanded={yaml}
            onClick={() => {
              setYaml(!yaml);
            }}
          >
            {yaml ? 'Hide YAML' : 'Show YAML'}
          </button>
        )}
      </div>
      {yaml && <Diff lines={lines} label={`${profile.name}: ${base} against the branch`} />}
      {profile.fileOnBranch !== undefined && profile.problemOnBranch === undefined && repositories.length > 0 && (
        <form
          class="preview-compare"
          onSubmit={(event) => {
            event.preventDefault();
            if (repository !== '') {
              onCompare(repository, profile);
            }
          }}
        >
          <label class="field-label" for={`${heading}-repository`}>
            Compare with a repository
          </label>
          <div class="preview-typed">
            <select
              id={`${heading}-repository`}
              class="field"
              value={repository}
              onChange={(event) => {
                setPicked(event.currentTarget.value);
              }}
            >
              {repositories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button class="button" type="submit">
              Compare
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

interface PreviewPageProps {
  readonly preview: BranchPreview;
  readonly repositories: Repositories;
  readonly router: Router;
  readonly branch: string;
  readonly onCompare: (repository: string, profile: ComparedProfile) => void;
}

export function BranchPreviewPage({ preview, repositories, router, branch, onCompare }: PreviewPageProps): JSX.Element {
  const state = preview.state.value;
  const names = (repositories.list.value?.repositories ?? []).map((repository) => repository.full_name);
  const exit = (
    <button
      class="button"
      type="button"
      onClick={() => {
        run(preview.close());
        router.go('/profiles');
      }}
    >
      Exit preview
    </button>
  );
  const base = state.kind === 'ready' ? state.defaultBranch : 'the default branch';
  return (
    <div class="page">
      <article class="page-body branch-preview" aria-labelledby="preview-heading">
        <div class="notice preview-banner">
          <p>
            Previewing <span class="mono">{branch}</span> against{' '}
            {state.kind === 'ready' ? <span class="mono">{state.defaultBranch}</span> : 'the default branch'}. Nothing
            here is saved or synced.
          </p>
          <div class="notice-actions">
            <PendingButton
              pending={state.kind === 'loading'}
              class="button"
              type="button"
              onClick={() => {
                run(preview.refresh());
              }}
            >
              Refresh
            </PendingButton>
            {exit}
          </div>
        </div>
        <div class="page-heading">
          <div>
            <h1 id="preview-heading">
              Changes on <span class="mono">{branch}</span>
            </h1>
            <p class="muted" role="status">
              {(state.kind === 'loading' || state.kind === 'idle') && <Spinner />}
              {(state.kind === 'loading' || state.kind === 'idle') && <LoadingLine {...loadingTexts.branchPreview} />}
              {state.kind === 'loading' || state.kind === 'idle'
                ? null
                : state.kind === 'failed'
                  ? "The branch couldn't be read."
                  : state.changedProfiles.length === 0
                    ? 'The branch changes no profile.'
                    : `${counted(state.changedProfiles.length, 'profile changes', 'profiles change')}${
                        state.unchangedProfileCount === 0
                          ? ''
                          : `, ${counted(state.unchangedProfileCount, 'stays', 'stay')} the same`
                      }.`}
            </p>
          </div>
        </div>
        {state.kind === 'failed' && <ProblemNotice>{state.message}</ProblemNotice>}
        {state.kind === 'ready' &&
          (state.profilesChangedSinceLastSync.length > 0 ||
            state.localProfilesOlderThanDefaultBranch ||
            state.commitsBehindDefaultBranch > 0 ||
            state.changedFilesTruncated ||
            state.changedSharedPreferences !== undefined) && (
            <div class="notice notice-drift">
              <ul>
                {state.profilesChangedSinceLastSync.length > 0 && (
                  <li>
                    {state.profilesChangedSinceLastSync.length === 1 ? (
                      <>
                        <strong>{state.profilesChangedSinceLastSync[0]}</strong> has changes here that aren't synced
                      </>
                    ) : (
                      <>
                        {state.profilesChangedSinceLastSync.length} profiles have changes here that aren't synced:{' '}
                        <strong>{state.profilesChangedSinceLastSync.join(', ')}</strong>
                      </>
                    )}
                    . The preview starts from the profiles here, so where the branch changes the same profiles, it shows
                    those changes as undone. Sync, then refresh, to leave them out.
                  </li>
                )}
                {state.localProfilesOlderThanDefaultBranch && (
                  <li>
                    The profiles here are older than <span class="mono">{state.defaultBranch}</span>, so the preview
                    starts from them. Sync, then refresh, to start from <span class="mono">{state.defaultBranch}</span>{' '}
                    as it is now.
                  </li>
                )}
                {state.commitsBehindDefaultBranch > 0 && (
                  <li>
                    The branch is {counted(state.commitsBehindDefaultBranch, 'commit')} behind{' '}
                    <span class="mono">{state.defaultBranch}</span>. A profile both changed shows as the branch has it.
                  </li>
                )}
                {state.changedFilesTruncated && (
                  <li>
                    The branch changes more files than GitHub lists at once, so some profiles it changes may be missing
                    here.
                  </li>
                )}
                {state.changedSharedPreferences !== undefined && (
                  <li>
                    The branch also changes the shared preferences, which the preview doesn't show
                    {state.changedSharedPreferences.names.length > 0 &&
                      `: ${new Intl.ListFormat('en').format(state.changedSharedPreferences.names)}`}
                    .
                  </li>
                )}
              </ul>
            </div>
          )}
        {state.kind === 'ready' && (
          <div class="preview-profiles">
            {state.changedProfiles.map((profile, index) => (
              <ChangedProfile
                key={`${state.branchCommit}:${profile.path}`}
                profile={profile}
                indexInList={index}
                base={base}
                repositories={names}
                onCompare={(repository, changed) => {
                  if (changed.fileOnBranch !== undefined) {
                    onCompare(repository, {
                      file: changed.fileOnBranch,
                      name: `${changed.name} on ${branch}`,
                      folder: state.branchProfilesFolder,
                      backLink: { to: previewAddress(branch), label: 'Back to the preview' },
                    });
                  }
                }}
              />
            ))}
          </div>
        )}
      </article>
    </div>
  );
}
