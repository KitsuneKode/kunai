import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLiveSources } from "@/services/providers/live-sources";
import { runProvidersCommand } from "@/services/providers/run-providers-command";
import {
  activeSourcePack,
  loadActiveSourcePack,
  readSourcePackState,
  resetSourcePack,
  rollbackSourcePack,
  updateSourcePack,
  type SourcePackStore,
} from "@/services/providers/source-pack";
import { createSourceUpdates, loadAddedSources } from "@/services/providers/source-updates";
import {
  createProviderRuntimeContext,
  ProviderResolveFailureError,
  type CoreProviderModule,
} from "@kunai/core";
import {
  effectiveVidrockApiBase,
  setActiveProviderHotfixManifest,
  vidrockProviderModule,
} from "@kunai/providers";
import {
  sourcePackFileName,
  type SignedSourcePackManifest,
  type SourcePackManifest,
} from "@kunai/providers/pack";
import type { JsonValue } from "@kunai/types";

import {
  buildSourcePack,
  importsMissingFromHost,
  signSourcePack,
} from "../../../../../../scripts/source-pack";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_KEY = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const BUNDLED = 1_000;
const START = 1_800_000_000_000;

let root: string;
let served: Map<string, string | Uint8Array<ArrayBuffer>>;
let requests: string[];
let clock: number;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kunai-source-pack-"));
  served = new Map();
  requests = [];
  clock = START;
});
afterEach(() => {
  setActiveProviderHotfixManifest(null);
  rmSync(root, { recursive: true, force: true });
});

function store(overrides: Partial<SourcePackStore> = {}): SourcePackStore {
  return {
    dir: join(root, "cache"),
    statePath: join(root, "config", "source-pack.json"),
    publicKey: PUBLIC_KEY,
    bundledRevision: BUNDLED,
    urlFor: (file) => `https://sources.example/${file}`,
    fetchImpl: async (url) => {
      const name = url.slice(url.lastIndexOf("/") + 1);
      requests.push(name);
      const body = served.get(name);
      return body === undefined ? new Response("", { status: 404 }) : new Response(body);
    },
    now: () => clock,
    ...overrides,
  };
}

const manifestOf = (id: string) => ({
  id,
  displayName: id,
  domain: `${id}.example`,
  mediaKinds: ["movie"],
  capabilities: [],
  runtimePorts: [],
});

// Keep the program fixed. Bun emits the fixture as a literal from a JSON
// compiler definition, so names and error messages never become source text.
function script(says: string, id = "vidlink"): string {
  const compiler = new Bun.Transpiler({
    loader: "js",
    define: { FIXTURE: JSON.stringify({ id, manifest: manifestOf(id), says }) },
  });
  return compiler.transformSync(`
    const fixture = FIXTURE;
    kunaiHost.provide(async () => [{
      providerId: fixture.id,
      manifest: fixture.manifest,
      resolve: async () => { throw new Error(fixture.says); }
    }]);
  `);
}

function publish(
  revision: number,
  code: string,
  change: Partial<SourcePackManifest> = {},
): SignedSourcePackManifest {
  const manifest: SourcePackManifest = {
    schemaVersion: 1,
    api: 1,
    revision,
    file: sourcePackFileName(revision),
    sha256: createHash("sha256").update(code).digest("hex"),
    commit: "a".repeat(40),
    sources: ["vidlink"],
    ...change,
  };
  const signed = signSourcePack(manifest, PRIVATE_PEM, PUBLIC_KEY);
  served.set("sources.json", JSON.stringify(signed));
  served.set(manifest.file, Bun.gzipSync(Buffer.from(code)));
  return signed;
}

/** What the first source says: the fakes here answer by failing with that text. */
async function answer(
  modules: readonly CoreProviderModule[] | undefined,
): Promise<string | undefined> {
  try {
    // SAFETY: the fakes ignore both arguments.
    await modules?.[0]?.resolve({} as never, {} as never);
  } catch (error) {
    return error instanceof Error ? error.message : undefined;
  }
  return undefined;
}

