import {
  type BundledChoice,
  type BundledDefinition,
  declaredReferences,
  getIn,
  isDeepEqual,
  isRecord,
  type ProfileImport,
  type Variable,
  withBundledInside,
  withRewrittenReferences,
} from '@repotted/core';
import { parse } from 'yaml';

import { readFile, rm } from '../../engine/files.js';
import { basename, dirname, join, relative, resolve } from '../../engine/path.js';
import { libraryFolder } from './definition-types.js';
import { entriesIn, profilePaths, writeFileMakingFolder } from './profile-files.js';
import { isInFolder } from './profile-folders.js';
import { profileNameProblem } from './profile-name.js';

export interface ImportedDefinition {
  readonly bundled: BundledDefinition;
  /** The name it is saved under in its library. */
  readonly name: string;
  /** Where it goes in the profiles folder. */
  readonly file: string;
  /**
   * `new` is written on save; `same` is a definition of that name already
   * there with the same settings, which the profile uses instead; `taken` is
   * one with other settings, so the import needs another name.
   */
  readonly state: 'new' | 'same' | 'taken';
}

/**
 * An import laid out under the staging folder as it will be in the profiles
 * folder, so its editor resolves it as saved. Nothing is in the profiles
 * folder until `saveStagedImport`.
 */
export interface StagedImport {
  readonly folder: string;
  readonly staging: string;
  /** What the references in the imported file and the definitions it carries are relative to. */
  readonly importedInto: string;
  /** The staged profile or definition, which the editor opens. */
  readonly file: string;
  readonly definitions: readonly ImportedDefinition[];
}

/**
 * Rewrites the file's `references`, written from `from`, so they name the
 * same files written from `to`, after `move` maps each.
 */
function reRooted(text: string, from: string, to: string, move: (target: string) => string): string {
  return declaredReferences(text).length === 0
    ? text
    : withRewrittenReferences(text, (named) => relative(to, move(resolve(from, named))));
}

/** The library's definitions of that name, in any case, with those in none of its folders first. */
export async function definitionsNamed(library: string, name: string): Promise<string[]> {
  const paths = (await entriesIn(library)).length === 0 ? [] : await profilePaths(library);
  return paths
    .filter(
      (path) =>
        basename(path)
          .replace(/\.ya?ml$/iu, '')
          .toLowerCase() === name.toLowerCase(),
    )
    .toSorted((left, right) => Number(left.includes('/')) - Number(right.includes('/')))
    .map((path) => join(library, path));
}

function parsedIfValid(text: string): unknown {
  try {
    return parse(text);
  } catch {
    return undefined;
  }
}

/** `textAt` gives the definition as it would be written at a path, which its references depend on. */
async function placed(
  folder: string,
  bundled: BundledDefinition,
  name: string,
  textAt: (file: string) => string,
): Promise<ImportedDefinition> {
  const library = join(folder, libraryFolder(bundled.kind));
  const trimmed = name.trim();
  const existing = await definitionsNamed(library, trimmed);
  for (const file of existing) {
    if (isDeepEqual(parsedIfValid(await readFile(file, 'utf8')), parse(textAt(file)))) {
      return { bundled, name: trimmed, file, state: 'same' };
    }
  }
  const inTheWay = existing.find((file) => dirname(file) === library);
  return inTheWay === undefined
    ? { bundled, name: trimmed, file: join(library, `${trimmed}.yaml`), state: 'new' }
    : { bundled, name: trimmed, file: inTheWay, state: 'taken' };
}

/** A definition that references others is compared with what is there once those have their places. */
async function placedTogether(
  folder: string,
  importedInto: string,
  definitions: readonly Pick<ImportedDefinition, 'bundled' | 'name'>[],
): Promise<ImportedDefinition[]> {
  const referencesOthers = ({ bundled }: Pick<ImportedDefinition, 'bundled'>): boolean =>
    declaredReferences(bundled.text).length > 0;
  const places = new Map<string, string>();
  const placedByReference = new Map<string, ImportedDefinition>();
  for (const { bundled, name } of [
    ...definitions.filter((item) => !referencesOthers(item)),
    ...definitions.filter(referencesOthers),
  ]) {
    const definition = await placed(folder, bundled, name, (file) =>
      reRooted(bundled.text, importedInto, dirname(file), (target) => places.get(target) ?? target),
    );
    places.set(resolve(importedInto, bundled.reference), definition.file);
    placedByReference.set(bundled.reference, definition);
  }
  return definitions.flatMap(({ bundled }) => placedByReference.get(bundled.reference) ?? []);
}

