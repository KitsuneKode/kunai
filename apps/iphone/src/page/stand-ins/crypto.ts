import { Buffer } from "node:buffer";

/** `node:crypto`, as far as the parts of Kunai that run on the phone use it. */
import { gcm } from "@noble/ciphers/aes.js";
import { hmac } from "@noble/hashes/hmac.js";
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";

const HASHES = { md5, sha1, sha256, sha512 } as const;
type Encoding = "hex" | "base64" | "base64url";
type Input = string | Uint8Array;

const bytesOf = (value: Input) =>
  typeof value === "string" ? new TextEncoder().encode(value) : value;

function hashNamed(name: string) {
  const hash = Object.entries(HASHES).find(([known]) => known === name)?.[1];
  if (!hash) throw new Error(`${name} is not available on the phone`);
  return hash;
}

type Running = { update(data: Uint8Array): Running; digest(): Uint8Array };

function digester(running: Running) {
  function digest(): Buffer;
  function digest(encoding: Encoding): string;
  function digest(encoding?: Encoding): string | Buffer {
    const result = Buffer.from(running.digest());
    return encoding ? result.toString(encoding) : result;
  }
  const self = {
    update(data: Input) {
      running.update(bytesOf(data));
      return self;
    },
    digest,
  };
  return self;
}

export const createHash = (name: string) => digester(hashNamed(name).create());
export const createHmac = (name: string, key: Input) =>
  digester(hmac.create(hashNamed(name), bytesOf(key)));

const TAG_BYTES = 16;

function onlyGcm(name: string): void {
  if (!/^aes-(128|192|256)-gcm$/.test(name))
    throw new Error(`${name} is not available on the phone`);
}

export function createCipheriv(name: string, key: Uint8Array, iv: Uint8Array) {
  onlyGcm(name);
  const parts: Uint8Array[] = [];
  let tag = Buffer.alloc(0);
  return {
    update(data: Input) {
      parts.push(bytesOf(data));
      return Buffer.alloc(0);
    },
    final() {
      const sealed = Buffer.from(gcm(key, iv).encrypt(Buffer.concat(parts)));
      tag = sealed.subarray(-TAG_BYTES);
      return sealed.subarray(0, -TAG_BYTES);
    },
    getAuthTag: () => tag,
  };
}

export function createDecipheriv(name: string, key: Uint8Array, iv: Uint8Array) {
  onlyGcm(name);
  const parts: Uint8Array[] = [];
  let tag: Uint8Array = Buffer.alloc(0);
  return {
    setAuthTag(given: Uint8Array) {
      tag = given;
    },
    update(data: Uint8Array) {
      parts.push(data);
      return Buffer.alloc(0);
    },
    final: () => Buffer.from(gcm(key, iv).decrypt(Buffer.concat([...parts, tag]))),
  };
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let difference = 0;
  for (const [index, byte] of a.entries()) difference |= byte ^ (b[index] ?? 0);
  return difference === 0;
}

export const randomUUID = () => globalThis.crypto.randomUUID();
export const randomBytes = (size: number) =>
  Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));

/** Signatures guard downloads of new sources. The phone takes those with the page itself. */
function noSignatures(): never {
  throw new Error("signatures are not available on the phone");
}
export {
  noSignatures as createPrivateKey,
  noSignatures as createPublicKey,
  noSignatures as sign,
  noSignatures as verify,
};
export default {
  createHash,
  createHmac,
  getRandomValues: <T extends ArrayBufferView<ArrayBuffer>>(into: T) =>
    globalThis.crypto.getRandomValues(into),
  randomBytes,
  randomUUID,
  timingSafeEqual,
};
