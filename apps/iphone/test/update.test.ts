import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import vm from "node:vm";

import pin from "../../cli/src/services/update/release-key.json";
import { packedSignature } from "../scripts/signature";
import { signedCopy } from "../src/signed-copy";

const host = join(import.meta.dir, "../src/host");
const source = await Bun.file(join(host, "Kunai.js")).text();
const packed = await Bun.file(join(host, "signature.min.js")).text();

const keys = generateKeyPairSync("ed25519");
const KEY = /const KEY = "([^"]+)";/;
const raw = (spki: Buffer) => spki.subarray(-32).toString("base64");
/** The real script, trusting the key of this test. */
const script = `${source}\n${packed}`.replace(
  KEY,
  () => `const KEY = "${raw(keys.publicKey.export({ type: "spki", format: "der" }))}";`,
);

const data = (bytes: Uint8Array) => ({
  // Scriptable answers with a plain array.
  getBytes: () => [...bytes],
  toRawString: () => new TextDecoder().decode(bytes),
});
type Kept = ReturnType<typeof data>;
const text = (value: string) => new TextEncoder().encode(value);

/** Runs the script once in an engine that has plain JavaScript and Scriptable, nothing else. */
async function start(
  served: Record<string, string>,
  kept = new Map<string, string>(),
  answers: string[] = [],
) {
  const shown: string[] = [];
  const asked: string[] = [];
  const files = {
    documentsDirectory: () => "/d",
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (path: string) => path === "/d/kunai" || kept.has(path),
    readString: (path: string) => kept.get(path),
    writeString: (path: string, value: string) => kept.set(path, value),
    write: (path: string, value: Kept) => kept.set(path, value.toRawString()),
    isFileStoredIniCloud: () => false,
  };
  const context = vm.createContext({
    config: { runsInWidget: false },
    module: { filename: "/d/Kunai.js" },
    FileManager: { local: () => files },
    Data: {
      fromBase64String: (value: string) => data(Uint8Array.fromBase64(value)),
      fromString: (value: string) => data(text(value)),
    },
    Request: class {
      response = { statusCode: 200 };
      constructor(readonly url: string) {}
      load() {
        const found = served[this.url.split("/").at(-1) ?? ""];
        if (found === undefined) this.response.statusCode = 404;
        return Promise.resolve(data(text(found ?? "")));
      }
    },
    WebView: class {
      loadHTML = (html: string) => Promise.resolve(shown.push(html));
      present = () => new Promise((done) => setImmediate(done));
      evaluateJavaScript = (code: string) => {
        if (!code.includes("kunai.next")) return Promise.reject(new Error("closed"));
        const answer = answers.shift();
        asked.push(answer ?? "waits");
        if (answer === "not there yet") return Promise.reject(new Error("no such variable"));
        return answer === undefined ? new Promise(() => {}) : Promise.resolve(null);
      };
    },
    Timer: { schedule: (_: number, __: boolean, done: () => void) => done() },
    Script: { complete: () => {} },
  });
  let failed = "";
  await vm.runInContext(`(async () => {${script}\n})()`, context).catch((error: Error) => {
    failed = error.message;
  });
  return { shown, kept, failed, asked };
}

function site(number: number, page: string, key = keys.privateKey) {
  const next = `// script ${number}`;
  const note = signedCopy(number, { "page.html": text(page), "Kunai.js": text(next) }, key);
  return { "kunai.signed": note, "page.html": page, "Kunai.js": next };
}

test("the first start fetches a signed Kunai, and a newer one waits for the next start", async () => {
  const first = await start(site(5, "five"));
  expect(first).toMatchObject({ failed: "", shown: ["five"] });
  const second = await start(site(6, "six"), first.kept);
  expect(second.shown).toEqual(["five"]);
  expect(second.kept.get("/d/Kunai.js")).toBe("// script 6");
  expect((await start(site(6, "six"), second.kept)).shown).toEqual(["six"]);
});

test("a changed, unsigned, older or half-published copy never replaces the one that works", async () => {
  const { kept } = await start(site(5, "five"));
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const bad: Record<string, string>[] = [
    { ...site(6, "six"), "page.html": "changed" },
    { ...site(6, "six"), "Kunai.js": "changed" },
    site(6, "six", stranger),
    site(4, "four"),
    { "page.html": "six", "Kunai.js": "six" },
  ];
  for (const one of bad) await start(one, kept);
  expect((await start({}, kept)).shown).toEqual(["five"]);
  expect(kept.get("/d/Kunai.js")).toBe("// script 5");
});

test("a first start says why when the copy is not Kunai's", async () => {
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const { shown, failed } = await start(site(5, "five", stranger));
  expect(shown).toEqual([]);
  expect(failed).toContain("not signed by Kunai");
});

test("the script trusts the release key, and carries the check from this repository", async () => {
  expect(KEY.exec(source)?.[1]).toBe(raw(Buffer.from(pin.ed25519Spki, "base64")));
  expect(await packedSignature()).toBe(packed);
});

test("a page that starts late is asked again until it answers", async () => {
  const { asked } = await start(site(5, "five"), undefined, ["not there yet", "nothing to ask"]);
  expect(asked).toEqual(["not there yet", "nothing to ask", "waits"]);
});
