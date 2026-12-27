import { fromBase64, toBase64 } from '@repotted/core';
import { expect, onTestFinished, test, vi } from 'vitest';

import { keyForSecrets } from '../../../core/tests/support/fake-github.js';
import { sealedBox } from '../../src/app/apply/sealed-box.js';
import { openedSealedBox } from '../support/sealed-box.js';

const publicKey = fromBase64(keyForSecrets.sealsValuesTo);

function sealedText(text: string): Uint8Array {
  return sealedBox(new TextEncoder().encode(text), publicKey);
}

// libsodium 1.0.23 made the answer: crypto_scalarmult_base, crypto_generichash and crypto_box_easy over these keys,
// which are made up. Its crypto_box_seal_open opens it.
test('a box sealed with a known ephemeral key is the one libsodium makes', () => {
  const ephemeralKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  let isKeyMade = false;
  // Only the key is fixed: the curve's own arithmetic asks for random numbers too, which change nothing in the answer.
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    if (isKeyMade || !(array instanceof Uint8Array)) {
      return getRandomValues(array);
    }
    isKeyMade = true;
    array.set(ephemeralKey);
    return array;
  });
  onTestFinished(() => {
    random.mockRestore();
  });

  const sealed = sealedText('made-up value\nzażółć 🔑');

  expect(toBase64(sealed)).toBe(
    'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHwQ8VicuVZVf06fLQ3LAg1V64HXScangNMaNHoKfpv5FGsdZoETPMco3+v1ARI=',
  );
});

test.each([
  ['nothing', ''],
  ['a short value', 'made-up'],
  ['several lines', '-----BEGIN KEY-----\nzażółć 🔑\r\n-----END KEY-----'],
  ['48 KB', 'é'.repeat(24 * 1024)],
])('%s opens again as it was, from a new ephemeral key each time', (_name, text) => {
  const [first, second] = [sealedText(text), sealedText(text)];

  expect(new TextDecoder().decode(openedSealedBox(first))).toBe(text);
  expect(new TextDecoder().decode(openedSealedBox(second))).toBe(text);
  expect(toBase64(first.slice(0, 32))).not.toBe(toBase64(second.slice(0, 32)));
});

test.each([0, 31, 33, 64])('a public key of %i bytes is refused, without the value in why', (length) => {
  expect(() => sealedBox(new TextEncoder().encode('made-up'), new Uint8Array(length))).toThrow(
    `Expected a public key of 32 bytes, got ${length}`,
  );
});

test('a public key that would leave the value open to anyone is refused', () => {
  expect(() => sealedBox(new TextEncoder().encode('made-up'), new Uint8Array(32))).toThrow('invalid');
});
