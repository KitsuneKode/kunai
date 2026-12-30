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
    read: (path: string) => {
      const found = kept.get(path);
      return found === undefined ? undefined : data(text(found));
    },
    writeString: (path: string, value: string) => kept.set(path, value),
    write: (path: string, value: Kept) => kept.set(path, value.toRawString()),
    remove: (path: string) => kept.delete(path),
    move: (from: string, to: string) => {
      const found = kept.get(from);
      if (found === undefined) throw new Error(`missing ${from}`);
      if (kept.has(to)) throw new Error(`exists ${to}`);
      kept.set(to, found);
      kept.delete(from);
    },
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

test("an interrupted update leaves the working files intact", async () => {
  const first = await start(site(5, "five"));
  const moved: string[] = [];
  const kept = new Map(first.kept);
  const files = {
    documentsDirectory: () => "/d",
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (path: string) => path === "/d/kunai" || kept.has(path),
    readString: (path: string) => kept.get(path),
    read: (path: string) => {
      const found = kept.get(path);
      return found === undefined ? undefined : data(text(found));
    },
    writeString: (path: string, value: string) => kept.set(path, value),
    write: (path: string, value: Kept) => {
      if (path.endsWith("Kunai.js.new")) throw new Error("disk full");
      kept.set(path, value.toRawString());
    },
    remove: (path: string) => kept.delete(path),
    move: (from: string, to: string) => {
      moved.push(`${from}->${to}`);
      const found = kept.get(from);
      if (found === undefined) throw new Error(`missing ${from}`);
      if (kept.has(to)) throw new Error(`exists ${to}`);
      kept.set(to, found);
      kept.delete(from);
    },
    isFileStoredIniCloud: () => false,
  };
  const served: Record<string, string> = site(6, "six");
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
      loadHTML = () => Promise.resolve();
      present = () => new Promise((done) => setImmediate(done));
      evaluateJavaScript = (code: string) =>
        code.includes("kunai.next") ? new Promise(() => {}) : Promise.reject(new Error("closed"));
    },
    Timer: { schedule: (_: number, __: boolean, done: () => void) => done() },
    Script: { complete: () => {} },
  });
  await vm.runInContext(`(async () => {${script}\n})()`, context);
  expect(moved).toContain("/d/kunai/page.html.new->/d/kunai/page.html");
  expect(kept.get("/d/Kunai.js")).toBe("// script 5");
  expect(kept.get("/d/kunai/number.txt")).toBe("5");
});

test("iPhone allows supported trailer hosts and reports unsupported links", async () => {
  const opened: string[] = [];
  const replies: string[] = [];
  const kept = new Map([["/d/kunai/page.html", "five"]]);
  const questions = [
    JSON.stringify({ id: 1, open: "https://youtu.be/abc" }),
    JSON.stringify({ id: 2, open: "https://vimeo.com/123" }),
    JSON.stringify({ id: 3, open: "https://m.youtube.com/watch?v=abc" }),
    JSON.stringify({ id: 4, open: "https://evil.example/trailer" }),
  ];
  const files = {
    documentsDirectory: () => "/d",
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (path: string) => path === "/d/kunai" || kept.has(path),
    readString: (path: string) => kept.get(path),
    read: (path: string) => {
      const found = kept.get(path);
      return found === undefined ? undefined : data(text(found));
    },
    writeString: (path: string, value: string) => kept.set(path, value),
    write: (path: string, value: Kept) => kept.set(path, value.toRawString()),
    remove: (path: string) => kept.delete(path),
    move: (from: string, to: string) => {
      if (kept.has(to)) throw new Error(`exists ${to}`);
      kept.set(to, kept.get(from) ?? "");
      kept.delete(from);
    },
    isFileStoredIniCloud: () => false,
  };
  const context = vm.createContext({
    config: { runsInWidget: false },
    module: { filename: "/d/Kunai.js" },
    FileManager: { local: () => files },
    Safari: { open: (url: string) => opened.push(url) },
    Data: {
      fromBase64String: (value: string) => data(Uint8Array.fromBase64(value)),
      fromString: (value: string) => data(text(value)),
    },
    Request: class {
      response = { statusCode: 404 };
      load() {
        return Promise.resolve(data(text("")));
      }
    },
    WebView: class {
      loadHTML = () => Promise.resolve();
      present = () => new Promise((done) => setImmediate(done));
      evaluateJavaScript = (code: string) => {
        if (code.includes("kunai.next")) {
          const next = questions.shift();
          return next ? Promise.resolve(next) : new Promise(() => {});
        }
        replies.push(code);
        return Promise.resolve(0);
      };
    },
    Timer: { schedule: (_: number, __: boolean, done: () => void) => done() },
    Script: { complete: () => {} },
  });
  await vm.runInContext(`(async () => {${script}\n})()`, context);
  expect(opened).toEqual([
    "https://youtu.be/abc",
    "https://vimeo.com/123",
    "https://m.youtube.com/watch?v=abc",
  ]);
  expect(replies.some((line) => line.includes("kunai.fail(4,"))).toBe(true);
});

