/** Signs the files in `dist` with the release key. Runs in the iPhone release workflow. */
import { createPrivateKey } from "node:crypto";
import { join } from "node:path";

import pin from "../../cli/src/services/update/release-key.json";
import { isSignedCopy, SIGNED_COPY, signedCopy } from "../src/signed-copy";

const key = process.env.KUNAI_CHECKSUM_SIGNING_KEY;
if (!key) throw new Error("the signing key is not set");
const dist = join(import.meta.dir, "../dist");
const read = (name: string) => Bun.file(join(dist, name)).bytes();
const files = { "page.html": await read("page.html"), "Kunai.js": await read("Kunai.js") };
const number = Math.floor(Date.now() / 1000);
const copy = signedCopy(number, files, createPrivateKey(key));
if (!isSignedCopy(copy, number, files, pin.ed25519Spki))
  throw new Error("signed with a key that phones don't know");
await Bun.write(join(dist, SIGNED_COPY), copy);
console.log(`signed copy ${number}`);