test("a signed newer pack is downloaded, runs, and is still there on the next start", async () => {
  publish(2_000, script("fixed"));
  const update = await updateSourcePack(store());
  expect(update.status).toBe("updated");
  expect(await answer((await loadActiveSourcePack(store()))?.modules)).toBe("fixed");

  requests = [];
  expect((await updateSourcePack(store())).status).toBe("current");
  expect(requests).toEqual(["sources.json"]);
});

test("a source fixture keeps quotes and line breaks as data", async () => {
  const words = 'Line one "in quotes"\nLine two \\\\';
  publish(2000, script(words));
  expect((await updateSourcePack(store())).status).toBe("updated");
  expect(await answer((await loadActiveSourcePack(store()))?.modules)).toBe(words);
});

test("nothing runs unless the release key signed exactly those bytes", async () => {
  const signed = publish(2_000, script("fixed"));

  const other = generateKeyPairSync("ed25519").publicKey;
  const wrongKey = other.export({ type: "spki", format: "der" }).toString("base64");
  expect(await updateSourcePack(store({ publicKey: wrongKey }))).toMatchObject({
    status: "failed",
    reason: "The source update is not signed by Kunai",
  });

  served.set(signed.manifest.file, Bun.gzipSync(Buffer.from(script("evil"))));
  expect(await updateSourcePack(store())).toMatchObject({
    status: "failed",
    reason: "The source update did not match its signature",
  });

  served.set(
    "sources.json",
    JSON.stringify({ ...signed, manifest: { ...signed.manifest, sources: ["vidlink", "x"] } }),
  );
  expect((await updateSourcePack(store())).status).toBe("failed");
  expect(await loadActiveSourcePack(store())).toBeNull();
});

test("a script changed on disk after it was installed is ignored", async () => {
  publish(2_000, script("fixed"));
  await updateSourcePack(store());
  writeFileSync(join(root, "cache", "2000.js"), script("evil"));
  expect(await loadActiveSourcePack(store())).toBeNull();
});

test("the bundled sources win when they are as new, and when the app is a source checkout", async () => {
  publish(BUNDLED, script("same age"));
  expect((await updateSourcePack(store())).status).toBe("current");

  publish(2_000, script("fixed"));
  await updateSourcePack(store());
  // The app was updated past the pack.
  expect(activeSourcePack(store({ bundledRevision: 2_000 }))).toBeNull();
  expect(activeSourcePack(store({ bundledRevision: null }))).toBeNull();
  requests = [];
  expect((await updateSourcePack(store({ bundledRevision: null }), { asked: true })).status).toBe(
    "skipped",
  );
  expect(requests).toEqual([]);
});

test("a pack that fails is refused once and never tried again", async () => {
  publish(2_000, "throw new Error('broken')");
  expect(await updateSourcePack(store())).toMatchObject({ status: "failed", reason: "broken" });
  requests = [];
  expect(await updateSourcePack(store(), { asked: true })).toMatchObject({
    reason: "The newest sources did not start on this computer",
  });
  expect(requests).toEqual(["sources.json"]);

  publish(2_001, script("repaired"));
  expect((await updateSourcePack(store())).status).toBe("updated");
});

test("a source without what the app reads at start is refused, not started", async () => {
  const bare = `kunaiHost.provide(async () => [{ providerId: "newsource",
    manifest: { id: "newsource" }, resolve: async () => null }]);`;
  publish(2_000, bare, { sources: ["newsource"] });
  expect(await updateSourcePack(store())).toMatchObject({
    status: "failed",
    reason: "newsource is not a usable source",
  });
  expect(await loadAddedSources(store(), [fake("bundled")])).toEqual([]);
});

