import { h } from 'preact';
import { expect, test } from 'vitest';

import { ChangeRow } from '../../src/views/apply/change-row.js';
import { ReviewNotes } from '../../src/views/apply/review-notes.js';
import { draw } from '../support/drawn-page.js';

test('a row shows a control or invisible character as an escape, wherever it is', () => {
  const { body, labeled } = draw(
    h(ChangeRow, {
      row: {
        kind: 'adds',
        label: 'a\u200Bb',
        key: 'new label',
        now: 'Not on GitHub',
        wanted: 'Created',
        fields: [{ key: 'description', value: 'one\ntwo\u202E 👩‍💻' }],
        lockReason: undefined,
        about: { section: 'rulesets', key: 'Main' },
        leaveOut: 'labels/a\u200Bb',
      },
      wantedIntro: '; after the apply, ',
      onLeaveOut: () => undefined,
    }),
  );

  expect(body.text).toContain(String.raw`a\u200bb`);
  expect(body.text).toContain(String.raw`one\ntwo\u202e 👩‍💻`);
  expect(labeled(String.raw`Leave out a\u200bb, new label`)).toBeDefined();
});

test('a review note shows one too', () => {
  const { body } = draw(
    h(ReviewNotes, {
      notes: [{ text: 'Skipped label "a\u200Bb"', about: undefined }],
      onEdit: undefined,
      editDisabled: true,
    }),
  );
  expect(body.text).toContain(String.raw`Skipped label "a\u200bb"`);
});
