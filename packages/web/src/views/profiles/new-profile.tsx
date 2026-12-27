import type { DefinitionKind } from '@repotted/core';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PendingButton, usePendingAction } from '../layout/pending-button.js';

import type { Router } from '../../app/navigation/router.js';
import type { OwnerChoice } from '../../app/profile-editor/profile-editor.js';
import { asVariableName, isSameVariable } from '../../app/profile-editor/variables.js';
import { definitionTypes, libraryFolder } from '../../app/profiles/definition-types.js';
import { nounsOf, shownFolder } from '../../app/profiles/profile-folders.js';
import type { NewProfileStart, Profiles } from '../../app/profiles/profiles.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { Check } from '../layout/check.js';
import { useLeaveQuestion } from '../layout/leave-question.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { FolderField } from './folder-field.js';
import { holdsBackNewVariable, NewVariableFields } from './new-variable.js';
import { ownerChoices } from './owner-type.js';
import { PublicVariablesNotice } from './public-variables.js';
import { RadioChoice } from './radio-choice.js';
import { useRelocations } from './relocations.js';

interface NewProfileProps {
  readonly definitionKind?: DefinitionKind;
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly router: Router;
  readonly repositoryToCapture?: string | undefined;
  readonly newVariable?: { readonly name: string; readonly value: string } | undefined;
}

type CaptureToChange = NonNullable<Profiles['captureToChange']['value']>;

