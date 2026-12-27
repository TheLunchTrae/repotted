import { computed, type ReadonlySignal } from '@preact/signals';

import { BackgroundWork, type BackgroundWorkItem } from './background-work.js';
import type { Places } from './profile-places.js';

export interface ChangingFolder {
  readonly path: string;
  readonly renamedTo?: string;
  readonly is: 'Creating' | 'Renaming' | 'Reordering' | 'Deleting';
}

export interface EffectOnPlaces {
  /** The files that leave their place, which can't be edited meanwhile. */
  readonly files: ReadonlySet<string>;
  readonly after: Places;
}

/** A move, a delete or a change of folders that the config repository gets while the user goes on with other things. */
export interface ChangeOfPlaces {
  /** As its commit is named. */
  readonly name: string;
  readonly filesAre: 'Moving' | 'Deleting';
  /** The folder this is about, if any, by path in the profiles folder. */
  readonly folder?: ChangingFolder | undefined;
  readonly effectOn: (places: Places) => EffectOnPlaces;
  /** Where everything was when it began to be written. */
  readonly placesBefore?: Places;
}

export type BackgroundChange = BackgroundWorkItem<ChangeOfPlaces>;

export class BackgroundChanges extends BackgroundWork<ChangeOfPlaces> {
  readonly #places: ReadonlySignal<Places>;

  constructor(places: ReadonlySignal<Places>) {
    super();
    this.#places = places;
  }

  readonly #laidOverPlaces = computed(() => {
    const [first] = this.underWay.value;
    // One being written changes the folders and the files one after the other, which the page shows as one.
    let places = (first?.progress.status === 'under-way' ? first.placesBefore : undefined) ?? this.#places.value;
    const changeByFile = new Map<string, BackgroundChange>();
    for (const change of this.underWay.value) {
      const { files, after } = change.effectOn(places);
      for (const file of files) {
        changeByFile.set(file, changeByFile.get(file) ?? change);
      }
      places = after;
    }
    return { places, changeByFile };
  });

  /** What the page shows: every change under way made, in turn, though GitHub is still to get them. */
  readonly shownPlaces = computed(() => this.#laidOverPlaces.value.places);

  changeTo(file: string): BackgroundChange | undefined {
    return this.#laidOverPlaces.value.changeByFile.get(file);
  }

  /** `path` is as the page shows it, so a folder being renamed is found by its new one. */
  changeToFolder(path: string): ChangingFolder | undefined {
    return this.underWay.value.find(
      ({ folder }) => folder !== undefined && folder.is !== 'Deleting' && (folder.renamedTo ?? folder.path) === path,
    )?.folder;
  }
}
