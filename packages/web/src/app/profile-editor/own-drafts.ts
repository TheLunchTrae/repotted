import { type EditableProfile, getIn, listSections, settingsSections } from '@repotted/core';

/** A profile, or a staged apply's file, which resolves over profiles as a profile does. */
export type ResolvedProfile = Pick<EditableProfile, 'chain' | 'profile' | 'drafts' | 'warnings' | 'sources'> &
  Partial<
    Pick<
      EditableProfile,
      | 'kind'
      | 'references'
      | 'linked_environments'
      | 'owner_source'
      | 'owner_changes'
      | 'problems'
      | 'entryPositions'
      | 'draftEntryPositions'
      | 'rawText'
      | 'unknownFields'
    >
  >;

export function ownUnsets(saved: ResolvedProfile): string[] {
  return (saved.drafts.unset ?? []).filter((key) => saved.sources.drafts.unset[key] === saved.chain[0]);
}

export function comparableOwnDraft(saved: ResolvedProfile): unknown {
  const own = saved.chain[0];
  const mine = (files: Readonly<Record<string, string>>): string[] =>
    Object.entries(files)
      .filter(([, file]) => file === own)
      .map(([key]) => key);
  return {
    // A setting in a group goes by `<group>.<key>`, so a base profile's draft of another key in the group stays out.
    settings: settingsSections.map((section) =>
      mine(saved.sources.drafts[section]).map((key) => [
        key,
        getIn(saved.drafts[section], section === 'custom_properties' ? [key] : key.split('.')),
      ]),
    ),
    entries: listSections.map((list) => {
      const names = new Set(mine(saved.sources.drafts[list]).map((name) => name.toLowerCase()));
      const key = list === 'autolinks' ? 'key_prefix' : 'name';
      return (saved.drafts[list] ?? []).filter((entry) => names.has(String(Reflect.get(entry, key)).toLowerCase()));
    }),
    unset: ownUnsets(saved),
  };
}
