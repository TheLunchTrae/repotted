import type { ProfileReferences } from '@repotted/core';
import type { ComponentChildren, JSX } from 'preact';

import type { Router } from '../../app/navigation/router.js';
import { entryOverLinkedOne } from '../../app/profile-editor/entry-edits.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { isSameVariable } from '../../app/profile-editor/variables.js';
import { definitionTypes, reusableNoun } from '../../app/profiles/definition-types.js';
import type { ProfileListing, Profiles } from '../../app/profiles/profiles.js';
import { rulesetTypeLabel } from '../../app/profiles/ruleset-types.js';
import { dirname, relative, resolve } from '../../engine/path.js';
import { Link } from '../layout/link.js';
import { run } from '../layout/run.js';
import { RulesetTypePill } from './ruleset-type.js';
import { VariableSummary } from './variable-summary.js';

export interface SharedDefinitions {
  readonly profiles: Profiles;
  readonly router: Router;
}

type Section = keyof ProfileReferences;
type Library = (typeof definitionTypes)[number];

function libraryOfSection(section: string): Library | undefined {
  return definitionTypes.find((item) => item.section === section);
}

export function definitionAddress(profiles: Profiles, listing: ProfileListing): string {
  const library = definitionTypes.find(({ kind }) => kind === listing.kind);
  return `${library?.path ?? '/profiles'}?definition=${encodeURIComponent(profiles.pathOf(listing))}`;
}

/** Offers what isn't named yet, leaving out a variable whose name another one already gives. */
export function SharedDefinitionPicker({
  section,
  profiles,
  folder,
  named,
  onPick,
}: {
  readonly section: Section;
  readonly profiles: Profiles;
  /** What the references are relative to. */
  readonly folder: string;
  readonly named: readonly string[];
  readonly onPick: (definition: ProfileListing, reference: string) => void;
}): JSX.Element | null {
  const library = libraryOfSection(section);
  if (library === undefined) {
    return null;
  }
  const noun = reusableNoun(library);
  const inLibrary = profiles.definitions.value.filter((definition) => definition.kind === library.kind);
  const isNamed = (definition: ProfileListing): boolean =>
    named.some((name) => resolve(folder, name) === definition.file);
  const namesOfVariables = inLibrary.filter(isNamed).map((definition) => definition.variable?.name);
  const offered = inLibrary.filter(
    (definition) =>
      definition.problem === null &&
      profiles.backgroundChanges.changeTo(definition.file) === undefined &&
      !isNamed(definition) &&
      !namesOfVariables.some((name) => isSameVariable(name, definition.variable?.name)),
  );
  return (
    <>
      <label class="form-field">
        <span class="visually-hidden">Use a {noun}</span>
        <select
          class="field"
          value=""
          onChange={(event) => {
            const reference = event.currentTarget.value;
            const definition = offered.find(({ file }) => relative(folder, file) === reference);
            if (definition !== undefined) {
              onPick(definition, reference);
            }
          }}
        >
          <option value="">
            {library.kind === 'variable'
              ? `Use a ${noun}…`
              : `Select ${library.kind === 'ruleset' ? 'a' : 'an'} ${library.kind === 'actions-policy' ? library.label : library.label.toLowerCase()}…`}
          </option>
          {offered.map((definition) => (
            <option key={definition.file} value={relative(folder, definition.file)}>
              {profiles.shownPathOf(definition)}
              {definition.ruleset_target !== undefined && ` (${rulesetTypeLabel(definition.ruleset_target)})`}
            </option>
          ))}
        </select>
      </label>
      {inLibrary.length === 0 && (
        <p class="muted small">
          No {noun} is available yet.{' '}
          {library.kind === 'variable'
            ? 'Create one on the Variables page.'
            : `Use New ${library.label.toLowerCase()} and choose Also save as a ${noun}.`}
        </p>
      )}
    </>
  );
}

