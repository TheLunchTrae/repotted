import type { ComponentChildren, JSX } from 'preact';
import { useEffect } from 'preact/hooks';

import type { PlaceToUpdate, VariableUpdate, VariableUpdateState } from '../../app/apply/variable-update.js';
import { counted } from '../../app/counted.js';
import type { OverriddenPlace, SavedVariable, VariablePlace } from '../../app/repositories/variable-reach.js';
import { Check } from '../layout/check.js';
import { FormDialog } from '../layout/form-dialog.js';
import { Loading } from '../layout/loading.js';
import { useModal } from '../layout/shell.js';
import { valueForRow } from './variable-summary.js';

function PlaceName({ repository, environment }: VariablePlace): JSX.Element {
  return (
    <>
      <span class="mono">{repository}</span>
      {environment !== undefined && (
        <>
          's environment <strong>{environment}</strong>
        </>
      )}
    </>
  );
}

/** Three names at most, or two and how many more there are. */
function PlaceNames({ places }: { readonly places: readonly VariablePlace[] }): JSX.Element {
  const named = places.length > 3 ? places.slice(0, 2) : places;
  const items: readonly ComponentChildren[] = [
    ...named.map((place) => <PlaceName key={`${place.repository}/${place.environment ?? ''}`} {...place} />),
    ...(named.length < places.length ? [`${places.length - named.length} more`] : []),
  ];
  return (
    <>
      {new Intl.ListFormat('en')
        .formatToParts(items.map((_, index) => String(index)))
        .map(({ type, value }) => (type === 'literal' ? value : items[Number(value)]))}
    </>
  );
}

function OverriddenPlaces({ places }: { readonly places: readonly OverriddenPlace[] }): JSX.Element | null {
  const [only, ...others] = places;
  if (only === undefined) {
    return null;
  }
  return others.length === 0 ? (
    <p class="small muted">
      <PlaceNames places={places} /> gets its value from{' '}
      {only.from === undefined ? "the repository's own settings" : <strong>{only.from}</strong>}, so it stays as it is.
    </p>
  ) : (
    <p class="small muted">
      <PlaceNames places={places} /> get another value that wins over this one, so they stay as they are.
    </p>
  );
}

function noteOn({ valueOnGitHub, isAsLastApplied, problem }: PlaceToUpdate): JSX.Element | null {
  if (problem !== undefined) {
    return <span class="problem small">Can't be updated. {problem}</span>;
  }
  if (valueOnGitHub === undefined) {
    return <span class="muted small">Not on GitHub yet. Select it to add it.</span>;
  }
  return isAsLastApplied ? null : (
    <span class="problem small">GitHub has a value Repotted didn't set. Select it to replace that value.</span>
  );
}

function PlaceRow({
  place,
  newValue,
  update,
}: {
  readonly place: PlaceToUpdate;
  readonly newValue: string;
  readonly update: VariableUpdate;
}): JSX.Element {
  const { id, repository, environment, broughtBy, valueOnGitHub, problem } = place;
  return (
    <li>
      <Check
        checked={update.selected.value.has(id)}
        disabled={problem !== undefined}
        onCheck={(isSelected) => {
          update.select(id, isSelected);
        }}
        label={
          <>
            <span class="row-name mono">{repository}</span>
            <span class="muted small">
              {environment !== undefined
                ? `Environment ${environment}`
                : `Repository variable${broughtBy === undefined ? '' : `, from ${broughtBy}`}`}
            </span>
            {(problem === undefined || valueOnGitHub !== undefined) && (
              <span class="mono small">
                {valueOnGitHub !== undefined && (
                  <>
                    <span class="visually-hidden">On GitHub now: </span>
                    <span class="compare-now">{valueOnGitHub === '' ? 'Empty' : valueForRow(valueOnGitHub)}</span>
                    <span aria-hidden="true"> → </span>
                  </>
                )}
                <span class="visually-hidden">New value: </span>
                <span class="compare-wanted">{valueForRow(newValue)}</span>
              </span>
            )}
            {noteOn(place)}
          </>
        }
      />
    </li>
  );
}

