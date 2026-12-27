import { hsalsa, xsalsa20poly1305 } from '@noble/ciphers/salsa.js';
import { u32, u8, utf8ToBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { fromBase64 } from '@repotted/core';

import { type Call, keyForSecrets, record } from '../../../core/tests/support/fake-github.js';

/** As libsodium's `crypto_box_seal_open`, with the key that the fake GitHub gives out. */
export function openedSealedBox(sealed: Uint8Array): Uint8Array {
  const [ephemeralPublicKey, box] = [sealed.slice(0, 32), sealed.slice(32)];
  const key = new Uint32Array(8);
  hsalsa(
    u32(utf8ToBytes('expand 32-byte k')),
    u32(x25519.getSharedSecret(fromBase64(keyForSecrets.opensValuesWith), ephemeralPublicKey)),
    new Uint32Array(4),
    key,
  );
  const nonce = blake2b(concatBytes(ephemeralPublicKey, fromBase64(keyForSecrets.sealsValuesTo)), { dkLen: 24 });
  return xsalsa20poly1305(u8(key), nonce).decrypt(box);
}

/** Each secret that was written, by its path under the repository, with the value GitHub would read. */
export function secretsWritten(calls: readonly Call[]): string[] {
  return calls.flatMap(({ method, path, body }) => {
    const place = /^\/repos\/[^/]+\/[^/]+\/((?:actions|environments\/[^/]+)\/secrets\/.+)$/u.exec(path)?.[1];
    if (method !== 'PUT' || place === undefined) {
      return [];
    }
    const sealed = String(record(body)['encrypted_value']);
    return [`${place} = ${new TextDecoder().decode(openedSealedBox(fromBase64(sealed)))}`];
  });
}
