import { signal } from '@preact/signals';
import {
  isDeepEqual,
  type LayeredSettings,
  layerSettings,
  resolveProfile,
  sameName,
  sectionOfSettingKey,
  type SettingsByKey,
} from '@repotted/core';

import { exclusionLabel } from '../apply/comparison.js';
import type { Confirmation } from '../notifications.js';
import { foldersIn, repositoryFoldersKey } from '../preferences/preference-changes.js';
import { ownSettingsFilesOf } from './assignment-review.js';
import type { Repository } from './repositories.js';
import {
  type ComparedVersions,
  type PreferenceStore,
  profileNameBeside,
  type RepositoryProfiles,
  type ResolvedProfile,
  type StatusAsSaved,
} from './repository-profiles.js';
import type { AppliedVersion } from './saved-assignments.js';
import {
  areUsingVariable,
  type ChangedValue,
  changedValueOf,
  type OverriddenPlace,
  type ReachedRepository,
  reachOf,
  type SavedVariable,
} from './variable-reach.js';

/** A setting the save changed that a repository gets from a profile that applies later. */
export interface KeptSetting {
  readonly repository: string;
  readonly setting: string;
  /** The profile the repository gets it from. Undefined for its own settings. */
  readonly from: string | undefined;
}

export interface SavedChange {
  readonly profileName: string;
  /** Those with something new to apply, each with its folder when the profile comes from it. */
  readonly repositories: readonly { readonly name: string; readonly folder: string | undefined }[];
  readonly kept: readonly KeptSetting[];
}

interface RepositorySettings extends StatusAsSaved {
  readonly layered: LayeredSettings;
  readonly applied: readonly AppliedVersion[] | undefined;
}

/** By repository, in lower case. One whose profiles can't be read together isn't in it. */
type SettingsByRepository = ReadonlyMap<string, RepositorySettings>;

/** What a save is compared with, read in the save's own turn just before it is written. */
export interface BeforeSave {
  readonly file: string;
  /** Undefined when the file couldn't be read as a profile. */
  readonly saved: ResolvedProfile | undefined;
  readonly repositories: SettingsByRepository;
}

function readableProfile(file: string): Promise<ResolvedProfile | undefined> {
  return resolveProfile(file).catch((): undefined => undefined);
}

function changedKeys(before: SettingsByKey | undefined, after: SettingsByKey): Set<string> {
  return new Set(
    [...after].flatMap(([key, value]) =>
      before?.has(key) === true && isDeepEqual(before.get(key), value) ? [] : [key],
    ),
  );
}

/** What stops being managed stays on GitHub as it is, unless full ownership of its section removes it. */
function givesSomethingToApply(before: SettingsByKey, after: SettingsByKey, fullyOwned: readonly string[]): boolean {
  return (
    changedKeys(before, after).size > 0 ||
    [...before.keys()].some((key) => !after.has(key) && fullyOwned.includes(sectionOfSettingKey(key)))
  );
}

function keptInWords(kept: readonly KeptSetting[]): string {
  const [first] = kept;
  if (first === undefined) {
    return '';
  }
  const more = kept.length - 1;
  return `${first.repository} gets “${first.setting}” from ${first.from ?? 'its own settings'}${more === 0 ? '' : `, and ${more} more like it`}.`;
}

export interface ApplyAfterSavePage {
  readonly repositoriesInView: () => readonly Pick<Repository, 'full_name'>[];
  /** Not once the page was left, where a question about the save would interrupt something else. */
  readonly canAsk: () => boolean;
  readonly say: (confirmation: Confirmation) => void;
  /** Asks where to write a shared variable's new value, instead of offering a review. */
  readonly askWhereToUpdate: (variable: SavedVariable) => void;
}

/**
 * After a profile or definition is saved, tells which repositories get
 * something new from it, by all of the profiles each one uses, and offers to
 * review an apply to them. For a new value of a shared variable, asks where to
 * write that alone.
 */
export class ApplyAfterSave {
  readonly offer = signal<SavedChange | undefined>(undefined);

  readonly #assignments: RepositoryProfiles;
  readonly #preferences: Pick<PreferenceStore, 'read'>;
  readonly #page: ApplyAfterSavePage;

  constructor(assignments: RepositoryProfiles, preferences: Pick<PreferenceStore, 'read'>, page: ApplyAfterSavePage) {
    this.#assignments = assignments;
    this.#preferences = preferences;
    this.#page = page;
  }

  async readBeforeSave(file: string): Promise<BeforeSave> {
    return { file, saved: await readableProfile(file), repositories: await this.#readRepositories() };
  }

  /** What each repository gets from its profiles as they are saved now. */
  async #readRepositories(): Promise<SettingsByRepository> {
    const statuses = await this.#assignments.readStatuses();
    const layeredByFiles = new Map<string, Promise<LayeredSettings | undefined>>();
    const read = await Promise.all(
      [...statuses].map(async ([repository, saved]): Promise<[string, RepositorySettings][]> => {
        const files = this.#assignments.profilesOf(repository).map((path) => this.#assignments.fileOf(path));
        const shared = layeredByFiles.get(files.join('\n')) ?? layerSettings(files).catch((): undefined => undefined);
        layeredByFiles.set(files.join('\n'), shared);
        const layered = await shared;
        const applied = this.#assignments.assignment(repository)?.applied;
        return layered === undefined ? [] : [[repository, { ...saved, layered, applied }]];
      }),
    );
    return new Map(read.flat());
  }