function LinkedDefinition({
  reference,
  definition,
  library,
  profiles,
  router,
  note,
  onRemove,
}: {
  readonly reference: string;
  /** Undefined for a file that isn't in the library. */
  readonly definition: ProfileListing | undefined;
  readonly library: Library;
  readonly profiles: Profiles;
  readonly router: Router;
  readonly note: ComponentChildren;
  readonly onRemove: () => void;
}): JSX.Element {
  const name = definition === undefined ? reference : profiles.shownPathOf(definition);
  return (
    <div class="shared-definition-row">
      <span>
        {library.kind === 'variable' ? (
          <VariableSummary name={name} value={definition?.variable?.value ?? ''} struck={note !== undefined} />
        ) : (
          <strong>{name}</strong>
        )}
        {definition?.kind === 'ruleset' && <RulesetTypePill target={definition.ruleset_target} />}
        <span class="pill">Linked</span>
      </span>
      {definition !== undefined && (
        <Link class="link" router={router} to={definitionAddress(profiles, definition)}>
          Edit shared definition
        </Link>
      )}
      <button
        class="button button-quiet button-small"
        type="button"
        aria-label={`Remove ${definition?.name ?? reference} reference`}
        onClick={onRemove}
      >
        Remove
      </button>
      {note !== undefined && <p class="shared-definition-note muted small">{note}</p>}
    </div>
  );
}

interface SharedDefinitionProps extends SharedDefinitions {
  readonly section: string;
  readonly editor: ProfileEditor;
}

/** Links definitions to the editor's file, or for one apply's edits, copies a variable's value into them. */
export function SharedDefinition({ section, profiles, editor, router }: SharedDefinitionProps): JSX.Element | null {
  const library = libraryOfSection(section);
  const offers = editor.sharedDefinitions;
  if (
    library === undefined ||
    offers === undefined ||
    editor.definitionSection.value !== undefined ||
    (offers !== 'link every kind' && library.kind !== 'variable')
  ) {
    return null;
  }
  const copies = offers === 'copy variables';
  const kind = library.section;
  const noun = reusableNoun(library);
  const folder = dirname(editor.file);
  const references = editor.references.value;
  const named = copies ? [] : (references[kind] ?? []);
  const change = (names: readonly string[]): void => {
    const { [kind]: _removed, ...others } = references;
    run(editor.setReferences(names.length === 0 ? others : { ...others, [kind]: [...names] }));
  };
  const variablesHere = editor.entries.value.variables
    .map(entryOverLinkedOne)
    .filter((variable) => variable !== undefined);
  return (
    <fieldset
      class="shared-definition-group"
      disabled={editor.saving.value || editor.entryListMissingPermissions.value[kind].length > 0}
    >
      <legend>Use a {noun}</legend>
      <p class="muted small">
        {copies
          ? 'This apply takes the value the variable has now.'
          : library.kind === 'variable'
            ? `Linked variables take their value from the library. A value typed in ${editor.placeInProse} is used instead of a linked one of the same name.`
            : 'Linked definitions stay up to date with their library. Entries in this profile can override linked definitions by name.'}
      </p>
      {named.map((name) => {
        const definition = profiles.definitions.value.find(
          (item) => item.kind === library.kind && item.file === resolve(folder, name),
        );
        const variableHere = variablesHere.find((variable) =>
          isSameVariable(variable['name'], definition?.variable?.name),
        );
        return (
          <LinkedDefinition
            key={name}
            reference={name}
            definition={definition}
            library={library}
            profiles={profiles}
            router={router}
            note={
              variableHere === undefined
                ? undefined
                : variableHere['absent'] === true
                  ? `The variable is deleted from the repository instead, as set in ${editor.placeInProse}.`
                  : `The value typed in ${editor.placeInProse} is used instead.`
            }
            onRemove={() => {
              change(named.filter((item) => item !== name));
            }}
          />
        );
      })}
      <SharedDefinitionPicker
        section={kind}
        profiles={profiles}
        folder={folder}
        named={named}
        onPick={(definition, reference) => {
          if (!copies) {
            change([...named, reference]);
          } else if (definition.variable !== undefined) {
            run(editor.copySharedVariable(definition.variable));
          }
        }}
      />
    </fieldset>
  );
}
