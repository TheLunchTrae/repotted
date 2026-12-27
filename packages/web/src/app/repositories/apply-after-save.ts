import { signal } from '@preact/signals';
import {
  isDeepEqual,
  type LayeredSettings,
  layerSettings,
  resolveProfile,
  sameName,
  sectionOfSettingKey,
  type SettingsByKey,
  variableOrSecretKey,
} from '@repotted/core';

import { exclusionLabel } from '../apply/comparison.js';
import { counted } from '../counted.js';
import type { Confirmation } from '../notifications.js';
import { foldersIn, repositoryFoldersKey } from '../preferences/preference-changes.js';
import { isEntry } from '../profile-editor/entry-forms.js';
import { secretNamesIn, withSecretNames } from '../profile-editor/secret-names.js';
import { ownSettingsFilesOf } from './assignment-review.js';
import type { RepositoriesListed } from './repositories.js';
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
  /** Whether names of secrets are all that is new, which an apply has nothing to change for. */
  readonly onlyNamesSecrets: boolean;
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

function secretNamesByPlace(settings: SettingsByKey): ReadonlySet<string> {
  return new Set(
    [...settings].flatMap(([key, value]) =>
      sectionOfSettingKey(key) === 'secrets'
        ? [key]
        : secretNamesIn(value).map((name) => `${key}/secrets/${variableOrSecretKey(name)}`),
    ),
  );
}

function withoutSecretNames(settings: SettingsByKey): SettingsByKey {
  return new Map(
    [...settings].flatMap(([key, value]) =>
      sectionOfSettingKey(key) === 'secrets' ? [] : [[key, isEntry(value) ? withSecretNames(value, []) : value]],
    ),
  );
}

function namesNewSecrets(before: SettingsByKey, after: SettingsByKey): boolean {
  const namedBefore = secretNamesByPlace(before);
  return [...secretNamesByPlace(after)].some((name) => !namedBefore.has(name));
}

/** What stops being managed stays on GitHub as it is, unless full ownership of its section removes it. */
function givesSomethingToApply(before: SettingsByKey, after: SettingsByKey, fullyOwned: readonly string[]): boolean {
  return (
    changedKeys(before, after).size > 0 ||
    [...before.keys()].some((key) => !after.has(key) && fullyOwned.includes(sectionOfSettingKey(key)))
  );
}

/** The first of them, and how many more there are. */
function firstInWords<Item>(items: readonly Item[], inWords: (item: Item) => string): readonly string[] {
  const [first, ...others] = items;
  return first === undefined
    ? []
    : [`${inWords(first)}${others.length === 0 ? '' : `, and ${others.length} more like it`}.`];
}

function keptInWords({ repository, setting, from }: KeptSetting): string {
  return `${repository} gets “${setting}” from ${from ?? 'its own settings'}`;
}

function overriddenInWords(name: string, { repository, environment, from, effect }: OverriddenPlace): string {
  const place = environment === undefined ? repository : `${repository}'s environment ${environment}`;
  const winner = from ?? 'its own settings';
  return effect === 'gives-another-value'
    ? `${place} gets “${name}” from ${winner}`
    : `${place} doesn't get “${name}”, which is ${effect === 'removes-variable' ? 'removed' : 'left out'} by ${winner}`;
}

/** `besideOthers` when repositories in view that use the variable were named before. */
export function hiddenInWords(hiddenRepositories: number, besideOthers: boolean): string {
  const isOne = hiddenRepositories === 1;
  return `${counted(hiddenRepositories, 'hidden repository', 'hidden repositories')} ${isOne ? 'uses' : 'use'} it${besideOthers ? ' too' : ''} and ${isOne ? "isn't" : "aren't"} updated.`;
}

/** For a new value with no place in view to write it. Undefined when nothing uses the variable. */
function whyNothingIsUpdated(
  profileName: string,
  { name, overridden, unknown, hiddenRepositories }: SavedVariable,
): Confirmation | undefined {
  const detail = [
    ...firstInWords(overridden, (place) => overriddenInWords(name, place)),
    ...firstInWords(
      unknown,
      (repository) => `${repository} uses something missing or unreadable, so what it gets isn't known`,
    ),
    ...(hiddenRepositories === 0 ? [] : [hiddenInWords(hiddenRepositories, false)]),
  ].join(' ');
  if (detail === '') {
    return undefined;
  }
  return {
    message:
      unknown.length === 0 && hiddenRepositories === 0
        ? `${profileName} saved. There's nothing new to apply.`
        : `${profileName} saved. Nothing was updated on GitHub.`,
    detail,
  };
}

