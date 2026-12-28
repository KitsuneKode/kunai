/**
 * The statement a phone checks before it uses a newer Kunai. The first line keeps a
 * signature made for anything else from counting here, and the number only goes up, so an
 * older copy can't be passed off as news.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

export const SIGNED_COPY = "kunai.signed";
const FILES = ["page.html", "Kunai.js"] as const;
type Files = Readonly<Record<(typeof FILES)[number], Uint8Array>>;

function statement(number: number, files: Files): string {
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error("not a number that goes up");
  const lines = FILES.map(
    (name) => `${name} ${createHash("sha256").update(files[name]).digest("hex")}`,
  );
  return ["kunai-iphone 1", `number ${number}`, ...lines, ""].join("\n");
}

/** The signature on the first line, and what it covers after it. */
export function signedCopy(number: number, files: Files, key: KeyObject): string {
  const text = statement(number, files);
  return `${sign(null, Buffer.from(text), key).toString("base64")}\n${text}`;
}

export function isSignedCopy(copy: string, number: number, files: Files, spki: string): boolean {
  const end = copy.indexOf("\n");
  const text = copy.slice(end + 1);
  const key = createPublicKey({ key: Buffer.from(spki, "base64"), format: "der", type: "spki" });
  return (
    text === statement(number, files) &&
    verify(null, Buffer.from(text), key, Buffer.from(copy.slice(0, end), "base64"))
  );
}