function EmptyOrAskedForm({
  profiles,
  repositories,
  router,
  repositoryToCapture,
  definitionKind,
  newVariable,
  asked,
}: NewProfileProps & { readonly asked: CaptureToChange | undefined }): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const listings = profiles.listings.value.filter(
    (listing) => listing.problem === null && listing.kind === definitionKind,
  );
  const captured = repositories.list.value?.repositories ?? [];
  const library = definitionTypes.find((item) => item.kind === definitionKind);
  const [targetName, setTargetName] = useState(asked?.profile.targetName ?? newVariable?.name ?? '');
  const isVariable = definitionKind === 'variable';
  const [variable, setVariable] = useState({ value: newVariable?.value ?? '', saidNotToBeSecret: false });
  const [refusedValueIsNotSecret, setRefusedValueIsNotSecret] = useState(false);
  const [name, setName] = useState(asked?.profile.name ?? newVariable?.name ?? '');
  const [pickedFolder, setPickedFolder] = useState(asked?.profile.folder);
  const folders = profiles.foldersIn(definitionKind);
  const folder = folders.find((item) => item === pickedFolder) ?? libraryFolder(definitionKind);
  const [kind, setPickedKind] = useState<NewProfileStart['kind']>(
    (asked?.repository ?? repositoryToCapture) === undefined ? 'empty' : 'repository',
  );
  const setKind = (picked: NewProfileStart['kind']): void => {
    setPickedKind(picked);
    setRefusedValueIsNotSecret(false);
  };
  const [pickedSource, setPickedSource] = useState<string | undefined>(undefined);
  const [pickedFrom, setFrom] = useState(asked?.repository ?? repositoryToCapture);
  const [owner, setOwner] = useState<OwnerChoice>('any');
  const [working, createProfile] = usePendingAction();
  const [error, setError] = useState<string | undefined>(undefined);
  const formClosed = useRef(new AbortController());
  useEffect(
    () => () => {
      formClosed.current.abort();
    },
    [],
  );

  useRelocations(profiles, (pathNow) => {
    setPickedSource(pickedSource === undefined ? undefined : pathNow(pickedSource));
  });
  const source = listings.find((listing) => profiles.pathOf(listing) === pickedSource);
  const from =
    captured.find((item) => item.full_name === pickedFrom)?.full_name ?? pickedFrom ?? captured[0]?.full_name ?? '';
  // Another repository or name has another value, which wasn't asked about.
  const refusedValue =
    kind === 'repository' && from === asked?.repository && isSameVariable(targetName, asked.profile.targetName)
      ? asked.valueLikeSecret
      : undefined;
  const start: NewProfileStart | undefined =
    kind === 'empty'
      ? { kind }
      : kind === 'duplicate'
        ? source === undefined
          ? undefined
          : { kind, source }
        : from === ''
          ? undefined
          : { kind, repository: from };
  const fixedOwner =
    kind === 'repository'
      ? "The repository's owner sets the type."
      : kind === 'duplicate'
        ? 'The copy keeps the type of the file it is made from. You can change it once it is created.'
        : undefined;
  // What is being created is finished once the form is gone.
  useLeaveQuestion(router, () =>
    !working && [name, targetName, variable.value].some((typed) => typed.trim() !== '')
      ? { kind: 'new-profile', name: name.trim() }
      : undefined,
  );
  // While it works, the name that already exists is the profile's own.
  const problem = working || name.trim() === '' ? undefined : profiles.nameProblem(name, folder);

  const create = async (): Promise<void> => {
    if (working || start === undefined) {
      return;
    }
    setError(undefined);
    const profile = {
      name,
      folder,
      ...(definitionKind === undefined ? {} : { definitionKind, targetName }),
      ...(isVariable
        ? {
            variable:
              kind !== 'repository'
                ? variable
                : {
                    value: refusedValue ?? '',
                    saidNotToBeSecret: refusedValue !== undefined && refusedValueIsNotSecret,
                  },
          }
        : {}),
      ownerType: owner === 'any' ? undefined : owner,
    };
    if (start.kind === 'repository') {
      const refused = profiles.capture(start.repository, profile, () => {
        confirm(`${name.trim()} captured from ${start.repository}.`);
      });
      setError(refused);
      if (refused === undefined) {
        router.go(library?.path ?? '/profiles', { withoutAsking: true, landOnTop: true });
      }
      return;
    }
    const failure = await profiles.create({ ...profile, start }, formClosed.current.signal);
    const closed = formClosed.current.signal.aborted;
    if (failure === undefined) {
      confirm(`${name.trim()} created.`);
    }
    if (closed) {
      return;
    }
    if (failure === undefined) {
      const created = profiles.selected.value;
      router.go(
        library === undefined || created === undefined
          ? '/profiles'
          : `${library.path}?definition=${encodeURIComponent(profiles.pathOf(created))}`,
        { withoutAsking: true },
      );
    } else {
      setError(failure);
    }
  };

  return (
    <form
      class="page-body form-page"
      aria-labelledby="new-profile-heading"
      onSubmit={(event) => {
        event.preventDefault();
        run(createProfile(create));
      }}
    >
      <div class="page-heading">
        <div>
          <h1 id="new-profile-heading">New {nounsOf(definitionKind).noun}</h1>
          <p class="muted">
            Repotted never replaces {library === undefined ? 'a profile' : 'a definition'} that is already there.
          </p>
        </div>
      </div>

      {isVariable && <PublicVariablesNotice profiles={profiles} repositories={repositories} />}

      {isVariable && kind !== 'duplicate' && (
        <NewVariableFields
          typed={{ name: targetName, ...variable }}
          captured={kind === 'repository'}
          disabled={working}
          onChange={({ name: typedName, ...typed }) => {
            setTargetName(typedName);
            setVariable(typed);
            setRefusedValueIsNotSecret(false);
            if (name === asVariableName(targetName)) {
              setName(asVariableName(typedName));
            }
          }}
        />
      )}

      {library !== undefined && !isVariable && kind !== 'duplicate' && (
        <label class="form-field">
          <span>Target name</span>
          <input
            class="field"
            required
            disabled={working}
            value={targetName}
            onInput={(event) => {
              setTargetName(event.currentTarget.value);
            }}
          />
          <span class="muted small">The name on GitHub. For a capture, enter its existing name.</span>
        </label>
      )}

      <div class="form-field">
        <label class="field-label" for="new-profile-name">
          {isVariable ? 'File name' : 'Name'}
        </label>
        <input
          id="new-profile-name"
          class="field"
          required
          disabled={working}
          value={name}
          aria-invalid={problem !== undefined}
          aria-describedby="new-profile-file"
          onInput={(event) => {
            setName(event.currentTarget.value);
          }}
        />
        <span
          id="new-profile-file"
          class={problem === undefined ? 'muted small mono' : 'problem small'}
          aria-live="polite"
        >
          {problem ??
            `${shownFolder(folder) === '' ? '' : `${shownFolder(folder)}/`}${name.trim() === '' ? 'name' : name.trim()}.yaml`}
        </span>
      </div>

      <FolderField
        kind={definitionKind}
        folders={folders}
        folder={folder}
        disabled={working}
        onPick={setPickedFolder}
      />

      <fieldset class="choices" disabled={working}>
        <legend>Start from</legend>
        <RadioChoice
          name="start"
          title="Nothing"
          help={
            isVariable
              ? 'A variable with the name and value above.'
              : 'An empty profile, which manages nothing until you set something.'
          }
          checked={kind === 'empty'}
          onPick={() => setKind('empty')}
        />
        <RadioChoice
          name="start"
          title="A repository"
          help={
            captured.length > 0
              ? library === undefined
                ? 'Captures its settings, Actions policies, rulesets, environments, and labels as they are on GitHub now. This only reads from GitHub.'
                : `Captures the ${nounsOf(library.kind).noun} named above. This only reads from GitHub.`
              : repositories.whyNoneListed.value
          }
          checked={kind === 'repository'}
          disabled={captured.length === 0}
          onPick={() => setKind('repository')}
        >
          {kind === 'repository' && (
            <select
              class="field mono"
              aria-label="Repository to capture"
              value={from}
              onChange={(event) => {
                setFrom(event.currentTarget.value);
                setRefusedValueIsNotSecret(false);
              }}
            >
              {captured.map((item) => (
                <option key={item.full_name} value={item.full_name}>
                  {item.full_name}
                </option>
              ))}
            </select>
          )}
        </RadioChoice>
        {refusedValue !== undefined && (
          <Check
            label="Its value isn’t a secret"
            note="For a capture that stopped because the value looks like one."
            checked={refusedValueIsNotSecret}
            onCheck={setRefusedValueIsNotSecret}
          />
        )}
      </fieldset>

      <label class="form-field">
        <span>Or reuse a saved file</span>
        <select
          class="field"
          disabled={working}
          value={kind === 'duplicate' && source !== undefined ? profiles.pathOf(source) : ''}
          onChange={(event) => {
            setPickedSource(event.currentTarget.value);
            setKind('duplicate');
          }}
        >
          <option value="" disabled>
            Duplicate a profile or definition
          </option>
          {listings.map((item) => (
            <option key={item.file} value={profiles.pathOf(item)}>
              {profiles.shownPathOf(item)}
            </option>
          ))}
        </select>
        {kind === 'duplicate' && source === undefined && (
          <span class="problem small" role="alert">
            The file you picked is no longer there. Choose another.
          </span>
        )}
      </label>
      {!isVariable && (
        <fieldset class="choices" disabled={working || fixedOwner !== undefined}>
          <legend>For repositories owned by</legend>
          {fixedOwner === undefined ? (
            <div class="segments">
              {ownerChoices.map(({ type, label }) => (
                <label key={type}>
                  <input
                    type="radio"
                    name="owner"
                    checked={owner === type}
                    onChange={() => {
                      setOwner(type);
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          ) : (
            <p class="muted small">{fixedOwner}</p>
          )}
        </fieldset>
      )}

      <ProblemNotice>{error}</ProblemNotice>
      <div class="form-actions">
        <PendingButton
          pending={working}
          class="button button-primary"
          type="submit"
          disabled={
            working ||
            problem !== undefined ||
            start === undefined ||
            (isVariable && kind === 'empty' && holdsBackNewVariable({ name: targetName, ...variable }))
          }
        >
          {kind === 'repository' ? 'Capture' : library === undefined || isVariable ? 'Create' : 'Create definition'}
        </PendingButton>
        <button
          class="button button-quiet"
          type="button"
          onClick={() => {
            router.go(library?.path ?? '/profiles', { withoutAsking: true });
          }}
        >
          Cancel
        </button>
        {working && (
          <span class="muted small" role="status">
            Creating…
          </span>
        )}
      </div>
    </form>
  );
}

export function NewProfileForm(props: NewProfileProps): JSX.Element {
  const { captureToChange } = props.profiles;
  const asked =
    captureToChange.value?.profile.definitionKind === props.definitionKind ? captureToChange.value : undefined;
  const shown = useRef(asked);
  if (asked !== undefined) {
    shown.current = asked;
  }
  useEffect(() => {
    if (asked !== undefined) {
      captureToChange.value = undefined;
    }
  }, [asked]);
  return <EmptyOrAskedForm key={shown.current?.id} {...props} asked={shown.current} />;
}
