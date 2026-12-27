import type { Variable } from '@repotted/core';
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { counted } from '../../app/counted.js';
import { isSameVariable } from '../../app/profile-editor/variables.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { addableVariables, addVariableToEach } from '../../app/repositories/add-variables.js';
import { outcomesOfAssigning } from '../../app/repositories/assigned-variables.js';
import type { Repositories, Repository } from '../../app/repositories/repositories.js';
import {
  type RepositoryProfiles,
  type RepositoryVariable,
  shownProfileName,
} from '../../app/repositories/repository-profiles.js';
import { isSameList, repositoryProfilesKey } from '../../app/repositories/saved-assignments.js';
import type { VariablesOnGitHub } from '../../app/repositories/variables-on-github.js';
import { Loading } from '../layout/loading.js';
import { useNotifications } from '../layout/notifications.js';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { CancelButton, useModal } from '../layout/shell.js';
import { MissingPermissionsNote } from '../profile-editor/missing-permissions-note.js';
import { useRelocations } from '../profiles/relocations.js';
import { VariableSummary } from '../profiles/variable-summary.js';

function AssignedVariable({
  name,
  value,
  children,
}: {
  readonly name: string;
  readonly value: string;
  readonly children: ComponentChildren;
}): JSX.Element {
  return (
    <li class="assigned-variable">
      <VariableSummary name={name} value={value} />
      {children}
    </li>
  );
}

export function originInWords(from: RepositoryVariable['from']): string {
  switch (from) {
    case 'folder':
      return 'From folder';
    case 'shared':
      return 'Shared';
    case 'own-settings':
      return 'Only here';
    default:
      return shownProfileName(from.profile);
  }
}

interface OnGitHubProps {
  readonly repository: Repository;
  readonly repositories: Repositories;
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly managed: readonly RepositoryVariable[];
  readonly onGitHub: VariablesOnGitHub;
  readonly onMakeShared: (variable: { readonly name: string; readonly value: string }) => void;
}

