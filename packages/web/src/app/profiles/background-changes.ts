import { BackgroundWork, type BackgroundWorkItem } from './background-work.js';

export interface ChangingFolder {
  readonly path: string;
  readonly is: 'Creating' | 'Renaming' | 'Reordering' | 'Deleting';
}

/** A move, a delete or a change of folders that the config repository gets while the user goes on with other things. */
export interface ChangeOfPlaces {
  /** As its commit is named. */
  readonly name: string;
  /** The files that leave their place, which can't be edited meanwhile. */
  readonly files: ReadonlySet<string>;
  readonly filesAre: 'Moving' | 'Deleting';
  /** The folder this is about, if any, by path in the profiles folder. */
  readonly folder?: ChangingFolder | undefined;
}

export type BackgroundChange = BackgroundWorkItem<ChangeOfPlaces>;

export class BackgroundChanges extends BackgroundWork<ChangeOfPlaces> {
  changeTo(file: string): BackgroundChange | undefined {
    return this.underWay.value.find((change) => change.files.has(file));
  }

  changeToFolder(path: string): ChangingFolder | undefined {
    return this.underWay.value.find(({ folder }) => folder?.path === path)?.folder;
  }
}
