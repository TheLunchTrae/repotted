import type { JSX } from 'preact';

import { messageOfInvalidValue } from '../../app/profile-editor/entry-edits.js';
import { type EditorPlace, nameOfPlace, type ProfileEditor } from '../../app/profile-editor/profile-editor.js';

interface InvalidProfileProps {
  readonly editor: ProfileEditor;
  readonly onGoTo: (place: EditorPlace) => void;
}

export function InvalidProfile({ editor, onGoTo }: InvalidProfileProps): JSX.Element {
  return (
    <div class="notice notice-problem" role="alert">
      <p>{editor.ownSettingsOf === undefined ? "This profile isn't valid:" : "These settings aren't valid:"}</p>
      <ul>
        {editor.configurationProblems.value.map((problem) => {
          const place = editor.placeOfConfigurationProblem(problem);
          return (
            <li key={`${problem.file} ${problem.path.map(String).join('.')} ${problem.message}`}>
              <button
                class="link link-in-text"
                type="button"
                onClick={() => {
                  onGoTo(place);
                }}
              >
                {nameOfPlace(place)}
              </button>
              : {messageOfInvalidValue(problem.path, problem.message)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