/**
 * Where each carried definition would be saved, by its reference's name or
 * the one `names` gives it. `importedInto` is the folder the import goes to.
 */
export async function placeBundledDefinitions(
  folder: string,
  importedInto: string,
  imported: ProfileImport,
  names: Readonly<Record<string, string>> = {},
): Promise<ImportedDefinition[]> {
  const named = imported.bundled.map((bundled) => ({
    bundled,
    name: Object.hasOwn(names, bundled.reference) ? (names[bundled.reference] ?? bundled.name) : bundled.name,
  }));
  for (const { name } of named) {
    const problem = profileNameProblem(name, 'reusable definition');
    if (problem !== undefined) {
      throw new Error(problem);
    }
  }
  const definitions = await placedTogether(folder, importedInto, named);
  for (const [index, { file }] of definitions.entries()) {
    if (definitions.slice(0, index).some((other) => other.file.toLowerCase() === file.toLowerCase())) {
      throw new Error(`Two definitions would be saved as ${relative(folder, file)}.`);
    }
  }
  return definitions;
}

/**
 * Lays the import out under `staging`, which it empties first. `names`
 * renames definitions by their reference, for those whose name is taken.
 * References the import carries no file for keep naming the files they
 * name from `destination`.
 */
export async function stageProfileImport(options: {
  readonly folder: string;
  readonly staging: string;
  readonly destination: string;
  readonly imported: ProfileImport;
  readonly choice: BundledChoice;
  readonly names?: Readonly<Record<string, string>>;
}): Promise<StagedImport> {
  const { folder, staging, destination, imported, choice } = options;
  const importedInto = dirname(destination);
  const definitions =
    choice === 'reusable' ? await placeBundledDefinitions(folder, importedInto, imported, options.names) : [];
  const taken = definitions.filter((item) => item.state === 'taken');
  if (taken.length > 0) {
    throw new Error(
      `A different definition named ${taken.map((item) => item.name).join(', ')} is already there. Give this one another name.`,
    );
  }
  const text = choice === 'inside' ? withBundledInside(imported) : imported.text;
  const stagedFile = join(staging, relative(folder, destination));
  const carried = new Map(definitions.map((item) => [resolve(importedInto, item.bundled.reference), item] as const));
  // A carried definition goes to its library, or to the one already there; staged new ones sit where they go.
  const stagedText = (original: string, at: string): string =>
    reRooted(original, importedInto, dirname(at), (target) => {
      const definition = carried.get(target);
      if (definition === undefined) {
        return target;
      }
      return definition.state === 'new' ? join(staging, relative(folder, definition.file)) : definition.file;
    });
  await rm(staging, { recursive: true, force: true });
  await writeFileMakingFolder(stagedFile, stagedText(text, stagedFile));
  for (const definition of definitions.filter((item) => item.state === 'new')) {
    const stagedDefinition = join(staging, relative(folder, definition.file));
    await writeFileMakingFolder(stagedDefinition, stagedText(definition.bundled.text, stagedDefinition));
  }
  return { folder, staging, importedInto, file: stagedFile, definitions };
}

type Holder = Readonly<Record<string, unknown>>;

function recordsAt(holder: unknown, key: string): readonly Holder[] {
  const listed = getIn(holder, [key]);
  return (Array.isArray(listed) ? listed : []).filter(isRecord);
}

/** Those of its environments included. */
function variablesSetIn(file: unknown): readonly Variable[] {
  return [file, ...recordsAt(file, 'environments')]
    .flatMap((holder) => recordsAt(holder, 'variables'))
    .flatMap(({ name, value }) => (typeof name === 'string' && typeof value === 'string' ? [{ name, value }] : []));
}

