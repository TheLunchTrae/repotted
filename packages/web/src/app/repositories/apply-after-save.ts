import { signal } from '@preact/signals';
import { type LayeredSettings, layerSettings, type SettingsByKey } from '@repotted/core';

import { exclusionLabel } from '../apply/comparison.js';
import type { Confirmation } from '../notifications.js';
import { type Folder, foldersIn, repositoryFoldersKey, sameName } from '../preferences/preference-changes.js';
import { sameValue } from '../profile-editor/same-value.js';
import { ownSettingsFilesOf } from './assignment-review.js';
import type { Repository } from './repositories.js';
import {
  type ComparedVersions,
  type PreferenceStore,
  profileNameBeside,
  type RepositoryProfiles,
  type StatusAsSaved,
} from './repository-profiles.js';
import type { AppliedVersion } from './saved-assignments.js';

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
export type SettingsByRepository = ReadonlyMap<string, RepositorySettings>;

function sectionOf(key: string): string {
  return key.split(/[./]/u, 1)[0] ?? key;
}

function changedKeys(before: SettingsByKey | undefined, after: SettingsByKey): Set<string> {
  return new Set(
    [...after].flatMap(([key, value]) => (before?.has(key) === true && sameValue(before.get(key), value) ? [] : [key])),
  );
}

/** What stops being managed stays on GitHub as it is, unless full ownership of its section removes it. */
function givesSomethingToApply(before: SettingsByKey, after: SettingsByKey, fullyOwned: readonly string[]): boolean {
  return (
    changedKeys(before, after).size > 0 ||
    [...before.keys()].some((key) => !after.has(key) && fullyOwned.includes(sectionOf(key)))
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
}

/**
 * After a profile or definition is saved, tells which repositories get
 * something new from it, by all of the profiles each one uses, and offers to
 * review an apply to them.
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

  /** What each repository gets from its profiles as they are saved now, to read before a save. */
  async readRepositories(): Promise<SettingsByRepository> {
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
  async offerApply(profileName: string, before: SettingsByRepository): Promise<void> {
    const { repositories, kept, nothingToApply } = await this.#changesSince(before);
    // Saving it can wait on GitHub, which the question doesn't.
    this.#assignments.recordNothingToApply(nothingToApply).catch(() => undefined);
    if (!this.#page.canAsk()) {
      return;
    }
    if (repositories.length > 0) {
      this.offer.value = { profileName, repositories, kept };
    } else if (kept.length > 0) {
      this.#page.say({ message: `${profileName} saved. There's nothing new to apply.`, detail: keptInWords(kept) });
    }
  }

  /**
   * A repository that was up to date and gets nothing new counts as applied,
   * so it doesn't show its profiles as changed.
   */
  async #changesSince(before: SettingsByRepository): Promise<
    Pick<SavedChange, 'repositories' | 'kept'> & {
      readonly nothingToApply: ReadonlyMap<string, ComparedVersions>;
    }
  > {
    const names = new Map(
      this.#page.repositoriesInView().map((repository) => [repository.full_name.toLowerCase(), repository.full_name]),
    );
    const folders = foldersIn(this.#preferences.read(repositoryFoldersKey));
    const nothingToApply = new Map<string, ComparedVersions>();
    const repositories: SavedChange['repositories'][number][] = [];
    const kept: KeptSetting[] = [];
    for (const [repository, { layered, status, versions }] of await this.readRepositories()) {
      const was = before.get(repository);
      const changedLayers = new Map(
        [...layered.layers].flatMap(([file, settings]): [string, Set<string>][] => {
          const earlier = was?.layered.layers.get(file);
          return earlier !== undefined && (earlier === settings || sameValue([...earlier], [...settings]))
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
        repositories.push({ name, folder: this.#folderBringing(folders, name, [...changedLayers.keys()]) });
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

  #folderBringing(folders: readonly Folder[], repository: string, files: readonly string[]): string | undefined {
    return folders.find(
      (folder) =>
        folder.repositories.some((name) => sameName(name, repository)) &&
        (folder.profiles ?? []).some((path) => files.includes(this.#assignments.fileOf(path))),
    )?.name;
  }
}
