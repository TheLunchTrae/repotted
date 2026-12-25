import type { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { readdir } from '../../src/engine/files.js';

/** The names in a folder, and none while there is no such folder. */
export async function namesIn(folder: string): Promise<string[]> {
  return readdir(folder, { withFileTypes: true }).then(
    (entries) => entries.map((entry) => entry.name),
    () => [],
  );
}

export function writes(fake: FakeGitHub): string[] {
  return fake.writes.map((call) => `${call.method} ${call.path}`);
}
