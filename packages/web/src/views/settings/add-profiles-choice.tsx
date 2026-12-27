import type { JSX } from 'preact';

import type { ProfilesSource } from '../../app/profiles/profiles.js';

interface AddProfilesChoiceProps {
  readonly source: ProfilesSource;
  readonly count: number;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

export function AddProfilesChoice({ source, count, checked, disabled, onChange }: AddProfilesChoiceProps): JSX.Element {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.currentTarget.checked);
        }}
      />
      <span>
        Add the {count === 1 ? 'profile' : `${count} profiles`} from{' '}
        {source.kind === 'browser' ? (
          'this browser'
        ) : (
          <span class="mono">{source.kind === 'folder' ? source.name : source.repository}</span>
        )}
      </span>
    </label>
  );
}
