import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { Router } from '../../app/navigation/router.js';
import type { definitionTypes } from '../../app/profiles/definition-types.js';
import { nounsOf } from '../../app/profiles/profile-folders.js';
import type { Profiles } from '../../app/profiles/profiles.js';
import type { ApplyAfterSave } from '../../app/repositories/apply-after-save.js';
import type { Repositories } from '../../app/repositories/repositories.js';
import { resolve } from '../../engine/path.js';
import { Link } from '../layout/link.js';
import { definitionsLoadingText, loadingTexts } from '../layout/loading-lines.js';
import { LoadingLine, LoadingList } from '../layout/loading.js';
import { run } from '../layout/run.js';
import { BackToList, focusBackToList } from './back-to-list.js';
import { FolderDialogs, FolderedList, SelectedPanel, shownIn, useFolderFocus } from './folders.js';
import { ImportButton, ImportPage } from './import.js';
import { NewProfileForm } from './new-profile.js';
import { Banners, CapturesUnderWay, ChangingPill, DeleteProfiles, Profile, type ProfilesDialog } from './profiles.js';
import { useRelocations } from './relocations.js';
import { RulesetTypeFilter, RulesetTypePill } from './ruleset-type.js';

export function DefinitionsPage({
  library,
  profiles,
  repositories,
  applyAfterSave,
  router,
}: {
  readonly library: (typeof definitionTypes)[number];
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly applyAfterSave: ApplyAfterSave;
  readonly router: Router;
}): JSX.Element {
  const { kind } = library;
  const query = new URLSearchParams(router.search.value);
  const named = query.get('definition');
  const creating = query.has('new');
  const importing = query.has('import');
  const definitions = profiles.definitions.value.filter((listing) => listing.kind === kind);
  const batch = profiles.batch.value.filter((listing) => listing.kind === kind);
  const [dialog, setDialog] = useState<ProfilesDialog | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusFolder = useFolderFocus(heading);
  const tree = profiles.libraryTree(kind);
  const shown = shownIn(tree);
  const everyShownSelected = profiles.everySelected(shown);
  const { noun, nouns } = nounsOf(kind);
  const listingsOnPage = profiles.listingsOnPage(kind);
  const total = listingsOnPage.length;
  const rulesetTypeShown = kind === 'ruleset' ? profiles.rulesetTypeShown.value : undefined;
  const nothingToList = total === 0 && profiles.foldersIn(kind).length === 0;
  const busy = profiles.profileWorkUnderWay.value;
  const readFailed = profiles.listingError.value !== undefined || profiles.sync.value.status === 'failed';
  const listing = definitions.find((item) => item.file === resolve(profiles.folder.value, named ?? ''));
  useEffect(() => {
    if (listing !== undefined) {
      run(profiles.select(listing));
    }
  }, [profiles, listing?.file]);
  // The list, and a definition, the new form or an import opened from it, are different screens.
  const showing = importing ? '?import' : creating ? '?new' : named;
  const previous = useRef(showing);
  useRelocations(profiles, (pathNow) => {
    const now = named === null ? null : pathNow(named);
    if (now === undefined) {
      router.go(library.path);
    } else if (now !== null) {
      // The same definition at its new address leaves the keyboard where it is.
      previous.current = now;
      router.query(`?definition=${encodeURIComponent(now)}`, 'replace');
    }
  });
  useEffect(() => {
    const left = previous.current;
    previous.current = showing;
    if (left === showing) {
      return;
    }
    if (showing !== null) {
      focusBackToList();
      return;
    }
    // Back on the list, the keyboard goes to the row that was open, or to New after its form, or else to the heading.
    const openedBy = left === '?new' ? left : `?definition=${encodeURIComponent(left ?? '')}`;
    const link = document.querySelector<HTMLElement>(`.page a[href="${CSS.escape(`${library.path}${openedBy}`)}"]`);
    if (link === null) {
      scrollTo(0, 0);
    }
    (link ?? heading.current)?.focus();
  }, [showing]);
  const users = listing === undefined ? [] : profiles.dependents(listing);
  const assignments = listing === undefined ? [] : profiles.repositoriesUsing(listing);
  return (
    <div class={`page${!creating && !importing && named === null && batch.length > 0 ? ' page-with-panel' : ''}`}>
      {importing ? (
        <div class="profiles-open">
          <div class="profiles-open-top">
            <Banners profiles={profiles} />
          </div>
          <ImportPage key={kind} profiles={profiles} router={router} kind={kind} />
        </div>
      ) : creating ? (
        <div class="profiles-open">
          <div class="profiles-open-top">
            <BackToList router={router} library={library} />
            <Banners profiles={profiles} />
          </div>
          <NewProfileForm
            key={kind}
            profiles={profiles}
            repositories={repositories}
            router={router}
            definitionKind={kind}
          />
        </div>
      ) : listing !== undefined ? (
        <div class="page-body">
          <p>
            <BackToList router={router} library={library} />
          </p>
          <Banners profiles={profiles} />
          <div class="definition-layout">
            {profiles.selected.value?.file === listing.file && (
              <Profile
                key={listing.file}
                listing={listing}
                profiles={profiles}
                applyAfterSave={applyAfterSave}
                router={router}
                onLeave={() => {
                  // Only from the definition's own address: a save that ends after the page was left leaves it be.
                  if (
                    router.path.peek() === library.path &&
                    new URLSearchParams(router.search.peek()).get('definition') === named
                  ) {
                    router.go(library.path);
                  }
                }}
              />
            )}
            <aside class="definition-users">
              <span class="pill">Shared definition</span>
              <h2>
                Used by {users.length} {users.length === 1 ? 'profile' : 'profiles'}
              </h2>
              <ul>
                {users.map((profile) => (
                  <li key={profile.file}>
                    <button
                      class="link"
                      type="button"
                      onClick={() => {
                        run(profiles.select(profile));
                        router.go('/profiles');
                      }}
                    >
                      {profile.name}
                    </button>
                  </li>
                ))}
              </ul>
              {assignments.length > 0 && (
                <>
                  <h2>Assigned repositories</h2>
                  <ul class="mono">
                    {assignments.map((repository) => (
                      <li key={repository}>{repository}</li>
                    ))}
                  </ul>
                </>
              )}
              <p class="muted small">
                Saving updates linked profiles. Repository changes are reviewed and applied separately.
              </p>
              {users.length > 0 ? (
                <p class="muted small">Remove its references before deleting this definition.</p>
              ) : (
                profiles.unsaved.value.has(listing.file) && (
                  <p class="muted small">Save or reset its changes before deleting this definition.</p>
                )
              )}
            </aside>
          </div>
        </div>
      ) : named !== null ? (
        <div class="page-body">
          <BackToList router={router} library={library} />
          <Banners profiles={profiles} />
          <p role={busy ? 'status' : 'alert'}>
            {busy ? (
              <LoadingLine {...loadingTexts.definition} />
            ) : (
              'This definition is not in this library. Check where your profiles are kept in Settings.'
            )}
          </p>
        </div>
      ) : (
        <section class="page-body">
          <div class="page-heading">
            <div>
              <h1 ref={heading} tabIndex={-1}>
                {library.title}
              </h1>
              <p class="muted">
                {kind === 'actions-policy'
                  ? 'Control workflow execution with named policies. Reuse each policy across profiles.'
                  : 'Create a definition once and use it across profiles.'}
              </p>
            </div>
            <div class="page-actions">
              <ImportButton profiles={profiles} router={router} kind={kind} />
              <Link class="button button-primary" router={router} to={`${library.path}?new`}>
                New {noun}
              </Link>
            </div>
          </div>
          <Banners profiles={profiles} />
          <CapturesUnderWay profiles={profiles} kind={kind} />
          {profiles.hasList.value && !nothingToList && (
            <div class="toolbar">
              {kind === 'ruleset' && (
                <RulesetTypeFilter
                  rulesets={listingsOnPage}
                  shownType={rulesetTypeShown}
                  onChange={(type) => {
                    profiles.rulesetTypeShown.value = type;
                  }}
                />
              )}
              <span class="muted" role="status">
                {tree.count < total
                  ? `${tree.count} of ${total} ${nouns}`
                  : total === 1
                    ? `1 ${noun}`
                    : `${total} ${nouns}`}
              </span>
              {shown.length > 0 && (
                <button
                  class="button button-quiet"
                  type="button"
                  onClick={() => {
                    profiles.selectForBatch(shown, !everyShownSelected);
                  }}
                >
                  {everyShownSelected ? 'Deselect all' : 'Select all'}
                </button>
              )}
              <button
                class="button button-quiet"
                type="button"
                onClick={() => {
                  setDialog({ kind: 'new-folder', library: kind, listings: batch });
                }}
              >
                New folder
              </button>
            </div>
          )}
          {profiles.hasList.value && !nothingToList && rulesetTypeShown !== undefined && tree.count === 0 && (
            <div class="empty">
              <h2>No rulesets found</h2>
              <p>No ruleset matches this filter.</p>
              <button
                class="button"
                type="button"
                onClick={() => {
                  profiles.rulesetTypeShown.value = undefined;
                  requestAnimationFrame(() => {
                    document.querySelector<HTMLElement>('.ruleset-type-filter input:checked')?.focus();
                  });
                }}
              >
                Clear filter
              </button>
            </div>
          )}
          {profiles.hasList.value && (
            <FolderedList
              tree={tree}
              library={kind}
              profiles={profiles}
              searching={false}
              onDialog={setDialog}
              row={(definition) => {
                const count = profiles.dependents(definition).length;
                return (
                  <li key={definition.file} class="selectable-row">
                    <input
                      class="select-box"
                      type="checkbox"
                      aria-label={`Select ${profiles.shownPathOf(definition)}`}
                      checked={profiles.isInBatch(definition)}
                      disabled={profiles.backgroundChanges.changeTo(definition.file) !== undefined}
                      onChange={(event) => profiles.selectForBatch([definition], event.currentTarget.checked)}
                    />
                    <Link
                      class="row profile-row"
                      router={router}
                      to={`${library.path}?definition=${encodeURIComponent(profiles.pathOf(definition))}`}
                    >
                      <span class="row-name">{definition.name}</span>
                      <ChangingPill change={profiles.backgroundChanges.changeTo(definition.file)} />
                      {profiles.unsaved.value.has(definition.file) && <span class="pill pill-drift">Not saved</span>}
                      {definition.problem !== null && <span class="pill pill-drift">Needs repair</span>}
                      {kind === 'ruleset' && <RulesetTypePill target={definition.ruleset_target} />}
                      <span class="profile-row-details definition-row-users muted small">
                        Used by {count} {count === 1 ? 'profile' : 'profiles'}
                      </span>
                    </Link>
                  </li>
                );
              }}
            />
          )}
          {nothingToList &&
            (busy || !readFailed) &&
            (busy || !profiles.listed.value ? (
              <LoadingList>
                <LoadingLine {...definitionsLoadingText(nouns)} />
              </LoadingList>
            ) : (
              <p class="muted">
                No {library.title.toLowerCase()} yet. Create one, then add it when creating or editing a profile.
              </p>
            ))}
        </section>
      )}
      {!creating && !importing && named === null && batch.length > 0 && (
        <SelectedPanel
          key={kind}
          library={kind}
          profiles={profiles}
          selection={batch}
          onNewFolder={() => {
            setDialog({ kind: 'new-folder', library: kind, listings: batch });
          }}
          onDelete={() => {
            setDialog({ kind: 'delete', listings: batch });
          }}
          onMoved={focusFolder}
          onDeselectAll={() => {
            profiles.selectForBatch(batch, false);
            heading.current?.focus();
          }}
        />
      )}
      {dialog?.kind === 'delete' ? (
        <DeleteProfiles
          listings={dialog.listings}
          profiles={profiles}
          onClose={(deleted) => {
            setDialog(undefined);
            if (deleted) {
              focusFolder(undefined);
            }
          }}
        />
      ) : (
        dialog !== undefined && (
          <FolderDialogs
            profiles={profiles}
            dialog={dialog}
            focusFolder={focusFolder}
            onClose={() => {
              setDialog(undefined);
            }}
          />
        )
      )}
    </div>
  );
}
