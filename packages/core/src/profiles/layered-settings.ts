import { isDeepEqual } from '../shared/equal.js';
import {
  flattenSettings,
  resolveProfile,
  resolveProfilesTogether,
  settingsSections,
  type UnknownKey,
} from './profile.js';
import { entryName, listSectionEntries, listSections, type Profile } from './schema.js';

/**
 * By the key an exclusion names it by, such as `repository.has_wiki`,
 * `actions.selected_actions.verified_allowed` or `rulesets/Main`, each
 * setting and entry a profile sets.
 */
export type SettingsByKey = ReadonlyMap<string, unknown>;

export function settingsByKey(profile: Profile): SettingsByKey {
  return new Map([
    ...settingsSections.flatMap((section): [string, unknown][] =>
      flattenSettings(section, profile[section] ?? {}).map(([path, value]) => [[section, ...path].join('.'), value]),
    ),
    ...listSections.flatMap((list): [string, unknown][] =>
      (profile[list] ?? []).map((entry) => [`${list}/${listSectionEntries[list].key(entryName(list, entry))}`, entry]),
    ),
  ]);
}

/** Only for a resolved profile, which is frozen. */
const settingsOfResolvedProfiles = new WeakMap<Profile, SettingsByKey>();

export function sectionOfSettingKey(key: string): string {
  return key.split(/[./]/u, 1)[0] ?? key;
}

/** What one profile sets that a repository gets otherwise, or not at all, because of a profile that applies after it. */
export interface OverriddenSetting {
  readonly key: string;
  readonly value: unknown;
  readonly profile: string;
  readonly overridden_by: string;
}

export interface LayeredSettings {
  /** What the profiles give together. */
  readonly settings: SettingsByKey;
  readonly overridden: readonly OverriddenSetting[];
  /** What each profile sets by itself, by its real path, in the order they apply. */
  readonly layers: ReadonlyMap<string, SettingsByKey>;
  readonly unknownKeys: readonly UnknownKey[];
}

/** `profiles` are all of a repository's, in the order they apply, later ones overriding earlier ones. */
export async function layerSettings(profiles: readonly string[]): Promise<LayeredSettings> {
  if (profiles.length === 0) {
    return { settings: new Map(), overridden: [], layers: new Map(), unknownKeys: [] };
  }
  const together = await resolveProfilesTogether(profiles);
  const settings = settingsByKey(together.profile);
  const layers = await Promise.all(
    profiles.map(async (profile) => {
      const resolved = await resolveProfile(profile);
      const settings = settingsOfResolvedProfiles.get(resolved.profile) ?? settingsByKey(resolved.profile);
      settingsOfResolvedProfiles.set(resolved.profile, settings);
      return { file: resolved.chain[0] ?? profile, settings };
    }),
  );
  const overridden = layers.flatMap((layer, index) => {
    const later = layers.slice(index + 1);
    return [...layer.settings].flatMap(([key, value]): OverriddenSetting[] => {
      if (settings.has(key) && isDeepEqual(settings.get(key), value)) {
        return [];
      }
      // A later profile that turns the Pages site off, or describes one, overrides it without naming the same key.
      const overriding =
        later.findLast((other) => other.settings.has(key)) ??
        later.findLast((other) =>
          [...other.settings.keys()].some((name) => sectionOfSettingKey(name) === sectionOfSettingKey(key)),
        );
      return overriding === undefined ? [] : [{ key, value, profile: layer.file, overridden_by: overriding.file }];
    });
  });
  return {
    settings,
    overridden,
    layers: new Map(layers.map((layer) => [layer.file, layer.settings])),
    unknownKeys: together.unknown_keys ?? [],
  };
}