test("a rollback during an automatic update wins over it", async () => {
  publish(2_000, script("first"));
  await updateSourcePack(store());
  publish(3_000, script("second"));
  const slow = store();
  const update = await updateSourcePack({
    ...slow,
    fetchImpl: async (url, init) => {
      if (url.includes("3000")) await rollbackSourcePack(store());
      return slow.fetchImpl(url, init);
    },
  });
  expect(update.status).toBe("skipped");
  expect(activeSourcePack(store())).toBeNull();
  expect(readSourcePackState(store())).toMatchObject({ hold: true, refused: null });
});

test("a pack must hold the sources it is signed for, and no built-in it was not given", async () => {
  publish(2_000, script("fixed", "other"));
  expect((await updateSourcePack(store())).status).toBe("failed");
  publish(2_001, `kunaiHost.require("child_process");`);
  expect(await updateSourcePack(store())).toMatchObject({
    reason: "the app gives packs no child_process",
  });
  publish(2_002, "Bun.file('/etc/hostname'); " + script("fixed"));
  expect((await updateSourcePack(store())).status).toBe("failed");
});

test("an older signed pack is not accepted back, even after the cache is cleared", async () => {
  const old = publish(2_000, script("old"));
  publish(3_000, script("new"));
  await updateSourcePack(store());
  rmSync(join(root, "cache"), { recursive: true });

  served.set("sources.json", JSON.stringify(old));
  expect(await updateSourcePack(store(), { asked: true })).toMatchObject({
    reason: "The server offered older sources than you already had",
  });
});

test("rollback goes back one pack, then to the bundled sources, and stays there", async () => {
  publish(2_000, script("first"));
  await updateSourcePack(store());
  publish(3_000, script("second"));
  await updateSourcePack(store());

  expect(await rollbackSourcePack(store())).toBe("previous");
  expect(await answer((await loadActiveSourcePack(store()))?.modules)).toBe("first");
  expect((await updateSourcePack(store())).status).toBe("skipped");
  expect(await rollbackSourcePack(store())).toBe("bundled");
  expect(await rollbackSourcePack(store())).toBe("none");
  expect(activeSourcePack(store())).toBeNull();

  expect((await updateSourcePack(store(), { asked: true })).status).toBe("updated");
  expect(readSourcePackState(store()).hold).toBe(false);
});

test("reset removes every script; a new update keeps only two", async () => {
  for (const revision of [2_000, 3_000, 4_000]) {
    publish(revision, script(String(revision)));
    await updateSourcePack(store());
  }
  expect(readdirSync(join(root, "cache")).sort()).toEqual(["3000.js", "4000.js"]);
  expect(await resetSourcePack(store())).toBe(true);
  expect(await loadActiveSourcePack(store())).toBeNull();
  expect(readSourcePackState(store()).highestRevision).toBe(4_000);
});

test("a pack for another app version is left alone, and only a person hears why", async () => {
  publish(2_000, script("future"), { api: 2 });
  expect((await updateSourcePack(store())).status).toBe("current");
  expect(await updateSourcePack(store(), { asked: true })).toMatchObject({
    reason: "The newest sources need a newer Kunai. Run kunai upgrade",
  });
});

function fake(says: string, extra: Partial<CoreProviderModule> = {}): CoreProviderModule {
  return {
    providerId: "vidlink",
    manifest: { ...vidrockProviderModule.manifest, displayName: says },
    resolve: () => Promise.reject(new Error(says)),
    ...extra,
  };
}

test("a running call finishes on its version; the next call uses the new one", async () => {
  const gate = Promise.withResolvers<void>();
  const live = createLiveSources(
    [
      fake("bundled", {
        resolve: async () => {
          await gate.promise;
          throw new Error("bundled");
        },
      }),
    ],
    async () => {},
  );
  const [source] = live.modules;
  expect(source?.search).toBeUndefined();
  const running = answer(live.modules);
  await Promise.resolve();
  live.use([fake("updated", { search: async () => [] }), fake("unknown", { providerId: "new" })]);
  gate.resolve();
  expect(await running).toBe("bundled");
  expect(await answer(live.modules)).toBe("updated");
  expect(source?.manifest.displayName).toBe("updated");
  expect(source?.search).toBeFunction();
  expect(live.modules).toHaveLength(1);
  live.use([]);
  expect(source?.manifest.displayName).toBe("bundled");
});

