import { hsalsa, xsalsa20poly1305 } from '@noble/ciphers/salsa.js';
import { u32, u8, utf8ToBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { concatBytes } from '@noble/hashes/utils.js';

const publicKeyByteLength = 32;
const nonceByteLength = 24;

/** libsodium's `crypto_box_seal`, which GitHub asks for: only the holder of the recipient's secret key can open it. */
export function sealedBox(message: Uint8Array, recipientPublicKey: Uint8Array): Uint8Array {
  if (recipientPublicKey.length !== publicKeyByteLength) {
    throw new Error(`Expected a public key of ${publicKeyByteLength} bytes, got ${recipientPublicKey.length}`);
  }
  const ephemeral = x25519.keygen();
  const sharedSecret = x25519.getSharedSecret(ephemeral.secretKey, recipientPublicKey);
  const key = new Uint32Array(8);
  hsalsa(u32(utf8ToBytes('expand 32-byte k')), u32(sharedSecret), new Uint32Array(4), key);
  const nonce = blake2b(concatBytes(ephemeral.publicKey, recipientPublicKey), { dkLen: nonceByteLength });
  return concatBytes(ephemeral.publicKey, xsalsa20poly1305(u8(key), nonce).encrypt(message));
}