function PlacesRead({
  update,
  variable: { to: newValue, overridden, unknown },
  onReview,
}: {
  readonly update: VariableUpdate;
  readonly variable: SavedVariable;
  /** Undefined where the dialog's own answer opens the review. */
  readonly onReview: (() => void) | undefined;
}): JSX.Element {
  const toUpdate = update.placesToUpdate.value;
  const upToDate = update.placesUpToDate.value;
  const needingReview = update.placesNeedingReview.value;
  return (
    <>
      {toUpdate.length > 0 && (
        <>
          <p id="variable-update-places">The new value is saved. This is where it goes on GitHub:</p>
          <ul class="rows check-list variable-update-places" role="list" aria-labelledby="variable-update-places">
            {toUpdate.map((place) => (
              <PlaceRow key={place.id} place={place} newValue={newValue} update={update} />
            ))}
          </ul>
        </>
      )}
      {upToDate.length > 0 && (
        <p class="small muted">
          <PlaceNames places={upToDate} /> already {upToDate.length === 1 ? 'has' : 'have'} the new value on GitHub.
        </p>
      )}
      <OverriddenPlaces places={overridden} />
      {unknown.length > 0 && (
        <p class="small muted">
          <PlaceNames places={unknown.map((repository) => ({ repository, environment: undefined }))} />{' '}
          {unknown.length === 1 ? 'uses' : 'use'} something that is missing or can't be read, so Repotted can't tell
          which value {unknown.length === 1 ? 'it gets' : 'they get'}.
        </p>
      )}
      {needingReview.length > 0 && (
        <div class="variable-update-review">
          <p class="small muted">
            <PlaceNames places={needingReview} />{' '}
            {needingReview.length === 1 ? "isn't on GitHub yet, so it needs" : "aren't on GitHub yet, so they need"} a
            review.
          </p>
          {onReview !== undefined && (
            <button class="button button-small" type="button" onClick={onReview}>
              Review apply
            </button>
          )}
        </div>
      )}
      {toUpdate.some((place) => place.problem === undefined) && (
        <p class="small muted">Only this variable is written. Every other setting stays as it is.</p>
      )}
    </>
  );
}

function UpdateQuestion({
  state,
  update,
  onReview,
}: {
  readonly state: VariableUpdateState;
  readonly update: VariableUpdate;
  readonly onReview: (repositories: readonly string[]) => void;
}): JSX.Element {
  const dialog = useModal();
  const { name } = state.variable;
  const isReading = state.kind === 'reading';
  const canUpdate = update.placesToUpdate.value.some((place) => place.problem === undefined);
  const needingReview = update.placesNeedingReview.value;
  const selected = update.repositoriesSelected.value;
  const repositories = selected === 0 ? 'repositories' : counted(selected, 'repository', 'repositories');
  useEffect(() => {
    if (!isReading && canUpdate) {
      dialog.current?.querySelector<HTMLInputElement>('input:enabled')?.focus();
    }
  }, [dialog, isReading, canUpdate]);
  const review = (): void => {
    onReview([...new Set(needingReview.map(({ repository }) => repository))]);
  };
  return (
    <FormDialog
      dialog={dialog}
      heading={
        isReading || canUpdate ? `Update ${name}${selected === 0 ? '' : ` in ${repositories}`}?` : `${name} is saved`
      }
      startsOn="cancel"
      cancelLabel={isReading || canUpdate || needingReview.length > 0 ? 'Not now' : 'Close'}
      submitLabel={
        isReading || canUpdate ? `Update ${repositories}` : needingReview.length > 0 ? 'Review apply' : undefined
      }
      submitDisabled={isReading || (canUpdate && selected === 0)}
      problem={state.kind === 'read' ? state.problem : undefined}
      onSubmit={() => {
        if (canUpdate) {
          update.update();
        } else {
          review();
        }
      }}
      onClose={() => {
        update.close();
      }}
    >
      <p class="visually-hidden" role="status">
        {!isReading && !canUpdate && state.problem === undefined && 'Nothing can be updated from here.'}
      </p>
      {isReading ? (
        <Loading>Reading its values from GitHub…</Loading>
      ) : (
        <PlacesRead
          update={update}
          variable={state.variable}
          onReview={
            canUpdate
              ? () => {
                  dialog.current?.close();
                  review();
                }
              : undefined
          }
        />
      )}
    </FormDialog>
  );
}

/** Asks once after a shared variable's new value is saved, and writes that variable alone where it is selected. */
export function VariableUpdateDialog({
  update,
  onReview,
}: {
  readonly update: VariableUpdate;
  readonly onReview: (repositories: readonly string[]) => void;
}): JSX.Element | null {
  const state = update.state.value;
  return state === undefined ? null : <UpdateQuestion state={state} update={update} onReview={onReview} />;
}