test("stopping between removing the old file and moving .new still leaves a usable copy", async () => {
  const first = await start(site(5, "five"));
  const kept = new Map(first.kept);
  const files = {
    documentsDirectory: () => "/d",
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (path: string) => path === "/d/kunai" || kept.has(path),
    readString: (path: string) => kept.get(path),
    read: (path: string) => {
      const found = kept.get(path);
      return found === undefined ? undefined : data(text(found));
    },
    writeString: (path: string, value: string) => kept.set(path, value),
    write: (path: string, value: Kept) => kept.set(path, value.toRawString()),
    remove: (path: string) => kept.delete(path),
    move: (from: string, to: string) => {
      if (kept.has(to)) throw new Error(`exists ${to}`);
      if (to === "/d/kunai/page.html") throw new Error("stopped midway");
      const found = kept.get(from);
      if (found === undefined) throw new Error(`missing ${from}`);
      kept.set(to, found);
      kept.delete(from);
    },
    isFileStoredIniCloud: () => false,
  };
  const served: Record<string, string> = site(6, "six");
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
      loadHTML = () => Promise.resolve();
      present = () => new Promise((done) => setImmediate(done));
      evaluateJavaScript = (code: string) =>
        code.includes("kunai.next") ? new Promise(() => {}) : Promise.reject(new Error("closed"));
    },
    Timer: { schedule: (_: number, __: boolean, done: () => void) => done() },
    Script: { complete: () => {} },
  });
  await vm.runInContext(`(async () => {${script}\n})()`, context);
  expect(kept.has("/d/kunai/page.html")).toBe(false);
  expect(kept.get("/d/kunai/page.html.new")).toBe("six");
  // Next start recovers directly from page.html.new without failing.
  const next = await start({}, kept);
  expect(next).toMatchObject({ failed: "", shown: ["six"] });
});

test("an interrupted save cannot replace the only recovered library with partial bytes", () => {
  const name = "/d/kunai/library.sqlite";
  const kept = new Map([[name + ".new", "complete"]]);
  const files = {
    documentsDirectory: () => "/d",
    joinPath: (a: string, b: string) => a + "/" + b,
    fileExists: (path: string) => path === "/d/kunai" || kept.has(path),
    read: (path: string) => ({ toBase64String: () => kept.get(path) }),
    write: (path: string) => kept.set(path, "partial"),
    remove: (path: string) => kept.delete(path),
    move: (from: string, to: string) => {
      if (kept.has(to)) throw new Error("already there");
      kept.set(to, kept.get(from) ?? "");
      kept.delete(from);
    },
  };
  const context = vm.createContext({ FileManager: { local: () => files } });
  const { save, load } = vm.runInContext(
    source.slice(0, source.indexOf("async function download")) + "\n({save:keep,load:kept})",
    context,
  );
  expect(() => save("library.sqlite", { toBase64String: () => "whole" })).toThrow();
  expect(load("library.sqlite").toBase64String()).toBe("complete");
});
