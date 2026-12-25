import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";

import { isSignedCopy, signedCopy } from "../src/signed-copy";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const spki = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const bytes = (text: string) => new TextEncoder().encode(text);
const files = { "page.html": bytes("page"), "Kunai.js": bytes("script") };

test("a signed copy holds for its own files, number and key only", () => {
  const copy = signedCopy(7, files, privateKey);
  expect(isSignedCopy(copy, 7, files, spki)).toBe(true);
  expect(isSignedCopy(copy, 8, files, spki)).toBe(false);
  expect(isSignedCopy(copy, 7, { ...files, "page.html": bytes("other") }, spki)).toBe(false);
  expect(isSignedCopy(copy.replace("number 7", "number 9"), 9, files, spki)).toBe(false);
  const other = generateKeyPairSync("ed25519").privateKey;
  expect(isSignedCopy(signedCopy(7, files, other), 7, files, spki)).toBe(false);
});

test("a copy without a number that goes up is never signed", () => {
  expect(() => signedCopy(0, files, privateKey)).toThrow();
  expect(() => signedCopy(Number.NaN, files, privateKey)).toThrow();
});
