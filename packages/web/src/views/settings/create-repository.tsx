import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { ConfigCreation, CreationProblem } from '../../app/profiles/config-creation.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import { useProfileConfirmation } from '../layout/notifications.js';
import { PendingButton } from '../layout/pending-button.js';
import { ProblemNotice } from '../layout/problem-notice.js';
import { run } from '../layout/run.js';
import { RadioChoice } from '../profiles/radio-choice.js';
import { AddProfilesChoice } from './add-profiles-choice.js';

interface CreateRepositoryFormProps {
  readonly creation: ConfigCreation;
  readonly login: string;
  readonly profiles: Profiles;
  readonly onUseExisting: (repository: string) => void;
  readonly onClose: () => void;
  readonly onConnected: (repository: string) => void;
}

function asSentence(message: string): string {
  return /[.!?]$/u.test(message) ? message : `${message}.`;
}

function InstallationLink(): JSX.Element {
  return (
    <a href={repottedAppInstallUrl} target="_blank" rel="noreferrer">
      Check the installation on GitHub
    </a>
  );
}

function ProblemOfCreating({
  problem,
  onUseExisting,
}: {
  readonly problem: CreationProblem;
  readonly onUseExisting: (repository: string) => void;
}): JSX.Element {
  if (problem.kind === 'name taken') {
    return (
      <div class="notice notice-problem" role="alert">
        <p>
          {problem.maybeByLastTry ? (
            <>
              <span class="mono">{problem.repository}</span> is there. Your last try may have created it: if so, keep
              your profiles in it. If you already had it, you can choose another name.
            </>
          ) : (
            <>
              You already have a repository named <span class="mono">{problem.repository}</span>, so nothing was
              created. Choose another name, or keep your profiles in that one.
            </>
          )}
        </p>
        <div class="notice-actions">
          <button
            class="button button-quiet"
            type="button"
            onClick={() => {
              onUseExisting(problem.repository);
            }}
          >
            Use that repository…
          </button>
        </div>
      </div>
    );
  }
  return (
    <ProblemNotice>
      {problem.kind === 'failed' ? (
        problem.message
      ) : (
        <>
          Nothing was created: GitHub didn't let the Repotted App create a repository in your account ({problem.message}
          ). The App has to be installed on your own account, with every permission it asks for accepted.{' '}
          <InstallationLink />, then try again.
        </>
      )}
    </ProblemNotice>
  );
}

export function CreateRepositoryForm({
  creation,
  login,
  profiles,
  onUseExisting,
  onClose,
  onConnected,
}: CreateRepositoryFormProps): JSX.Element {
  const confirm = useProfileConfirmation(profiles);
  const { name, visibility, addProfiles } = creation.asked.value;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened the form had the keyboard, and is gone.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const count = profiles.listings.value.length;
  const working = creation.working.value;
  const created = creation.created.value;
  const problem = creation.problem.value;

  const submit = async (): Promise<void> => {
    const repository = await creation.create();
    if (repository !== undefined) {
      confirm('Config repository created.');
      onConnected(repository);
    }
  };

  return (
    <form
      class="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(submit());
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        Create a repository for your profiles
      </h2>
      {created === undefined ? (
        <>
          <p class="muted">
            Repotted creates it in your own GitHub account and keeps your profiles there, so they follow you to any
            browser and keep their history.
          </p>
          <label class="form-field">
            <span>Name</span>
            <input
              class="field mono"
              required
              maxLength={100}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              value={name}
              disabled={working !== undefined}
              onInput={(event) => {
                creation.ask({ name: event.currentTarget.value });
              }}
            />
            <span class="muted small">
              It will be{' '}
              <span class="mono">
                {login}/{name.trim()}
              </span>
              .
            </span>
          </label>
          <fieldset class="choices" disabled={working !== undefined}>
            <legend>Who can see it</legend>
            <RadioChoice
              name="new-repository-visibility"
              title="Private"
              help="Only you and the people you invite. On GitHub's free plan, a private repository can't have the rulesets that protect its branch."
              checked={visibility === 'private'}
              onPick={() => {
                creation.ask({ visibility: 'private' });
              }}
            />
            <RadioChoice
              name="new-repository-visibility"
              title="Public"
              help="Anyone can read everything in it, the names of your secrets included."
              checked={visibility === 'public'}
              onPick={() => {
                creation.ask({ visibility: 'public' });
              }}
            />
          </fieldset>
          {count > 0 && (
            <AddProfilesChoice
              source={profiles.source.value}
              count={count}
              checked={addProfiles}
              disabled={working !== undefined}
              onChange={(checked) => {
                creation.ask({ addProfiles: checked });
              }}
            />
          )}
          <p class="muted small">
            Repository folders, hidden repositories, and assigned profiles don't come along: they stay where your
            profiles are now.
          </p>
          {problem !== undefined && <ProblemOfCreating problem={problem} onUseExisting={onUseExisting} />}
        </>
      ) : (
        <>
          <p>
            <a class="mono" href={`https://github.com/${created.repository}`} target="_blank" rel="noreferrer">
              {created.repository}
            </a>{' '}
            is created and {created.visibility}.
          </p>
          {problem?.kind === 'failed' && (
            <ProblemNotice>Your profiles aren't kept there yet: {asSentence(problem.message)}</ProblemNotice>
          )}
        </>
      )}
      <div class="form-actions">
        <PendingButton pending={working !== undefined} class="button button-primary" type="submit">
          {created === undefined ? `Create ${visibility} repository` : 'Try again'}
        </PendingButton>
        <button
          class="button button-quiet"
          type="button"
          disabled={working !== undefined}
          onClick={() => {
            creation.forget();
            onClose();
          }}
        >
          {created === undefined ? 'Cancel' : 'Not now'}
        </button>
        {working !== undefined && (
          <span class="muted small" role="status">
            {working === 'creating' ? 'Creating the repository…' : 'Syncing with GitHub…'}
          </span>
        )}
      </div>
    </form>
  );
}
