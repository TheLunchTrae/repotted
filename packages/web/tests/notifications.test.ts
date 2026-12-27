import { afterEach, expect, test, vi } from 'vitest';

import { FakeGitRepository } from '../../core/tests/support/fake-git.js';
import { Notifications, type UndoableConfirmation } from '../src/app/notifications.js';
import { Profiles } from '../src/app/profiles/profiles.js';
import { profileConfirmation } from '../src/views/layout/notifications.js';
import { memory } from './support/preferences.js';

afterEach(() => vi.useRealTimers());

function undoable(message: string): UndoableConfirmation {
  return {
    message,
    undo: vi.fn<() => void>(),
    onClosed: vi.fn<() => void>(),
    focusAfterwards: () => undefined,
    takesFocus: true,
  };
}

function messagesWithUndo(notifications: Notifications): readonly string[] {
  return notifications.undoable.value.map((confirmation) => confirmation.message);
}

test('a local copy never claims GitHub success and failed syncs or conflicts keep their durable notices', () => {
  const profiles = new Profiles(new FakeGitRepository(), memory(), () => undefined);
  profiles.markProblem.value = 'A previous repository could not be unmarked';
  expect(profileConfirmation(profiles, 'Saved.')).toEqual({ message: 'Saved.', detail: 'Available in this tab.' });
  profiles.source.value = { kind: 'repository', repository: 'lunch/config', path: 'profiles' };
  profiles.sync.value = { status: 'failed', message: 'Offline' };
  expect(profileConfirmation(profiles, 'Saved.')).toBeUndefined();
  profiles.sync.value = { status: 'synced', pulled: 0, pushed: 1 };
  profiles.conflicts.value = ['base.yaml'];
  expect(profileConfirmation(profiles, 'Saved.')).toBeUndefined();
  profiles.conflicts.value = [];
  expect(profileConfirmation(profiles, 'Saved.')).toEqual({ message: 'Saved.', detail: 'Synced with lunch/config.' });
});

test('a confirmation closes after five seconds and a replacement has its own interval', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.show({ message: 'First' });
  vi.advanceTimersByTime(4000);
  notifications.show({ message: 'Second' });
  vi.advanceTimersByTime(4999);
  expect(notifications.current.value?.message).toBe('Second');
  vi.advanceTimersByTime(1);
  expect(notifications.current.value).toBeUndefined();
});

test('hover, focus, dialogs and hidden pages pause the remaining interval independently', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.show({ message: 'Saved' });
  vi.advanceTimersByTime(2000);
  notifications.pause('hover');
  notifications.pause('focus');
  vi.advanceTimersByTime(6000);
  notifications.resume('hover');
  vi.advanceTimersByTime(6000);
  expect(notifications.current.value?.message).toBe('Saved');
  notifications.resume('focus');
  vi.advanceTimersByTime(2999);
  expect(notifications.current.value?.message).toBe('Saved');
  vi.advanceTimersByTime(1);
  expect(notifications.current.value).toBeUndefined();
});

test('dismissal and sign-out cancel the timer and late completions cannot notify a disposed session', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.show({ message: 'Saved' });
  notifications.dismiss();
  expect(vi.getTimerCount()).toBe(0);
  notifications.show({ message: 'Connected' });
  notifications.dispose();
  notifications.show({ message: 'Late save' });
  expect(notifications.current.value).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

test('dismissing a focused confirmation cannot leave future confirmations paused', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.show({ message: 'First' });
  notifications.pause('focus');
  notifications.pause('hover');
  notifications.dismiss();
  notifications.show({ message: 'Second' });
  vi.advanceTimersByTime(5000);
  expect(notifications.current.value).toBeUndefined();
});

test('an Undo outlasts the confirmations that arrive while it shows, and another Undo shows beside it', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  const hidden = undoable('Hidden');
  const reset = undoable('Reset');
  notifications.offerUndo(hidden);
  vi.advanceTimersByTime(4000);
  notifications.show({ message: 'Saved' });
  notifications.offerUndo(reset);
  expect(messagesWithUndo(notifications)).toEqual(['Hidden', 'Reset']);
  expect(notifications.current.value?.message).toBe('Saved');
  vi.advanceTimersByTime(10_999);
  expect(notifications.current.value).toBeUndefined();
  expect(messagesWithUndo(notifications)).toEqual(['Hidden', 'Reset']);
  vi.advanceTimersByTime(1);
  expect(messagesWithUndo(notifications)).toEqual(['Reset']);
  expect(hidden.onClosed).toHaveBeenCalledTimes(1);
  expect(reset.onClosed).not.toHaveBeenCalled();
});

test('Undo runs once and closes its confirmation, and dismissing one lets go of what Undo needs', () => {
  const notifications = new Notifications();
  const first = undoable('First');
  notifications.offerUndo(first);
  const id = notifications.undoable.value[0]?.id ?? 0;
  notifications.undo(id);
  notifications.undo(id);
  expect(first.undo).toHaveBeenCalledTimes(1);
  expect(first.onClosed).not.toHaveBeenCalled();
  expect(messagesWithUndo(notifications)).toEqual([]);

  const second = undoable('Second');
  notifications.offerUndo(second);
  notifications.dismissUndoable(notifications.undoable.value[0]?.id ?? 0);
  expect(second.undo).not.toHaveBeenCalled();
  expect(second.onClosed).toHaveBeenCalledTimes(1);
  notifications.dispose();
});

test('an Undo made impossible is withdrawn, which changes nothing once it has closed', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  const hidden = undoable('Hidden');
  const withdraw = notifications.offerUndo(hidden);
  withdraw();
  withdraw();
  expect(messagesWithUndo(notifications)).toEqual([]);
  expect(hidden.onClosed).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('an Undo waits while the focus is on it, however long that is', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.pause('focus');
  notifications.offerUndo(undoable('Hidden'));
  vi.advanceTimersByTime(600_000);
  expect(messagesWithUndo(notifications)).toEqual(['Hidden']);
  notifications.resume('focus');
  vi.advanceTimersByTime(15_000);
  expect(messagesWithUndo(notifications)).toEqual([]);
});

test('sign-out takes every Undo away with its timer', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.offerUndo(undoable('Hidden'));
  notifications.dispose();
  notifications.offerUndo(undoable('Late'));
  expect(messagesWithUndo(notifications)).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

test('an Undo that is the only way back stays until it is used, dismissed or withdrawn', () => {
  vi.useFakeTimers();
  const notifications = new Notifications();
  notifications.offerUndo({ ...undoable('Discarded'), isOnlyWayBack: true });
  vi.advanceTimersByTime(600_000);
  expect(messagesWithUndo(notifications)).toEqual(['Discarded']);
  notifications.dismissUndoable(notifications.undoable.value[0]?.id ?? 0);
  expect(messagesWithUndo(notifications)).toEqual([]);
});
