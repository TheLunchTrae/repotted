// Emoji are often joined by U+200D, and a flag such as Scotland's is spelled in tag characters, so those stay as they are.
const emojiPart = String.raw`\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?`;
const joinedEmoji = String.raw`${emojiPart}(?:\u200D${emojiPart})+`;
const regionFlag = String.raw`\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,6}\u{E007F}`;
// Persian and the scripts of India spell words with U+200C and U+200D, beside a letter or a mark of their own.
const joinerInWord = String.raw`(?<=[\p{scx=Arab}\p{scx=Syrc}])[\u200C\u200D](?=\p{L})|(?<=(?!\p{sc=Inherited})\p{M})[\u200C\u200D]|(?<=\p{L})\u200D(?=(?!\p{sc=Inherited})\p{M})`;
// A variation selector picks the look of the emoji, keycap, ideograph or Mongolian letter before it.
const variationSelector = String.raw`(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}])[\uFE0E\uFE0F]|(?<=[0-9#*])\uFE0F(?=\u20E3)|(?<=\p{Ideographic})[\uFE00-\uFE02\u{E0100}-\u{E01EF}]|(?<=(?=\p{L})\p{scx=Mong})[\u180B-\u180D\u180F]`;
const hidden = String.raw`[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]`;
const spellingOrHidden = new RegExp(
  `(?<spelling>${joinedEmoji}|${regionFlag}|${joinerInWord}|${variationSelector})|${hidden}`,
  'gu',
);

const shortEscapes: ReadonlyMap<string, string> = new Map([
  ['\n', String.raw`\n`],
  ['\r', String.raw`\r`],
  ['\t', String.raw`\t`],
]);

/** As JSON and YAML write it in quotes, so an escape in either reads back as the character. */
function escaped(character: string): string {
  return (
    shortEscapes.get(character) ??
    Array.from(
      { length: character.length },
      (_, index) => String.raw`\u${character.charCodeAt(index).toString(16).padStart(4, '0')}`,
    ).join('')
  );
}

function withEscapes(text: string, kept: readonly string[]): string {
  return text.replace(spellingOrHidden, (found: string, spelling: string | undefined) =>
    spelling !== undefined || kept.includes(found) ? found : escaped(found),
  );
}

/** The text on one line, with each control or invisible character in it, line breaks included, as an escape. */
export function visibleText(text: string): string {
  return withEscapes(text, []);
}

/** For text of several lines, such as YAML or a message: its line breaks and tabs stay. */
export function visibleLines(text: string): string {
  return withEscapes(text, ['\n', '\t']);
}

/** The first control or invisible character, but for those that join emoji or letters. */
export function hiddenCharacterIn(text: string): string | undefined {
  return [...text.matchAll(spellingOrHidden)].find(({ groups }) => groups?.['spelling'] === undefined)?.[0];
}