test("a source the app never shipped joins at the next start, and goes when the update does", async () => {
  const bundled = [fake("bundled")];
  const start = async () =>
    createSourceUpdates({
      bundled,
      added: await loadAddedSources(store(), bundled),
      store: store(),
      automatic: () => true,
      offline: () => false,
    });
  const ids = (updates: Awaited<ReturnType<typeof start>>) =>
    updates.modules.map(({ providerId }) => providerId);

  publish(2_000, script("fixed"));
  const first = await start();
  await first.refresh("asked");
  expect(ids(await start())).toEqual(["vidlink"]);

  publish(3_000, script("hello", "newsource"), { sources: ["newsource"] });
  expect((await first.refresh("asked")).status).toBe("updated");
  expect(ids(first)).toEqual(["vidlink"]);
  expect(await answer(first.modules)).toBe("bundled");

  const second = await start();
  expect(ids(second)).toEqual(["vidlink", "newsource"]);
  expect(await answer(second.modules.slice(1))).toBe("hello");

  await second.rollback();
  // Not only its searches: what it found before must not play either.
  expect(second.has("newsource")).toBe(false);
  expect(second.has("vidlink")).toBe(true);
  expect(await answer(second.modules.slice(1))).toContain("taken back");
  expect(ids(await start())).toEqual(["vidlink"]);
});

test("an update undone by another Kunai is gone at the first call", async () => {
  publish(2_000, script("hello", "newsource"), { sources: ["newsource"] });
  await updateSourcePack(store());
  const bundled = [fake("bundled")];
  const updates = createSourceUpdates({
    bundled,
    added: await loadAddedSources(store(), bundled),
    store: store(),
    automatic: () => true,
    offline: () => false,
  });
  await rollbackSourcePack(store());
  expect(await answer(updates.modules.slice(1))).toContain("taken back");
});

test("a retired source does not come back with an update", async () => {
  publish(2_000, script("old", "vidking"), { sources: ["vidking"] });
  await updateSourcePack(store());
  expect(await loadAddedSources(store(), [fake("bundled")])).toEqual([]);
});

test("the app applies an update at once, checks at most every few hours, and obeys the setting", async () => {
  let automatic = true;
  let offline = false;
  const updates = createSourceUpdates({
    bundled: [fake("bundled")],
    store: store(),
    automatic: () => automatic,
    offline: () => offline,
  });
  expect(await answer(updates.modules)).toBe("bundled");

  publish(2_000, script("fixed"));
  offline = true;
  expect((await updates.refresh("asked")).status).toBe("skipped");
  offline = false;
  automatic = false;
  expect((await updates.refresh("background")).status).toBe("skipped");
  expect((await updates.refresh("source-down")).status).toBe("skipped");
  expect(requests).toEqual([]);

  automatic = true;
  expect((await updates.refresh("background")).status).toBe("updated");
  expect(await answer(updates.modules)).toBe("fixed");
  expect(updates.revision()).toBe(2_000);

  publish(3_000, script("fixed again"));
  expect((await updates.refresh("background")).status).toBe("skipped");
  clock += 16 * 60 * 1000;
  expect((await updates.refresh("source-down")).status).toBe("updated");

  expect(await updates.rollback()).toBe("previous");
  expect(await answer(updates.modules)).toBe("fixed");
  expect(await updates.rollback()).toBe("bundled");
  expect(await answer(updates.modules)).toBe("bundled");
});

