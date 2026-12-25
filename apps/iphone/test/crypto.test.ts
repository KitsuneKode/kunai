import { expect, test } from "bun:test";
import * as node from "node:crypto";

import * as phone from "../src/page/stand-ins/crypto";

const key = Buffer.from("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff", "hex");
const iv = Buffer.from("0102030405060708090a0b0c", "hex");

test("the phone's hashes are the computer's", () => {
  for (const name of ["md5", "sha1", "sha256", "sha512"])
    for (const encoding of ["hex", "base64", "base64url"] as const)
      expect(phone.createHash(name).update("Fräulein").update(iv).digest(encoding)).toBe(
        node.createHash(name).update("Fräulein").update(iv).digest(encoding),
      );
  expect(phone.createHmac("sha256", key).update("a").digest("hex")).toBe(
    node.createHmac("sha256", key).update("a").digest("hex"),
  );
});

test("each opens what the other sealed", () => {
  const seal = (from: Pick<typeof node, "createCipheriv">) => {
    const cipher = from.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update("a stream address"), cipher.final()]);
    return { data, tag: cipher.getAuthTag() };
  };
  // SAFETY: the stand-in covers the calls `seal` makes, which is what this test is about.
  const mine = seal(phone as never);
  expect(mine).toEqual(seal(node));
  const opened = phone.createDecipheriv("aes-256-gcm", key, iv);
  opened.setAuthTag(mine.tag);
  expect(Buffer.concat([opened.update(mine.data), opened.final()]).toString()).toBe(
    "a stream address",
  );
});

test("a changed message does not open", () => {
  const cipher = phone.createCipheriv("aes-256-gcm", key, iv);
  cipher.update("a stream address");
  const data = cipher.final();
  data[0] = (data[0] ?? 0) ^ 1;
  const opened = phone.createDecipheriv("aes-256-gcm", key, iv);
  opened.setAuthTag(cipher.getAuthTag());
  opened.update(data);
  expect(() => opened.final()).toThrow();
});
