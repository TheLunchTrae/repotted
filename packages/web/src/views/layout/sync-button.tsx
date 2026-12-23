import type { JSX } from 'preact';

import type { Profiles, ProfilesSource } from '../../app/profiles/profiles.js';
import { refreshPause, type RefreshWait, type Repositories } from '../../app/repositories/repositories.js';
import { profileConfirmation, useNotifications } from './notifications.js';
import { usePendingAction } from './pending-button.js';
import { run } from './run.js';

function countdown(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
}

function whatItDoes(source: ProfilesSource): string {
  if (source.kind === 'browser') {
    return 'Refresh your repositories and profiles.';
  }
  return `Sync your profiles with ${source.kind === 'repository' ? source.repository : source.name} and refresh your repositories.`;
}

function timeOf(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function whyItWaits(wait: RefreshWait): string {
  return wait.rateLimited
    ? `GitHub's rate limit holds this until ${timeOf(wait.until)}.`
    : `This waits ${refreshPause / 1000} seconds between reads.`;
}

interface SyncButtonProps {
  readonly profiles: Profiles;
  readonly repositories: Repositories;
  readonly onFinished: () => void;
}

/**
 * It stays focusable while off, so the focus a press gave it isn't lost. The
 * countdown isn't part of its name, so a screen reader isn't told each second.
 */
export function SyncButton({ profiles, repositories, onFinished }: SyncButtonProps): JSX.Element {
  const notifications = useNotifications();
  const [syncing, sync] = usePendingAction();
  const source = profiles.source.value;
  const name = source.kind === 'browser' ? 'Refresh' : 'Sync';
  const busy = syncing || repositories.loading.value || profiles.sync.value.status === 'syncing';
  const refreshWait = repositories.refreshWait.value;
  // A folder on this computer syncs without GitHub, so GitHub's rate limit, which can last an hour, doesn't hold it up.
  const onlyTheFolderCanSync = source.kind === 'folder' && refreshWait?.rateLimited === true;
  const wait = busy || onlyTheFolderCanSync ? undefined : refreshWait;
  const off = busy || wait !== undefined;

  const syncProfilesAndRepositories = async (): Promise<void> => {
    await Promise.all([profiles.refresh(), repositories.refresh()]);
    onFinished();
    const confirmation = profileConfirmation(profiles, 'Profiles and repositories refreshed.');
    if (
      confirmation !== undefined &&
      repositories.error.value === undefined &&
      repositories.preferences.error.value === undefined
    ) {
      notifications?.show(confirmation);
    }
  };

  const syncFolderAlone = async (): Promise<void> => {
    await profiles.refresh();
    const confirmation = profileConfirmation(profiles, 'Profiles synced.');
    if (confirmation === undefined) {
      onFinished();
    } else {
      notifications?.show(confirmation);
    }
  };

  return (
    <button
      class={wait === undefined ? 'button sync-button' : 'button sync-button sync-button-waiting'}
      type="button"
      aria-label={name}
      aria-busy={busy || undefined}
      aria-disabled={off || undefined}
      title={
        onlyTheFolderCanSync
          ? `Sync your profiles with ${source.name}. GitHub's rate limit holds your repositories until ${timeOf(refreshWait.until)}.`
          : wait === undefined
            ? whatItDoes(source)
            : whyItWaits(wait)
      }
      onClick={() => {
        if (!off) {
          run(sync(onlyTheFolderCanSync ? syncFolderAlone : syncProfilesAndRepositories));
        }
      }}
    >
      <svg class="sync-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 11a8 8 0 0 0-14.3-4L3 10M3 4v6h6M4 13a8 8 0 0 0 14.3 4L21 14M21 20v-6h-6" />
      </svg>
      <span class="sync-button-text">
        <span class="sync-button-name">{name}</span>
        {wait !== undefined && <span>{countdown(repositories.secondsUntilRefreshCanRun.value)}</span>}
      </span>
    </button>
  );
}
