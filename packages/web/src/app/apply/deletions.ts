import { listSectionEntries, type Plan, visibleText } from '@repotted/core';

type Change = Plan['changes'][number];

const inWords = new Intl.ListFormat('en');

/** What goes with a deleted environment, as "its variable REGION and its secrets ONE and TWO", or nothing. */
export function alsoDeletedInWords({ also_deletes: contents }: Change): string | undefined {
  if (contents === undefined) {
    return undefined;
  }
  const parts = (['variables', 'secrets'] as const).flatMap((list): string[] => {
    const names = contents[list];
    return names === undefined
      ? [`any ${list} it has, which couldn't be read`]
      : names.length === 0
        ? []
        : [`its ${names.length === 1 ? list.slice(0, -1) : list} ${inWords.format(names.map(visibleText))}`];
  });
  return parts.length === 0 ? undefined : inWords.format(parts);
}

export interface Deletion {
  readonly kind: string;
  readonly name: string;
  /** After the name: the environment it is in, or what goes with it. */
  readonly more: string;
}

/** Everything a plan deletes that GitHub can't give back. A branch policy is a part of how its environment is set. */
export function deletionsOf({ changes }: Plan): readonly Deletion[] {
  const isMadeAgain = ({ section, entry }: Change): boolean =>
    changes.some(
      (other) =>
        other.action === 'create' &&
        other.section === section &&
        entry !== undefined &&
        other.entry?.name === entry.name,
    );
  return changes.flatMap((change): Deletion[] => {
    const { action, section, target, entry } = change;
    if (action !== 'delete' || entry?.branch_policy !== undefined || (section === 'autolinks' && isMadeAgain(change))) {
      return [];
    }
    if (entry === undefined) {
      return [{ kind: 'The', name: visibleText(target), more: '' }];
    }
    const part = entry.variable ?? entry.secret;
    const noun =
      entry.variable !== undefined
        ? 'variable'
        : entry.secret !== undefined
          ? 'secret'
          : listSectionEntries[section].noun;
    const alsoDeleted = alsoDeletedInWords(change);
    return [
      {
        kind: `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`,
        name: visibleText(part?.name ?? entry.name),
        more:
          part !== undefined
            ? ` in ${visibleText(entry.name)}`
            : alsoDeleted === undefined
              ? ''
              : `, with ${alsoDeleted}`,
      },
    ];
  });
}