  /**
   * Asks, unless the save gives no repository in view something to apply. A
   * save that only changed what later profiles override says so instead.
   */
  async offerApply(profileName: string, before: BeforeSave): Promise<void> {
    const after = await this.#readRepositories();
    const { repositories, kept, nothingToApply } = this.#changesBetween(before.repositories, after);
    const changedValue = changedValueOf(before.saved, await readableProfile(before.file));
    const variable = changedValue === undefined ? undefined : await this.#whereItGoes(changedValue, before.file, after);
    // Saving it can wait on GitHub, which the question doesn't.
    this.#assignments.recordNothingToApply(nothingToApply).catch(() => undefined);
    if (!this.#page.canAsk()) {
      return;
    }
    if (variable !== undefined && variable.repositories.length > 0) {
      this.#page.askWhereToUpdate(variable);
      return;
    }
    if (variable === undefined && repositories.length > 0) {
      this.offer.value = { profileName, repositories, kept };
      return;
    }
    const keptSettings =
      variable?.overridden.map(({ repository, environment, from }): KeptSetting => ({
        repository: environment === undefined ? repository : `${repository}'s environment ${environment}`,
        setting: variable.name,
        from,
      })) ?? kept;
    if (keptSettings.length > 0) {
      this.#page.say({
        message: `${profileName} saved. There's nothing new to apply.`,
        detail: keptInWords(keptSettings),
      });
    }
  }

  #namesInView(): ReadonlyMap<string, string> {
    return new Map(
      this.#page.repositoriesInView().map((repository) => [repository.full_name.toLowerCase(), repository.full_name]),
    );
  }

  async #whereItGoes(changed: ChangedValue, file: string, after: SettingsByRepository): Promise<SavedVariable> {
    const names = this.#namesInView();
    const repositories: ReachedRepository[] = [];
    const overridden: OverriddenPlace[] = [];
    const unknown: string[] = [];
    for (const key of this.#assignments.repositoriesWithProfiles.peek()) {
      const repository = names.get(key);
      const settings = after.get(key);
      if (repository === undefined) {
        continue;
      }
      if (settings === undefined || settings.status.kind === 'missing') {
        const files = this.#assignments.profilesOf(repository).map((path) => this.#assignments.fileOf(path));
        unknown.push(...((await areUsingVariable(files, file, changed)) ? [repository] : []));
        continue;
      }
      const { reached, overridden: overriddenHere } = await reachOf(
        changed,
        file,
        { ...settings, repository, folderBringingVariable: this.#folderBringing(repository, [file]) },
        this.#assignments,
      );
      repositories.push(...(reached === undefined ? [] : [reached]));
      overridden.push(...overriddenHere);
    }
    return {
      ...changed,
      repositories: repositories.toSorted((one, other) => one.repository.localeCompare(other.repository)),
      overridden,
      unknown,
    };
  }

  /**
   * A repository that was up to date and gets nothing new counts as applied,
   * so it doesn't show its profiles as changed.
   */
  #changesBetween(
    before: SettingsByRepository,
    after: SettingsByRepository,
  ): Pick<SavedChange, 'repositories' | 'kept'> & {
    readonly nothingToApply: ReadonlyMap<string, ComparedVersions>;
  } {
    const names = this.#namesInView();
    const nothingToApply = new Map<string, ComparedVersions>();
    const repositories: SavedChange['repositories'][number][] = [];
    const kept: KeptSetting[] = [];
    for (const [repository, { layered, status, versions }] of after) {
      const was = before.get(repository);
      const changedLayers = new Map(
        [...layered.layers].flatMap(([file, settings]): [string, Set<string>][] => {
          const earlier = was?.layered.layers.get(file);
          return earlier !== undefined && (earlier === settings || isDeepEqual([...earlier], [...settings]))
            ? []
            : [[file, changedKeys(earlier, settings)]];
        }),
      );
      if (changedLayers.size === 0 || status.kind === 'missing') {
        continue;
      }
      const appliesSomething =
        was === undefined ||
        givesSomethingToApply(was.layered.settings, layered.settings, this.#assignments.authoritativeOf(repository));
      if (!appliesSomething && was.status.kind === 'current' && was.applied !== undefined) {
        nothingToApply.set(repository, { applied: was.applied, versions });
      }
      const name = names.get(repository);
      if (name === undefined) {
        continue;
      }
      if (appliesSomething && status.kind !== 'current') {
        repositories.push({ name, folder: this.#folderBringing(name, [...changedLayers.keys()]) });
      }
      const ownSettings = ownSettingsFilesOf(this.#assignments, repository);
      kept.push(
        ...layered.overridden
          .filter(({ profile, key }) => changedLayers.get(profile)?.has(key) === true)
          .map(({ key, profile, overridden_by: overriding }) => ({
            repository: name,
            setting: exclusionLabel(key),
            from: ownSettings.includes(overriding) ? undefined : profileNameBeside(overriding, profile),
          })),
      );
    }
    return { repositories, kept, nothingToApply };
  }

  #folderBringing(repository: string, files: readonly string[]): string | undefined {
    return foldersIn(this.#preferences.read(repositoryFoldersKey)).find(
      (folder) =>
        folder.repositories.some((name) => sameName(name, repository)) &&
        (folder.profiles ?? []).some((path) => files.includes(this.#assignments.fileOf(path))),
    )?.name;
  }
}