function onlyOnGitHubSentence(count: number, isOwned: boolean): string {
  if (count === 0) {
    return 'No other variables are on GitHub.';
  }
  const [are, them] = count === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${counted(count, 'more variable')} ${are} only on GitHub. ${
    isOwned
      ? `This repository has full section ownership of Variables, so an apply deletes ${them}.`
      : `Repotted leaves ${them} alone.`
  }`;
}

function VariablesFoundOnGitHub({
  found,
  repository,
  profiles,
  assignments,
  managed,
  onMakeShared,
}: Pick<OnGitHubProps, 'repository' | 'profiles' | 'assignments' | 'managed' | 'onMakeShared'> & {
  readonly found: readonly Variable[];
}): JSX.Element {
  const others = found.filter((variable) => !managed.some(({ name }) => isSameVariable(name, variable.name)));
  const isOwned = assignments.authoritativeOf(repository.full_name).includes('variables');
  const inLibrary = profiles.definitions.value.flatMap((listing) => listing.variable?.name ?? []);
  return (
    <>
      <p class="muted small" role="status">
        {onlyOnGitHubSentence(others.length, isOwned)}
      </p>
      {others.length > 0 && (
        <ul class="rows assigned-variables" aria-label="Variables only on GitHub">
          {others.map(({ name, value }) => (
            <AssignedVariable key={name} name={name} value={value}>
              {inLibrary.some((shared) => isSameVariable(shared, name)) ? (
                <span class="assigned-variable-from muted small">In your library</span>
              ) : (
                <button
                  class="button button-quiet button-small"
                  type="button"
                  aria-label={`Make ${name} shared`}
                  onClick={() => {
                    onMakeShared({ name, value });
                  }}
                >
                  Make shared
                </button>
              )}
            </AssignedVariable>
          ))}
        </ul>
      )}
    </>
  );
}

function OnlyOnGitHub(props: OnGitHubProps): JSX.Element {
  const { repository, repositories, onGitHub } = props;
  const { full_name: fullName } = repository;
  useEffect(
    () => () => {
      onGitHub.close();
    },
    [onGitHub, fullName],
  );
  const lacking = repositories.missingPermissionsOf(repository);
  const permissions = (lacking?.permissions ?? []).filter((permission) => permission === 'Variables');
  if (permissions.length > 0) {
    return <MissingPermissionsNote permissions={permissions} settingsUrl={lacking?.settings_url ?? null} />;
  }
  const read = onGitHub.of(fullName);
  const isOpen = read !== undefined && read.kind !== 'failed';
  return (
    <>
      {read?.kind === 'failed' && <ProblemNotice>Couldn't read the variables on GitHub: {read.problem}</ProblemNotice>}
      <button
        class="button button-quiet button-small"
        type="button"
        aria-expanded={isOpen}
        onClick={() => {
          if (isOpen) {
            onGitHub.close();
          } else {
            run(onGitHub.read(fullName));
          }
        }}
      >
        {isOpen ? 'Hide' : 'Show'} variables only on GitHub
      </button>
      {read?.kind === 'reading' && (
        <Loading>
          <span class="small">Reading the variables on GitHub…</span>
        </Loading>
      )}
      {read?.kind === 'read' && <VariablesFoundOnGitHub {...props} found={read.variables} />}
    </>
  );
}

export function areProfilesReadFor({ full_name: fullName }: Repository, assignments: RepositoryProfiles): boolean {
  return assignments.areProfilesListed.value && assignments.status(fullName).kind !== 'checking';
}

/** For a repository that shows none of what its profiles hold, while that can still change. */
export function ProfilesNotRead({
  profiles,
  assignments,
}: Pick<OnGitHubProps, 'profiles' | 'assignments'>): JSX.Element {
  return !assignments.areProfilesListed.value && profiles.listingError.value !== undefined ? (
    <p class="muted small">Your profiles couldn't be read.</p>
  ) : (
    <Loading>
      <span class="small">Reading your profiles…</span>
    </Loading>
  );
}

/** What wins for each variable the repository gets. All of it comes from the profiles, so opening it reads nothing. */
export function PanelVariables({
  onEdit,
  ...props
}: Omit<OnGitHubProps, 'managed'> & {
  readonly onEdit: () => void;
}): JSX.Element {
  const { repository, profiles, assignments } = props;
  const { full_name: fullName } = repository;
  const variables = assignments.variablesOf(fullName);
  return (
    <section class="panel-profiles" aria-labelledby="repository-variables-heading">
      <div class="panel-profiles-heading">
        <h3 id="repository-variables-heading">Variables</h3>
        <button
          class="button button-quiet button-small"
          type="button"
          aria-label={`Edit the variables of ${fullName}`}
          onClick={onEdit}
        >
          Edit
        </button>
      </div>
      {variables.length === 0 ? (
        areProfilesReadFor(repository, assignments) ? (
          <p class="muted small">None yet.</p>
        ) : (
          <ProfilesNotRead profiles={profiles} assignments={assignments} />
        )
      ) : (
        <ul class="rows assigned-variables" aria-labelledby="repository-variables-heading">
          {variables.map((variable) => (
            <AssignedVariable
              key={`${variable.name} ${variable.isMissing === true ? 'missing' : ''}`}
              name={variable.name}
              value={variable.isMissing === true ? '' : (variable.value ?? 'Removed from the repository.')}
            >
              <span class={`assigned-variable-from ${variable.isMissing === true ? 'problem' : 'muted'} small`}>
                {variable.isMissing === true ? 'Missing' : originInWords(variable.from)}
              </span>
            </AssignedVariable>
          ))}
        </ul>
      )}
      <OnlyOnGitHub {...props} managed={variables} />
    </section>
  );
}

/** The shared variables given to a repository or a folder, by their paths, to take off and add to. */
export function VariablesToAssign({
  profiles,
  assignments,
  list,
  inherited = [],
  off = false,
  onChange,
}: {
  readonly profiles: Profiles;
  readonly assignments: RepositoryProfiles;
  readonly list: readonly string[];
  /** Those the folder gives already, which adding again would change nothing. */
  readonly inherited?: readonly string[];
  readonly off?: boolean;
  readonly onChange: (list: readonly string[]) => void;
}): JSX.Element {
  const id = useId();
  const listings = addableVariables(profiles);
  const choices = listings.filter((listing) => {
    const path = profiles.pathOf(listing);
    return (
      !inherited.includes(path) &&
      outcomesOfAssigning(list, [path], assignments.variableNameOf, assignments.isVariable).get(path) === 'added'
    );
  });
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const picker = useRef<HTMLSelectElement>(null);
  const adding = choices.find((listing) => profiles.pathOf(listing) === picked) ?? choices[0];
  return (
    <>
      {list.length > 0 && (
        <ul class="rows assigned-variables">
          {list.map((path) => {
            const listing = listings.find((item) => profiles.pathOf(item) === path);
            const name = listing?.variable?.name ?? shownProfileName(path);
            return (
              <AssignedVariable key={path} name={name} value={listing?.variable?.value ?? ''}>
                {listing === undefined && <span class="assigned-variable-from problem small">Missing</span>}
                <button
                  class="button button-quiet button-small"
                  type="button"
                  aria-label={`Remove ${name}`}
                  disabled={off}
                  onClick={() => {
                    onChange(list.filter((other) => other !== path));
                    // The button goes with its row, and the variable comes back to the picker.
                    requestAnimationFrame(() => {
                      picker.current?.focus();
                    });
                  }}
                >
                  Remove
                </button>
              </AssignedVariable>
            );
          })}
        </ul>
      )}
      {adding === undefined ? (
        <p class="muted small">
          {listings.length === 0
            ? 'There are no shared variables yet. Create one on the Variables page.'
            : listings.every((listing) => [...list, ...inherited].includes(profiles.pathOf(listing)))
              ? 'Every shared variable is already here.'
              : 'Every other shared variable has the name of one that is already here.'}
        </p>
      ) : (
        <div class="panel-form">
          <label class="field-label" for={id}>
            Add a variable
          </label>
          <div class="add-profile">
            <select
              id={id}
              ref={picker}
              class="field"
              value={profiles.pathOf(adding)}
              onChange={(event) => {
                setPicked(event.currentTarget.value);
              }}
            >
              {choices.map((listing) => (
                <option key={listing.file} value={profiles.pathOf(listing)}>
                  {profiles.shownPathOf(listing)}
                </option>
              ))}
            </select>
            <button
              class="button"
              type="button"
              aria-label="Add the variable"
              onClick={() => {
                onChange([...list, profiles.pathOf(adding)]);
                setPicked(undefined);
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

/** Saving changes which shared variables the repository gets: nothing is applied until an apply is reviewed. */
export function EditVariablesDialog({
  repository,
  repositories,
  assignments,
  profiles,
  onEditOwnSettings,
  onClose,
}: {
  readonly repository: Repository;
  readonly repositories: Repositories;
  readonly assignments: RepositoryProfiles;
  readonly profiles: Profiles;
  readonly onEditOwnSettings: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const dialog = useModal();
  const notifications = useNotifications();
  const { full_name: fullName } = repository;
  const saved = assignments.partsOf(assignments.ownProfilesOf(fullName)).variables;
  const [list, setList] = useState(saved);
  const [saving, save] = usePendingAction();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  useRelocations(profiles, (pathNow) => {
    setList(list.map(pathNow).filter((path) => path !== undefined));
  });
  const inherited = assignments.partsOf(assignments.inheritedProfilesOf(fullName)).variables;
  const edited = !isSameList(list, saved);
  return (
    <dialog
      class="dialog dialog-profiles"
      ref={dialog}
      aria-labelledby="edit-variables-heading"
      onCancel={(event) => {
        if (saving) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            save(async () => {
              setProblem(undefined);
              const { preferences } = repositories;
              const savingList = repositories.withoutHidingArchived(() => assignments.setVariables(fullName, list));
              if (await preferences.wasKept(repositoryProfilesKey, savingList)) {
                notifications?.show({
                  message: 'Variables saved.',
                  detail: 'Nothing changes on GitHub until you review an apply.',
                });
                dialog.current?.close();
              } else {
                setProblem(preferences.error.value ?? "Couldn't save the variables. Try again.");
              }
            }),
          );
        }}
      >
        <h2 id="edit-variables-heading">
          Variables for <span class="mono">{fullName}</span>
        </h2>
        {inherited.length > 0 && (
          <div class="panel-profiles">
            <h3>From its folder</h3>
            <ul class="rows assigned-variables">
              {inherited.map((path) => {
                const listing = profiles.definitions.value.find((item) => profiles.pathOf(item) === path);
                return (
                  <AssignedVariable
                    key={path}
                    name={listing?.variable?.name ?? shownProfileName(path)}
                    value={listing?.variable?.value ?? ''}
                  >
                    {null}
                  </AssignedVariable>
                );
              })}
            </ul>
            <p class="muted small">Edit the folder to change them. One you add here wins over the folder's.</p>
          </div>
        )}
        <h3>Shared variables</h3>
        <VariablesToAssign
          profiles={profiles}
          assignments={assignments}
          list={list}
          inherited={inherited}
          off={saving}
          onChange={setList}
        />
        <p class="muted small">
          {edited ? (
            'For a value only this repository has, save this first, then edit its own settings.'
          ) : (
            <>
              For a value only this repository has,{' '}
              <button class="link link-in-text" type="button" onClick={onEditOwnSettings}>
                edit its own settings
              </button>
              .
            </>
          )}
        </p>
        <ProblemNotice>{problem}</ProblemNotice>
        <div class="form-actions">
          <CancelButton dialog={dialog} disabled={saving} />
          <PendingButton class="button button-primary" type="submit" pending={saving} disabled={!edited}>
            Save
          </PendingButton>
        </div>
      </form>
    </dialog>
  );
}

/** Gives one shared variable to every selected repository. */
export function AddVariableToSelected({
  selected,
  repositories,
  assignments,
  profiles,
}: {
  readonly selected: readonly Repository[];
  readonly repositories: Repositories;
  readonly assignments: RepositoryProfiles;
  readonly profiles: Profiles;
}): JSX.Element | null {
  const notifications = useNotifications();
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [adding, add] = usePendingAction();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const choices = addableVariables(profiles);
  const variable = choices.find((listing) => listing.file === picked) ?? choices[0];
  if (variable === undefined) {
    return null;
  }
  return (
    <form
      class="panel-form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          add(async () => {
            const names = selected.map((repository) => repository.full_name);
            const added = await addVariableToEach(names, variable, { repositories, assignments, profiles });
            setProblem('problem' in added ? added.problem : undefined);
            if ('done' in added) {
              notifications?.show(added.done);
            }
          }),
        );
      }}
    >
      <label class="field-label" for="add-variable">
        Add a variable
      </label>
      <div class="move-row">
        <select
          id="add-variable"
          class="field"
          value={variable.file}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
        >
          {choices.map((listing) => (
            <option key={listing.file} value={listing.file}>
              {profiles.shownPathOf(listing)}
            </option>
          ))}
        </select>
        <PendingButton
          pending={adding}
          class="button"
          type="submit"
          aria-label="Add the variable to the selected repositories"
        >
          Add
        </PendingButton>
      </div>
      <ProblemNotice>{problem}</ProblemNotice>
    </form>
  );
}
