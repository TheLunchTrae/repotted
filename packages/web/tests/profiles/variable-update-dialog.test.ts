import { h, render } from 'preact';
import { expect, onTestFinished, test, vi } from 'vitest';

import { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { pageQueue } from '../../src/app/apply/apply-queue.js';
import { type PlaceToUpdate, VariableUpdate, type VariableUpdateState } from '../../src/app/apply/variable-update.js';
import { noAssignments } from '../../src/app/repositories/assignment-review.js';
import type { ReachedPlace, SavedVariable } from '../../src/app/repositories/variable-reach.js';
import { VariableUpdateDialog } from '../../src/views/profiles/variable-update.js';
import { stubDocument } from '../support/fake-document.js';

type Read = Extract<VariableUpdateState, { readonly kind: 'read' }>;

const saved: SavedVariable = {
  name: 'TEAM',
  from: 'old',
  to: 'new',
  repositories: [],
  overridden: [],
  unknown: [],
  hiddenRepositories: 0,
};

const place: ReachedPlace = {
  repository: 'lunch/app',
  environment: undefined,
  broughtBy: undefined,
  wasLastAppliedWith: () => Promise.resolve(false),
};

const row: PlaceToUpdate = {
  ...place,
  id: 'lunch/app/',
  valueOnGitHub: 'old',
  change: undefined,
  problem: undefined,
  hasEarlierValue: true,
};

function textOf(
  variable: Partial<SavedVariable>,
  places: Partial<Pick<Read['repositories'][number], 'toUpdate' | 'needsReview'>> = {},
  selected: readonly string[] = [],
): string {
  const github = new FakeGitHub();
  const update = new VariableUpdate(
    github,
    () => undefined,
    noAssignments,
    pageQueue(github, () => undefined, noAssignments),
  );
  update.selected.value = new Set(selected);
  update.state.value = {
    kind: 'read',
    variable: { ...saved, ...variable },
    problem: undefined,
    repositories: [
      {
        reached: {
          repository: 'lunch/app',
          isArchived: false,
          places: [],
          assignmentKey: '',
          versionsWith: () => Promise.resolve([]),
        },
        toUpdate: [],
        changes: [],
        needsReview: [],
        upToDate: [],
        record: { appliedBefore: [], versions: [] },
        ...places,
      },
    ],
  };
  const body = stubDocument();
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  render(h(VariableUpdateDialog, { update, onReview: () => undefined }), parent);
  const { text } = body;
  render(null, parent);
  return text;
}

test('two long values that look alike in their row are said to differ further on', () => {
  const start = 'x'.repeat(200);
  const note = 'Both start with the same 200 characters, and differ after those.';

  expect(textOf({ to: `${start}2` }, { toUpdate: [{ ...row, valueOnGitHub: `${start}1` }] })).toContain(note);
  expect(textOf({ to: start }, { toUpdate: [row] })).not.toContain(note);
});

test('a value from neither the save nor the last apply is said to differ, not that someone else set it', () => {
  const note = 'GitHub has a different value than before this save. Select it to replace that value.';

  expect(textOf({}, { toUpdate: [{ ...row, hasEarlierValue: false }] })).toContain(note);
  expect(textOf({}, { toUpdate: [row] })).not.toContain(note);
});

test('Review apply beside selected rows says that they are not updated', () => {
  const places = { toUpdate: [row], needsReview: [{ ...place, environment: 'publish' }] };
  const note = "Review apply closes this question, and the selected rows aren't updated.";

  expect(textOf({}, places, [row.id])).toContain(note);
  expect(textOf({}, places)).not.toContain(note);
});

test('what is left out is named with why', () => {
  expect(
    textOf({
      hiddenRepositories: 2,
      overridden: [{ repository: 'lunch/app', environment: 'publish', from: 'later', effect: 'leaves-variable-out' }],
    }),
  ).toMatch(
    /lunch\/app's environment publish doesn't get this variable, which is left out by later, so it stays as it is\.2 hidden repositories use it too and aren't updated\./u,
  );
  expect(
    textOf({
      overridden: [{ repository: 'lunch/app', environment: undefined, from: undefined, effect: 'removes-variable' }],
    }),
  ).toContain(
    "lunch/app doesn't get this variable, which is removed by the repository's own settings, so it stays as it is.",
  );
});
