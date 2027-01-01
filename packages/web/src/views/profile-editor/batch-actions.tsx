import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';

import { counted } from '../../app/counted.js';
import { entryNouns } from '../../app/profile-editor/entry-edits.js';
import type { BatchDone, BatchScope, ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { useNotifications } from '../layout/notifications.js';
import { run } from '../layout/run.js';

export interface BatchAction {
  readonly label: string;
  readonly count: number;
  /** What the count counts, for a screen reader: "settings", or "rulesets". */
  readonly counted: string;
  readonly act: () => Promise<void>;
}

interface BatchActionsProps {
  readonly editor: ProfileEditor;
  readonly scope: BatchScope;
  /** The group, as its heading names it, where the actions sit among other groups. */
  readonly name?: string;
  readonly actions: readonly BatchAction[];
}

export function describeBatchDone(
  { scope, action, count, hiddenByGitHub }: BatchDone,
  {
    changesOneApply,
    placeInProse,
    startsFromGitHub,
  }: Pick<ProfileEditor, 'changesOneApply' | 'placeInProse' | 'startsFromGitHub'>,
): string {
  if (changesOneApply && action === 'reset') {
    return `${counted(count, 'change is', 'changes are')} undone.`;
  }
  if (scope === 'profile') {
    return `${counted(count, 'unsaved change was', 'unsaved changes were')} discarded.`;
  }
  if (scope === 'patterns') {
    return `${counted(count, 'pattern is', 'patterns are')} off the list.`;
  }
  if (scope === 'found' || typeof scope === 'object') {
    if (action === 'reset') {
      return `${counted(count, 'change is', 'changes are')} back to what is saved.`;
    }
    const hidden = hiddenByGitHub > 0 ? `, ${hiddenByGitHub} of them hidden by GitHub` : '';
    return `${counted(count, 'setting is', 'settings are')} no longer set in ${placeInProse}${hidden}.`;
  }
  const { one, many } = entryNouns[scope];
  const entriesCounted = counted(count, `${one} is`, `${many} are`);
  if (action === 'reset') {
    return `${entriesCounted} back to what is saved.`;
  }
  if (startsFromGitHub) {
    return `${entriesCounted} ${action === 'put-back' ? 'kept' : 'deleted'} by this apply.`;
  }
  return `${entriesCounted} ${action === 'put-back' ? 'back in' : 'out of'} ${placeInProse}.`;
}

/** Own settings and one-off edits lie over profiles, which may still manage a setting that these no longer set. */
export function stopManagingLabels(editor: ProfileEditor): { readonly one: string; readonly all: string } {
  return editor.canHoldDrafts
    ? { one: 'Stop managing', all: 'Stop managing all' }
    : { one: 'Stop setting here', all: 'Stop setting all here' };
}

function nameOf(scope: BatchScope): string {
  return typeof scope === 'object' ? scope.title : scope;
}

/** The pressed action goes once it has nothing left to change, so the open tab stands in where no action is left. */
function controlFor(scope: BatchScope): HTMLElement | null {
  const actions = document.querySelector<HTMLElement>(`[data-batch-actions="${CSS.escape(nameOf(scope))}"]`);
  // On a phone the save bar's Reset is in the closed More menu.
  const closedMenu = actions?.closest('details:not([open])')?.querySelector<HTMLElement>('summary');
  return (
    closedMenu ??
    (actions?.matches('button:enabled') === true ? actions : actions?.querySelector<HTMLElement>('button:enabled')) ??
    document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  );
}

/** Says what the last batch action did, with Undo, while nothing else has changed since. */
export function useBatchUndoConfirmation(editor: ProfileEditor): void {
  const notifications = useNotifications();
  const done = editor.batchDone.value;
  useEffect(
    () =>
      done === undefined
        ? undefined
        : notifications?.offerUndo({
            message: describeBatchDone(done, editor),
            ...(done.scope === 'profile'
              ? {}
              : {
                  detail: editor.changesOneApply
                    ? 'Nothing changes on GitHub until you apply.'
                    : 'Nothing changes until you save.',
                }),
            takesFocus: true,
            isOnlyWayBack: true,
            undo: () => {
              run(editor.undoBatch());
            },
            onClosed: () => {
              editor.forgetBatchUndo();
            },
            focusAfterwards: () => controlFor(done.scope),
          }),
    [editor, done, notifications],
  );
  // The editor outlasts its page, and opening it again shouldn't offer to undo what was left long ago.
  useEffect(
    () => () => {
      editor.forgetBatchUndo();
    },
    [editor],
  );
}

/** Sits in a row that wraps: the actions, which show only when they would change something. */
export function BatchActions({ editor, scope, name, actions }: BatchActionsProps): JSX.Element | null {
  const shown = actions.filter((action) => action.count > 0);
  if (shown.length === 0) {
    return null;
  }
  return (
    <div class="batch-actions" data-batch-actions={nameOf(scope)}>
      {shown.map((action) => (
        <button
          key={action.label}
          class="button button-quiet button-small"
          type="button"
          disabled={editor.saving.value}
          aria-label={`${action.label}: ${action.count} ${action.counted}${name === undefined ? '' : ` in ${name}`}`}
          onClick={() => {
            run(action.act());
          }}
        >
          {action.label} <span class="count">({action.count})</span>
        </button>
      ))}
    </div>
  );
}