test("kunai providers: update, verify, rollback and reset cover the pack", async () => {
  const run = async (subcommand: string) => {
    let output = "";
    const code = await runProvidersCommand({
      subcommand,
      json: true,
      cachePath: join(root, "manifest.json"),
      sourcePack: store(),
      // Nothing is published on the hotfix channel, which is its normal state.
      fetchImpl: async () => new Response("", { status: 404 }),
      write: (text) => {
        output += text;
      },
    });
    // SAFETY: JSON.parse returns JSON values; every field is asserted below.
    return { code, answer: JSON.parse(output) as JsonValue };
  };

  publish(2_000, script("fixed"));
  expect(await run("update")).toMatchObject({
    code: 0,
    answer: { ok: true, sourcePack: { status: "updated", revision: 2_000 } },
  });
  expect((await run("verify")).answer).toMatchObject({
    sourcePack: {
      supported: true,
      status: "active",
      revision: 2_000,
      bundledRevision: BUNDLED,
      sources: ["vidlink"],
    },
  });
  expect(await run("rollback")).toMatchObject({
    code: 0,
    answer: { ok: true, sourcePack: { status: "bundled", revision: null } },
  });
  // Asking again takes the update back; a reset removes it for good.
  expect((await run("update")).answer).toMatchObject({ sourcePack: { status: "updated" } });
  expect((await run("reset")).answer).toMatchObject({ ok: true, sourcePackRemoved: true });
  expect((await run("verify")).answer).toMatchObject({ sourcePack: { status: "bundled" } });

  // A failed download is an error with a reason, never a quiet success.
  served.set("sources-2000.js.gz", "not gzip");
  const failed = await run("update");
  expect(failed.code).toBe(1);
  expect(failed.answer).toMatchObject({ ok: false, sourcePack: { status: "failed" } });
});

test("the real pack: every source loads, and shares hotfixes and errors with the app", async () => {
  const built = await buildSourcePack({ commit: "b".repeat(40), revision: 2_000 });
  const signed = signSourcePack(built.manifest, PRIVATE_PEM, PUBLIC_KEY);
  served.set("sources.json", JSON.stringify(signed));
  served.set(built.manifest.file, built.gzip);
  const update = await updateSourcePack(store());
  if (update.status !== "updated") throw new Error(JSON.stringify(update));
  expect(update.modules.map((module) => module.providerId)).toEqual([...built.manifest.sources]);

  const vidrock = update.modules.find((module) => module.providerId === "vidrock");
  expect(vidrock).not.toBe(vidrockProviderModule);
  let fetched = 0;
  const watch = async () => {
    try {
      return await vidrock?.resolve(
        {
          title: { id: "438631", kind: "movie", title: "Dune" },
          mediaKind: "movie",
          intent: "play",
          allowedRuntimes: ["direct-http"],
        },
        createProviderRuntimeContext({
          providerId: "vidrock",
          fetch: {
            runtime: "direct-http",
            fetch: async () => {
              fetched += 1;
              return new Response("", { status: 404 });
            },
          },
        }),
      );
    } catch (error) {
      return error;
    }
  };
  await watch();
  expect(fetched).toBeGreaterThan(0);

  // The app retires the host; the pack's own copy must see it and send nothing.
  fetched = 0;
  setActiveProviderHotfixManifest({
    schemaVersion: 1,
    revision: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "9999-01-01T00:00:00.000Z",
    providers: { vidrock: { deadServers: [effectiveVidrockApiBase()] } },
  });
  const outcome = await watch();
  expect(fetched).toBe(0);
  if (outcome instanceof Error) expect(outcome).toBeInstanceOf(ProviderResolveFailureError);
});

test("the build refuses what installed apps would not have", () => {
  expect(importsMissingFromHost(`import { createHash, scryptSync } from "node:crypto";`)).toEqual([
    "node:crypto scryptSync",
  ]);
  expect(importsMissingFromHost(`import * as fs from "node:fs";`)).toEqual(["node:fs (* as fs)"]);
  expect(importsMissingFromHost(`const x = await import("node:os");`)).toEqual([
    "node:os (loaded with import())",
  ]);
  expect(
    importsMissingFromHost(
      `import type { X } from "bun";\nimport { posix as p } from "node:path";`,
    ),
  ).toEqual([]);
});
