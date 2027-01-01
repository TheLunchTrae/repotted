import type { AuthoritativeSection } from '@repotted/core';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { sectionTitles } from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { assignableProfiles } from '../../app/repositories/assigned-profiles.js';
import type { AssignedNouns } from '../../app/repositories/assigned-variables.js';
import type { Repository } from '../../app/repositories/repositories.js';
import {
  type AssignmentStatus,
  ownSettingsName,
  type RepositoryProfiles,
  shownProfileName as shownName,
} from '../../app/repositories/repository-profiles.js';
import { OwnershipChoices } from '../apply/ownership.js';
import { OrderedList } from '../layout/ordered-list.js';
import { CancelButton, useModal } from '../layout/shell.js';
import { Tooltip } from '../layout/tooltip.js';
import { useRelocations } from '../profiles/relocations.js';

function inProse(names: readonly string[]): string {
  if (names.length <= 1) {
    return names.join('');
  }
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** Own settings are one thing with a plural name. */
function takePlural(names: readonly string[]): boolean {
  return names.length !== 1 || names[0] === ownSettingsName;
}

export function statusSentence(status: AssignmentStatus, assignments: RepositoryProfiles): string | undefined {
  switch (status.kind) {
    case 'missing': {
      const gone = status.missing.map(shownName);
      const broken = status.unreadable.map(shownName);
      const readAs = assignments.nounsOf(status.unreadable);
      return [
        gone.length > 0
          ? `${inProse(gone)} ${takePlural(gone) ? 'are' : 'is'} no longer in your ${assignments.nounsOf(status.missing).nouns}.`
          : '',
        broken.length > 0
          ? `${inProse(broken)} can't be read${
              broken.every((name) => name === ownSettingsName)
                ? ''
                : ` as ${broken.length === 1 ? `a ${readAs.noun}` : readAs.nouns}`
            }.`
          : '',
        'Remove or put back each one before applying.',
      ]
        .filter((sentence) => sentence !== '')
        .join(' ');
    }
    case 'not-applied': {
      return 'None of these has been applied here yet.';
    }
    case 'changed': {
      const changed = status.changed.map(shownName);
      const notApplied = status.notApplied.map(shownName);
      const removed = status.removed.map(shownName);
      return [
        changed.length > 0 ? `${inProse(changed)} changed since the last apply.` : '',
        notApplied.length > 0
          ? `${inProse(notApplied)} ${takePlural(notApplied) ? "haven't" : "hasn't"} been applied here yet.`
          : '',
        removed.length > 0
          ? `${inProse(removed)} ${takePlural(removed) ? 'were' : 'was'} removed since the last apply.`
          : '',
        status.reordered ? 'Their order changed since the last apply.' : '',
        status.ownershipChanged === true ? 'Full section ownership changed since the last apply.' : '',
      ]
        .filter((sentence) => sentence !== '')
        .join(' ');
    }
    case 'none':
    case 'checking':
    case 'current': {
      return undefined;
    }
  }
}

function changedPaths(status: AssignmentStatus): readonly string[] {
  return status.kind === 'changed' ? [...status.changed, ...status.notApplied, ...status.removed] : [];
}

/** With what it is about when that is all profiles or all variables, so it stays short. */
function pillText(prefix: string, about: AssignedNouns, suffix: string): string {
  const text = [prefix, about.noun.includes(' ') ? '' : about.noun, suffix].filter((word) => word !== '').join(' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function statusPill(
  status: AssignmentStatus,
  assignments: RepositoryProfiles,
  phone: boolean,
): JSX.Element | undefined {
  switch (status.kind) {
    case 'missing': {
      const about = assignments.nounsOf([...status.missing, ...status.unreadable]);
      return <span class="pill pill-remove">{pillText('missing', about, '')}</span>;
    }
    case 'changed': {
      const about = assignments.nounsOf(changedPaths(status));
      return (
        <span class="pill pill-drift">
          {phone ? 'Changed' : status.ownershipChanged === true ? 'Assignment changed' : pillText('', about, 'changed')}
        </span>
      );
    }
    case 'not-applied': {
      return <span class="pill">Not applied</span>;
    }
    case 'none':
    case 'checking':
    case 'current': {
      return undefined;
    }
  }
}

interface RowTagsProps {
  readonly repository: Repository;
  readonly assignments: RepositoryProfiles;
  readonly phone: boolean;
}

/**
 * Up to three tags, or two on a phone, and otherwise how many, with the
 * whole list on hover. On a phone the row opens the details, which list them.
 */
export function RowProfileTags({ repository, assignments, phone }: RowTagsProps): JSX.Element | null {
  const { profiles } = assignments.partsOf(assignments.profilesOf(repository.full_name));
  const pill = statusPill(assignments.status(repository.full_name), assignments, phone);
  if (profiles.length === 0) {
    return pill ?? null;
  }
  const shown = phone ? 2 : 3;
  return (
    <>
      {pill}
      <span class="visually-hidden">Profiles: {profiles.map(shownName).join(', ')}</span>
      <span class="tags" aria-hidden="true">
        {profiles.length <= shown ? (
          profiles.map((profilePath) => (
            <span key={profilePath} class="tag">
              {assignments.tagOf(profilePath)}
            </span>
          ))
        ) : (
          <span class="tag tag-count">
            {profiles.length} profiles
            <span class="tag-list">
              <span class="muted small">Profiles, in order</span>
              <ol>
                {profiles.map((profilePath) => (
                  <li key={profilePath}>{shownName(profilePath)}</li>
                ))}
              </ol>
            </span>
          </span>
        )}
      </span>
    </>
  );
}

interface PanelProfilesProps {
  readonly repository: Repository;
  readonly assignments: RepositoryProfiles;
  readonly onEdit: () => void;
  readonly onEditOwnSettings: () => void;
}

export function PanelProfiles({ repository, assignments, onEdit, onEditOwnSettings }: PanelProfilesProps): JSX.Element {
  const { profiles } = assignments.partsOf(assignments.profilesOf(repository.full_name));
  const ownSettings = assignments.ownSettingsOf(repository.full_name);
  const editableOwnSettings = assignments.editableOwnSettingsOf(repository.full_name);
  const authoritative = assignments.authoritativeOf(repository.full_name);
  return (
    <section class="panel-profiles" aria-labelledby="repository-profiles-heading">
      <div class="panel-profiles-heading">
        <div class="with-tooltip">
          <h3 id="repository-profiles-heading">Profiles</h3>
          {profiles.length > 0 && (
            <Tooltip
              about="Profiles"
              text="The mark that something changed compares these profiles with what Repotted last applied. It doesn't notice changes made on GitHub itself. Review an apply to check for those."
            />
          )}
        </div>
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Edit the profiles of ${repository.full_name}`}
          onClick={onEdit}
        >
          Edit
        </button>
      </div>
      {profiles.length === 0 && authoritative.length === 0 ? (
        <p class="muted small">None yet. Apply a profile to add it, or choose some with Edit.</p>
      ) : (
        <>
          <ol class="layers">
            {profiles.map((profilePath) => (
              <li key={profilePath} class={assignments.isListed(profilePath) ? undefined : 'layer-missing'}>
                <span class="layer-name">{shownName(profilePath)}</span>
                {assignments.inheritedProfilesOf(repository.full_name).includes(profilePath) && (
                  <span class="muted small">From folder</span>
                )}
                {profilePath === editableOwnSettings ? (
                  <button
                    class="button button-quiet button-small"
                    type="button"
                    aria-label={`Edit the own settings of ${repository.full_name}`}
                    onClick={onEditOwnSettings}
                  >
                    Edit
                  </button>
                ) : (
                  <span class="tag">{assignments.tagOf(profilePath)}</span>
                )}
              </li>
            ))}
          </ol>
          {profiles.length > 1 && (
            <p class="muted small">
              {ownSettings.length > 0
                ? "Later profiles override earlier ones, and this repository's own settings override them all."
                : 'Later profiles override earlier ones.'}
            </p>
          )}
          {authoritative.length > 0 && (
            <p class="muted small">
              Full section ownership: {authoritative.map((section) => sectionTitles[section]).join(', ')}.
            </p>
          )}
        </>
      )}
      {editableOwnSettings === undefined && (
        <div class="with-tooltip">
          <button
            class="button button-small"
            type="button"
            aria-label={`Add own settings to ${repository.full_name}`}
            disabled={!assignments.areProfilesListed.value}
            onClick={onEditOwnSettings}
          >
            Add own settings
          </button>
          <Tooltip
            about="Add own settings"
            text="Settings kept for this repository alone. They win over all of its profiles."
          />
        </div>
      )}
    </section>
  );
}

/** What an apply of everything the repository uses would do now, and the way to review it. */
export function PanelApply({
  repository,
  assignments,
  onApplyProfiles,
}: {
  readonly repository: Repository;
  readonly assignments: RepositoryProfiles;
  readonly onApplyProfiles: (repository: string, files: readonly string[]) => void;
}): JSX.Element | null {
  const { full_name: fullName } = repository;
  const assigned = assignments.profilesOf(fullName);
  const status = assignments.status(fullName);
  if (status.kind === 'none') {
    return null;
  }
  const sentence = statusSentence(status, assignments);
  const reviewApply = (
    <button
      class={sentence === undefined ? 'button' : 'button button-small'}
      type="button"
      disabled={status.kind === 'checking'}
      onClick={() => {
        onApplyProfiles(
          fullName,
          assigned.map((path) => assignments.fileOf(path)),
        );
      }}
    >
      Review apply
    </button>
  );
  const ownSettingsProblems = assignments
    .ownSettingsOf(fullName)
    .flatMap((profilePath) => assignments.problemOf(profilePath) ?? []);
  return sentence === undefined ? (
    reviewApply
  ) : (
    <div class={status.kind === 'missing' ? 'notice notice-problem' : 'notice notice-drift'}>
      <p>{sentence}</p>
      {ownSettingsProblems.map((problem) => (
        <p key={problem}>{problem}</p>
      ))}
      {status.kind !== 'missing' && <p class="notice-actions">{reviewApply}</p>}
    </div>
  );
}

export function ProfileLayers({
  profiles,
  assignments,
  list,
  off = false,
  onChange,
}: {
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly list: readonly string[];
  readonly off?: boolean;
  readonly onChange: (list: readonly string[]) => void;
}): JSX.Element {
  const choices = assignableProfiles(profiles).filter((profilePath) => !list.includes(profilePath));
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const adding = choices.find((profilePath) => profilePath === picked) ?? choices[0];
  return (
    <>
      {list.length === 0 ? (
        <p class="muted">No profiles. Add one below.</p>
      ) : (
        <OrderedList
          items={list.map((profilePath) => {
            const name = shownName(profilePath);
            const missing = !assignments.isListed(profilePath);
            return {
              key: profilePath,
              name,
              missing,
              shown: (
                <>
                  <span>{name}</span>
                  {missing && <span class="muted small"> Missing</span>}
                </>
              ),
            };
          })}
          off={off}
          onChange={onChange}
          onRemove={(profilePath) => {
            onChange(list.filter((other) => other !== profilePath));
          }}
        />
      )}
      {choices.length > 0 && (
        <div class="panel-form">
          <label class="field-label" for="add-profile">
            Add a profile
          </label>
          <div class="add-profile">
            <select
              id="add-profile"
              class="field"
              value={adding}
              onChange={(event) => {
                setPicked(event.currentTarget.value);
              }}
            >
              {choices.map((profilePath) => (
                <option key={profilePath} value={profilePath}>
                  {shownName(profilePath)}
                </option>
              ))}
            </select>
            <button
              class="button"
              type="button"
              onClick={() => {
                if (adding !== undefined) {
                  onChange([...list, adding]);
                  setPicked(undefined);
                }
              }}
            >
              Add
            </button>
          </div>
        </div>
      )}
    </>
  );
}

interface EditDialogProps {
  readonly repository: Repository;
  readonly assignments: RepositoryProfiles;
  readonly profiles: Profiles;
  readonly onSave: (profiles: readonly string[], authoritative: readonly AuthoritativeSection[]) => void;
  readonly onClose: () => void;
}

/** Saving changes the list alone: nothing is applied until an apply is reviewed. */
export function EditProfilesDialog({
  repository,
  assignments,
  profiles,
  onSave,
  onClose,
}: EditDialogProps): JSX.Element {
  const dialog = useModal();
  const [list, setList] = useState(() => assignments.partsOf(assignments.ownProfilesOf(repository.full_name)).profiles);
  const [authoritative, setAuthoritative] = useState<readonly AuthoritativeSection[]>(() =>
    assignments.authoritativeOf(repository.full_name),
  );
  // A profile moved or deleted while this is open would be saved back under its old path.
  useRelocations(profiles, (pathNow) => {
    setList(list.map(pathNow).filter((path) => path !== undefined));
  });
  const inherited = assignments.partsOf(assignments.inheritedProfilesOf(repository.full_name)).profiles;
  return (
    <dialog class="dialog dialog-profiles" ref={dialog} aria-labelledby="edit-profiles-heading" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={() => {
          onSave(list, authoritative);
        }}
      >
        <div>
          <h2 id="edit-profiles-heading">
            Profiles for <span class="mono">{repository.full_name}</span>
          </h2>
          <p class="muted small">
            They apply in this order. A later profile overrides what an earlier one sets, and the repository's own
            settings override them all.
          </p>
        </div>
        {inherited.length > 0 && (
          <div class="panel-profiles">
            <h3>From its folder</h3>
            <ol class="layers">
              {inherited.map((path) => (
                <li key={path}>{shownName(path)}</li>
              ))}
            </ol>
            <p class="muted small">These apply first. Edit the folder's profiles to change them.</p>
          </div>
        )}
        {inherited.length > 0 && <h3>Own profiles</h3>}
        <ProfileLayers profiles={profiles} assignments={assignments} list={list} onChange={setList} />
        <OwnershipChoices
          value={authoritative}
          ownedByPersonalAccount={repository.owner_type === 'user'}
          onChange={setAuthoritative}
        />
        <p class="muted small">
          Ownership covers all of this repository's profiles together, including any from its folder. Turning it off
          stops further deletions, but doesn't bring back what was already deleted.
        </p>
        <p class="muted small">
          Saving changes this repository's profiles and ownership. Nothing is applied until you review an apply.
        </p>
        <div class="form-actions">
          <CancelButton dialog={dialog} />
          <button class="button button-primary" type="submit">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface ChangedNoticeProps {
  /** By their full names, those in view. */
  readonly changed: readonly string[];
  readonly assignments: RepositoryProfiles;
  readonly onReviewProfiles: (repositories: readonly string[]) => void;
}

/** Repositories that use something that changed since it was last applied, with one review of them all. */
export function ChangedProfilesNotice({
  changed,
  assignments,
  onReviewProfiles,
}: ChangedNoticeProps): JSX.Element | null {
  if (changed.length === 0) {
    return null;
  }
  const { nouns } = assignments.nounsOf(changed.flatMap((repository) => changedPaths(assignments.status(repository))));
  return (
    <div class="notice notice-drift" role="status">
      <p>
        {changed.length === 1 ? "1 repository's" : `${changed.length} repositories'`} {nouns} changed since they were
        last applied.
      </p>
      <p class="notice-actions">
        <button
          class="button button-small"
          type="button"
          onClick={() => {
            onReviewProfiles(changed);
          }}
        >
          Review apply to {counted(changed.length, 'repository', 'repositories')}
        </button>
      </p>
    </div>
  );
}