export interface ApplyAfterSavePage {
  /** Undefined when they can't be listed. */
  readonly onceRepositoriesListed: () => Promise<RepositoriesListed | undefined>;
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
    const changedValue = changedValueOf(before.saved, await readableProfile(before.file));
    const listed = await this.#page.onceRepositoriesListed();
    const { repositories, kept, onlyNamesSecrets, nothingToApply } = this.#changesBetween(
      before.repositories,
      after,
      listed,
    );
    const variable =
      changedValue === undefined || listed === undefined
        ? undefined
        : await this.#whereItGoes(changedValue, before.file, listed);
    // Saving it can wait on GitHub, which the question doesn't.
    this.#assignments.recordNothingToApply(nothingToApply).catch(() => undefined);
    if (!this.#page.canAsk()) {
      return;
    }
    if (changedValue !== undefined && listed === undefined) {
      this.#page.say({
        message: `${profileName} saved. Nothing was updated on GitHub.`,
        detail:
          "Repotted couldn't list your repositories, so it can't tell where the new value goes. Sync, then review an apply from Repositories.",
      });
      return;
    }
    if (variable !== undefined) {
      const confirmation = whyNothingIsUpdated(profileName, variable);
      if (variable.repositories.length > 0) {
        this.#page.askWhereToUpdate(variable);
      } else if (confirmation !== undefined) {
        this.#page.say(confirmation);
      }
      return;
    }
    if (repositories.length > 0) {
      this.offer.value = { profileName, repositories, kept, onlyNamesSecrets };
    } else if (kept.length > 0) {
      this.#page.say({
        message: `${profileName} saved. There's nothing new to apply.`,
        detail: firstInWords(kept, keptInWords).join(' '),
      });
    }
  }

  async #whereItGoes(
    changed: ChangedValue,
    file: string,
    { inView, hidden }: RepositoriesListed,
  ): Promise<SavedVariable> {
    // Read again, since the list can bring in what each repository uses.
    const settingsByRepository = await this.#readRepositories();
    const listedInView = new Map(inView.map((listed) => [listed.full_name.toLowerCase(), listed]));
    const namesHidden = new Set(hidden.map((listed) => listed.full_name.toLowerCase()));
    const repositories: ReachedRepository[] = [];
    const overridden: OverriddenPlace[] = [];
    const unknown: string[] = [];
    let hiddenRepositories = 0;
    for (const key of this.#assignments.repositoriesWithProfiles.peek()) {
      const shown = listedInView.get(key);
      const settings = settingsByRepository.get(key);
      if (shown === undefined && !namesHidden.has(key)) {
        continue;
      }
      const repository = shown?.full_name ?? key;
      if (settings === undefined || settings.status.kind === 'missing') {
        const files = this.#assignments.profilesOf(repository).map((path) => this.#assignments.fileOf(path));
        if (await areUsingVariable(files, file, changed)) {
          hiddenRepositories += shown === undefined ? 1 : 0;
          unknown.push(...(shown === undefined ? [] : [repository]));
        }
        continue;
      }
      const { reached, overridden: overriddenHere } = await reachOf(
        changed,
        file,
        {
          layered: settings.layered,
          repository,
          isArchived: shown?.archived === true,
          folderBringingVariable: this.#folderBringing(repository, [file]),
        },
        this.#assignments,
      );
      if (shown === undefined) {
        hiddenRepositories += reached === undefined ? 0 : 1;
        continue;
      }
      repositories.push(...(reached === undefined ? [] : [reached]));
      overridden.push(...overriddenHere);
    }
    return {
      ...changed,
      repositories: repositories.toSorted((one, other) => one.repository.localeCompare(other.repository)),
      overridden,
      unknown,
      hiddenRepositories,
    };
  }

  /**
   * A repository that was up to date and gets nothing new counts as applied,
   * so it doesn't show its profiles as changed.
   */
  #changesBetween(
    before: SettingsByRepository,
    after: SettingsByRepository,
    listed: RepositoriesListed | undefined,
  ): Pick<SavedChange, 'repositories' | 'kept' | 'onlyNamesSecrets'> & {
    readonly nothingToApply: ReadonlyMap<string, ComparedVersions>;
  } {
    const names = new Map((listed?.inView ?? []).map(({ full_name: name }) => [name.toLowerCase(), name]));
    const nothingToApply = new Map<string, ComparedVersions>();
    const repositories: SavedChange['repositories'][number][] = [];
    const kept: KeptSetting[] = [];
    let onlyNamesSecrets = true;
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
      const changesSomething =
        was === undefined ||
        givesSomethingToApply(
          withoutSecretNames(was.layered.settings),
          withoutSecretNames(layered.settings),
          this.#assignments.authoritativeOf(repository),
        );
      const appliesSomething = changesSomething || namesNewSecrets(was.layered.settings, layered.settings);
      if (!appliesSomething && was.status.kind === 'current' && was.applied !== undefined) {
        nothingToApply.set(repository, { appliedBefore: [was.applied], versions });
      }
      const name = names.get(repository);
      if (name === undefined) {
        continue;
      }
      if (appliesSomething && status.kind !== 'current') {
        onlyNamesSecrets &&= !changesSomething;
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
    return { repositories, kept, onlyNamesSecrets, nothingToApply };
  }

  #folderBringing(repository: string, files: readonly string[]): string | undefined {
    return foldersIn(this.#preferences.read(repositoryFoldersKey)).find(
      (folder) =>
        folder.repositories.some((name) => sameName(name, repository)) &&
        (folder.profiles ?? []).some((path) => files.includes(this.#assignments.fileOf(path))),
    )?.name;
  }
}
