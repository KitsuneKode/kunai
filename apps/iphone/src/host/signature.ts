/**
 * What the script needs to refuse a changed copy of Kunai. Scriptable runs plain JavaScript
 * without Web Crypto, so the check brings its own arithmetic. After a change here, run
 * `bun run signature`, which writes `signature.min.js`.
 */
import { hashes, verify } from "@noble/ed25519";
import { sha256, sha512 } from "@noble/hashes/sha2.js";

hashes.sha512 = sha512;

export const digest = (bytes: Uint8Array): string =>
  Array.from(sha256(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const signedWith = (key: Uint8Array, signature: Uint8Array, message: Uint8Array): boolean =>
  verify(signature, message, key, { zip215: false });