function entriesBehindDrafts(file: unknown, list: 'variables' | 'environments'): readonly Holder[] {
  const nameOf = (entry: Holder): string => String(entry['name']).toLowerCase();
  const entries = recordsAt(file, list);
  const drafted = new Set(entries.filter((entry) => entry['draft'] === true).map(nameOf));
  return entries.filter((entry) => entry['draft'] !== true && drafted.has(nameOf(entry)));
}

/** What saving the import writes and its editor shows no field for: the definitions it adds, and entries under a draft. */
export async function variablesBesideEditor({ file, definitions }: StagedImport): Promise<readonly Variable[]> {
  const imported: unknown = parse(await readFile(file, 'utf8'));
  const behindDrafts = {
    variables: entriesBehindDrafts(imported, 'variables'),
    environments: entriesBehindDrafts(imported, 'environments'),
  };
  const added = definitions.filter(({ state }) => state === 'new').map(({ bundled }): unknown => parse(bundled.text));
  return [behindDrafts, ...added].flatMap(variablesSetIn);
}

/**
 * Writes the staged import, as its editor last saved it, into the profiles
 * folder at `destination`, which may be another name or folder than it was
 * staged for: new definitions first, then the file, with references to staged
 * files pointed at where they now are. Nothing it writes is replaced, and a
 * failed write takes back what it wrote. The staging folder goes once all
 * of it is written. Answers every file the import needs there, those it
 * found included.
 */
export async function saveStagedImport(staged: StagedImport, destination: string): Promise<readonly string[]> {
  // Placed again, since a sync may have brought in a definition of the same name since the import was staged.
  const placedNow = await placedTogether(staged.folder, staged.importedInto, staged.definitions);
  const definitions = staged.definitions.flatMap((item, index) => {
    const now = placedNow[index];
    return now === undefined ? [] : [{ item, now }];
  });
  const gone = definitions.filter(({ item, now }) => item.state === 'same' && now.state === 'new');
  if (gone.length > 0) {
    throw new Error(
      `${gone.map(({ now }) => now.name).join(', ')} is no longer there. Cancel and import the file again.`,
    );
  }
  const taken = definitions.filter(({ now }) => now.state === 'taken');
  if (taken.length > 0) {
    throw new Error(
      `A different definition named ${taken.map(({ now }) => now.name).join(', ')} is already there. Cancel and import the file again to give it another name.`,
    );
  }
  // A new definition goes where it was staged for, or to the one of the same settings that is there now.
  // One used as it was at staging is named as it is now, which a rename may have changed in case alone.
  const moved = new Map(
    definitions.map(({ item, now }) =>
      item.state === 'new'
        ? ([join(staged.staging, relative(staged.folder, item.file)), now.file] as const)
        : ([item.file, now.file] as const),
    ),
  );
  const fromStaging = (target: string): string =>
    moved.get(target) ??
    (isInFolder(target, staged.staging) ? join(staged.folder, relative(staged.staging, target)) : target);
  const textMovedFrom = async (file: string, to: string): Promise<string> =>
    reRooted(await readFile(file, 'utf8'), dirname(file), dirname(to), fromStaging);
  const text = await textMovedFrom(staged.file, destination);
  const writes = definitions
    .filter(({ item, now }) => item.state === 'new' && now.state === 'new')
    .map(({ item, now }) => ({ from: join(staged.staging, relative(staged.folder, item.file)), to: now.file }));
  const created: string[] = [];
  let writing = destination;
  try {
    for (const write of writes) {
      writing = write.to;
      await writeFileMakingFolder(write.to, await textMovedFrom(write.from, write.to), { flag: 'wx' });
      created.push(write.to);
    }
    writing = destination;
    await writeFileMakingFolder(destination, text, { flag: 'wx' });
  } catch (error) {
    for (const file of created.toReversed()) {
      await rm(file, { force: true });
    }
    const exists = error instanceof Error && 'code' in error && error.code === 'EEXIST';
    throw exists ? new Error(`${relative(staged.folder, writing)} is already there.`) : error;
  }
  await rm(staged.staging, { recursive: true, force: true });
  return [destination, ...definitions.map(({ now }) => now.file)];
}
