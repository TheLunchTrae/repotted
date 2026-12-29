import { describe, expect, test } from 'vitest';

import { hiddenCharacterIn, visibleLines, visibleText } from '../../src/shared/visible-text.js';

describe('visible text', () => {
  test.each([
    ['a control character', 'a\u001Bb\u009Bc\u007F', String.raw`a\u001bb\u009bc\u007f`],
    ['a line break, a return and a tab', 'a\nb\r\tc', String.raw`a\nb\r\tc`],
    ['a line or paragraph separator', 'a\u2028b\u2029c', String.raw`a\u2028b\u2029c`],
    ['a zero-width space or a change of direction', 'a\u200Bb\u202Ec', String.raw`a\u200bb\u202ec`],
    ['a joiner that joins no emoji', 'a\u200Db', String.raw`a\u200db`],
    ['a joiner after an accent', 'e\u0301\u200Db', String.raw`e\u0301\u200db`.replace(String.raw`\u0301`, '\u0301')],
    ['a variation selector after a letter', 'main\uFE0F\u{E0100}', String.raw`main\ufe0f\udb40\udd00`],
    ['a second variation selector', '👩\uFE0F\uFE0F\u200D💻', String.raw`👩${'\uFE0F'}\ufe0f\u200d💻`],
    ['a second Mongolian selector', 'ᠠ\u180B\u180B', `ᠠ\u180B${String.raw`\u180b`}`],
    ['a letter or a mark that draws nothing', 'a\u3164b\u034Fc\u2800', String.raw`a\u3164b\u034fc\u2800`],
    ['a character beyond the first plane', 'a\u{E0041}b', String.raw`a\udb40\udc41b`],
  ])('shows %s as an escape', (_what, text, shown) => {
    expect(visibleText(text)).toBe(shown);
    expect(JSON.parse(`"${visibleText(text)}"`)).toBe(text);
    expect(hiddenCharacterIn(text)).toBeDefined();
  });

  test.each([
    'plain, with "quotes", a \\ and café',
    'kind: 👍🏽 ⚠️',
    'می\u200Cخواهم',
    'क्\u200Dष',
    'ശ്രീമാന്\u200D',
    'র\u200D্যাংক',
    '1️⃣ ☎︎ 👁️‍🗨️',
    '葛\u{E0100}城',
    '👨‍👩‍👧 family',
    '🏳️‍🌈 pride',
    '👩🏽‍💻 code',
    '❤️‍🔥',
    '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland',
  ])('leaves %s as it is', (text) => {
    expect(visibleText(text)).toBe(text);
    expect(hiddenCharacterIn(text)).toBeUndefined();
  });

  test('keeps the line breaks and tabs of text of several lines, and nothing else that hides', () => {
    expect(visibleLines('a:\n\tb\u001B\r\n')).toBe('a:\n\tb\\u001b\\r\n');
  });
});
