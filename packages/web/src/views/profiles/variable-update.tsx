import type { ComponentChildren, JSX } from 'preact';

import type { PlaceToUpdate, VariableUpdate, VariableUpdateState } from '../../app/apply/variable-update.js';
import { counted } from '../../app/counted.js';
import { hiddenInWords } from '../../app/repositories/apply-after-save.js';
import type { OverriddenPlace, SavedVariable, VariablePlace } from '../../app/repositories/variable-reach.js';
import { Check } from '../layout/check.js';
import { FormDialog } from '../layout/form-dialog.js';
import { Loading } from '../layout/loading.js';
import { useNotifications } from '../layout/notifications.js';
import { useModal } from '../layout/shell.js';
import { differOnlyPastRow, mostCharactersInRow, valueForRow } from './variable-summary.js';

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
  if (others.length > 0) {
    return (
      <p class="small muted">
        Something else wins over this variable in <PlaceNames places={places} />, so they stay as they are.
      </p>
    );
  }
  const winner = only.from === undefined ? "the repository's own settings" : <strong>{only.from}</strong>;
  return (
    <p class="small muted">
      <PlaceNames places={places} />{' '}
      {only.effect === 'gives-another-value' ? (
        <>gets its value from {winner}</>
      ) : (
        <>
          doesn't get this variable, which is {only.effect === 'removes-variable' ? 'removed' : 'left out'} by {winner}
        </>
      )}
      , so it stays as it is.
    </p>
  );
}

function noteOn({ valueOnGitHub, hasEarlierValue, problem }: PlaceToUpdate): JSX.Element | null {
  if (problem !== undefined) {
    return <span class="problem small">Can't be updated. {problem}</span>;
  }
  if (valueOnGitHub === undefined) {
    return <span class="muted small">Not on GitHub yet. Select it to add it.</span>;
  }
  return hasEarlierValue ? null : (
    <span class="problem small">
      GitHub has a different value than before this save. Select it to replace that value.
    </span>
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
            {valueOnGitHub !== undefined && differOnlyPastRow(valueOnGitHub, newValue) && (
              <span class="muted small">
                Both start with the same {mostCharactersInRow} characters, and differ after those.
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
  variable: { to: newValue, overridden, unknown, hiddenRepositories },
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
  const hasSelected = update.repositoriesSelected.value > 0;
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
      {hiddenRepositories > 0 && <p class="small muted">{hiddenInWords(hiddenRepositories, true)}</p>}
      {needingReview.length > 0 && (
        <div class="variable-update-review">
          <p class="small muted">
            <PlaceNames places={needingReview} />{' '}
            {needingReview.length === 1 ? "isn't on GitHub yet, so it needs" : "aren't on GitHub yet, so they need"} a
            review.
            {onReview !== undefined &&
              hasSelected &&
              " Review apply closes this question, and the selected rows aren't updated."}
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
  const notifications = useNotifications();
  const { name } = state.variable;
  const isReading = state.kind !== 'read';
  const canUpdate = update.placesToUpdate.value.some((place) => place.problem === undefined);
  const needingReview = update.placesNeedingReview.value;
  const selected = update.repositoriesSelected.value;
  const repositories = selected === 0 ? 'repositories' : counted(selected, 'repository', 'repositories');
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
        {!isReading &&
          state.problem === undefined &&
          (canUpdate
            ? 'The values on GitHub are read. Choose where to write the new one.'
            : 'Nothing can be updated from here.')}
      </p>
      {isReading ? (
        <Loading>
          {state.kind === 'waiting'
            ? 'Waiting for earlier applies to these repositories to finish…'
            : 'Reading its values from GitHub…'}
        </Loading>
      ) : (
        <PlacesRead
          update={update}
          variable={state.variable}
          onReview={
            canUpdate
              ? () => {
                  dialog.current?.close();
                  if (selected > 0) {
                    notifications?.show({
                      message: `${name} wasn't updated in ${repositories}.`,
                      detail: 'Leaving for the review wrote nothing to GitHub.',
                    });
                  }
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
