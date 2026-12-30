import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readProgress } from "@/app/serve/phone-answers";
import { createPhoneGate } from "@/app/serve/phone-gate";
import type { PhoneRequest } from "@/app/serve/phone-playback-types";
import { createPhoneHandler, listenForPhones } from "@/app/serve/phone-server";
import { changeSettings, readSettings } from "@/app/serve/phone-settings";
import type { PhoneAsked, PhoneProgress } from "@/app/serve/phone-types";
import type { TitleInfo } from "@/domain/types";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { createSavedFiltersStore } from "@/services/persistence/saved-filters";
import { isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { readJsonObject } from "./phone-test-fixtures";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const HOST = "192.168.1.20:8486";
const FILM: TitleInfo = { id: "tmdb:9", type: "movie", name: "Demo Film" };

function harness(sourceResults: readonly PhoneAsked[] = []) {
  const gate = createPhoneGate({ port: () => 8486 });
  let raw = structuredClone(DEFAULT_CONFIG);
  const config = {
    getRaw: () => raw,
    update: async (partial: Partial<typeof raw>) => {
      raw = { ...raw, ...partial };
    },
    save: async () => {},
  };
  const played: PhoneRequest[] = [];
  const reports: PhoneProgress[] = [];
  const errors: string[] = [];
  const changed: unknown[] = [];
  const tempDir = mkdtempSync(join(tmpdir(), "kunai-phone-server-"));
  tempDirs.push(tempDir);
  const savedStore = createSavedFiltersStore(() => join(tempDir, "saved-filters.json"));
  const handle = createPhoneHandler({
    gate,
    hosts: new Set([HOST]),
    closing: new AbortController().signal,
    onError: (error) => errors.push(error),
    savedFilters: savedStore,
    library: {
      home: async () => ({ rows: [] }),
      search: async () => {
        throw new Error("secret path /home/someone");
      },
      similar: async () => null,
      title: async () => null,
      episodes: async () => null,
      marks: async () => null,
      around: async () => null,
      known: (key) => (key === "film" ? { title: FILM, lane: "screen" } : undefined),
      playable: async ({ title }, ref) => ({ title, episode: { ...ref } }),
      providerFor: () => "demo",
      resumeAt: () => 321,
      currentYear: () => 2026,
    },
    playback: {
      play: async (request) => {
        played.push(request);
        return null;
      },
      ready: async () => {},
      elsewhere: () => null,
      media: async () => new Response("video"),
      subtitle: async () => new Response("WEBVTT"),
      asked: () => sourceResults,
      skips: async () => [],
      release: (_device, session) => {
        changed.push(["release", session]);
      },
      progress: (_device, report) => {
        reports.push(report);
        return true;
      },
    },
    shelf: {
      all: async () => ({ saved: [], watched: [] }),
      save: ({ title }, present) => changed.push(["save", title.name, present]),
      tick: async ({ title }, ref, watched) => {
        changed.push(["tick", title.name, ref, watched]);
      },
      forget: ({ title }) => changed.push(["forget", title.name]),
      clearHistory: () => changed.push(["clear-history"]),
    },
    settings: {
      read: () => readSettings(config),
      change: (body) => changeSettings(config, body),
    },
  });
  let cookie = "";
  const ask = async (
    path: string,
    body?: Record<string, string | number | boolean>,
    peer: string | undefined = "192.168.1.31",
  ) => {
    const answer = await handle(
      new Request(`http://${HOST}${path}`, {
        method: body ? "POST" : "GET",
        headers: { host: HOST, origin: `http://${HOST}`, cookie },
        body: body && JSON.stringify(body),
      }),
      peer,
    );
    cookie = answer.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return answer;
  };
  const connect = () => ask("/api/pair", { secret: gate.secret });
  return { gate, ask, connect, played, reports, errors, changed, settings: () => raw };
}

describe("before a phone connects", () => {
  test("a stream's address opens without the cookie, but never as a page of ours", async () => {
    const answer = await harness().ask("/g/token/media");
    expect(await answer.text()).toBe("video");
    expect(answer.headers.get("content-security-policy")).toStartWith("sandbox");
  });

  test("it gets the empty page and nothing else", async () => {
    const { ask, played } = harness();
    expect((await ask("/")).status).toBe(200);
    for (const script of [
      "/app.js",
      "/filters.js",
      "/media.js",
      "/layers.js",
      "/controls.js",
      "/parts.js",
      "/stream.js",
      "/hls.js",
    ])
      expect((await ask(script)).headers.get("content-type")).toStartWith("text/javascript");
    for (const path of ["/api/home", "/api/title?key=film", "/s/x/0", "/api/anything"])
      expect((await ask(path)).status).toBe(401);
    expect((await ask("/api/play", { key: "film" })).status).toBe(401);
    expect(played).toEqual([]);
  });

  test("a wrong code says how many tries are left", async () => {
    const { ask, gate } = harness();
    const code = gate.code === "111111" ? "222222" : "111111";
    const answer = await ask("/api/pair", { code });
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({
      error: "That is not the code. 4 tries left.",
      pair: true,
    });
  });

  test("the cookie cannot be read by a script or sent from another site", async () => {
    const cookie = (await harness().connect()).headers.get("set-cookie");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });
});

describe("after it connects", () => {
  test("an address outside the home gets nothing, even with the cookie", async () => {
    const { ask, connect } = harness();
    await connect();
    expect((await ask("/api/home")).status).toBe(200);
    expect((await ask("/api/home", undefined, "81.2.69.142")).status).toBe(403);
  });

  test("a source timeout does not report that the requested title is missing", async () => {
    const { ask, connect } = harness([{ source: "demo", state: "timeout" }]);
    await connect();
    const timedOut = await ask("/api/play", { key: "film" });
    expect(timedOut.status).toBe(503);
    expect(await timedOut.text()).toContain("didn’t respond");
    const missing = harness([{ source: "demo", state: "nothing" }]);
    await missing.connect();
    expect((await missing.ask("/api/play", { key: "film" })).status).toBe(404);
  });

  test("Play goes on from the saved place unless the page asks for another", async () => {
    const { ask, connect, played } = harness();
    await connect();
    await ask("/api/play", { key: "film" });
    await ask("/api/play", { key: "film", start: 0, avoid: "slow" });
    expect(played[1]?.avoid).toBe("slow");
    expect(played.map(({ start }) => start)).toEqual([321, 0]);
    expect((await ask("/api/play", { key: "../../etc/passwd" })).status).toBe(404);
  });

  test("My list, ticks and the history change only for a title Kunai showed", async () => {
    const { ask, connect, changed } = harness();
    expect((await ask("/api/save", { key: "film", on: true })).status).toBe(401);
    await connect();
    await ask("/api/save", { key: "film", on: true });
    await ask("/api/watched", { key: "film", season: 2, episode: 4, on: false });
    await ask("/api/forget", { key: "film" });
    expect((await ask("/api/save", { key: "film", on: "yes" })).status).toBe(400);
    expect((await ask("/api/forget", { key: "made up" })).status).toBe(404);
    expect(changed).toEqual([
      ["save", "Demo Film", true],
      ["tick", "Demo Film", { season: 2, episode: 4 }, false],
      ["forget", "Demo Film"],
    ]);
  });

  test("a subtitle setting changes only its own kind, and nonsense changes nothing", async () => {
    const { ask, connect, settings } = harness();
    await connect();
    const answer = await ask("/api/settings", { movieSubtitles: "fr", animeAudio: "dub" });
    expect(await answer.json()).toMatchObject({
      movieSubtitles: "fr",
      seriesSubtitles: DEFAULT_CONFIG.seriesLanguageProfile.subtitle,
      animeSubtitles: DEFAULT_CONFIG.animeLanguageProfile.subtitle,
      animeAudio: "dub",
    });
    const { movieLanguageProfile, seriesLanguageProfile, animeLanguageProfile } = settings();
    expect(movieLanguageProfile.subtitle).toBe("fr");
    expect(seriesLanguageProfile.subtitle).toBe(DEFAULT_CONFIG.seriesLanguageProfile.subtitle);
    expect(animeLanguageProfile).toMatchObject({
      subtitle: DEFAULT_CONFIG.animeLanguageProfile.subtitle,
      audio: "dub",
    });
    for (const on of [true, false]) {
      const change = { skipFillerEpisodes: on, skipRecapEpisodes: on };
      expect(await (await ask("/api/settings", change)).json()).toMatchObject(change);
      expect(settings()).toMatchObject(change);
    }
    const before = settings();
    for (const [name, value] of [
      ["subtitles", "fr"],
      ["movieSubtitles", "../x"],
      ["seriesSubtitles", "123"],
      ["animeSubtitles", "english"],
      ["animeAudio", "loud"],
      ["autoNext", "on"],
      ["skipFillerEpisodes", 1],
    ] as const)
      expect((await ask("/api/settings", { [name]: value })).status).toBe(400);
    expect(settings()).toEqual(before);
  });

  test("quality, audio, skip recap/credits, anime titles and clear history validate strictly", async () => {
    const { ask, connect, settings, changed } = harness();
    await connect();
    const ok = await ask("/api/settings", {
      movieQuality: "720p",
      seriesQuality: "1080p",
      animeQuality: "480p",
      movieAudio: "es",
      seriesAudio: "dub",
      animeTitlePreference: "romaji",
      skipRecap: true,
      skipCredits: true,
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      movieQuality: "720p",
      seriesQuality: "1080p",
      animeQuality: "480p",
      movieAudio: "es",
      seriesAudio: "dub",
      animeTitlePreference: "romaji",
      skipRecap: true,
      skipCredits: true,
    });
    expect(settings().movieLanguageProfile).toMatchObject({ quality: "720p", audio: "es" });
    expect(settings().seriesLanguageProfile).toMatchObject({ quality: "1080p", audio: "dub" });
    expect(settings().animeLanguageProfile.quality).toBe("480p");
    expect(settings().animeTitlePreference).toBe("romaji");
    const before = settings();
    for (const [name, value] of [
      ["movieQuality", "8k"],
      ["seriesQuality", "auto"],
      ["animeQuality", 1080],
      ["movieAudio", "english"],
      ["seriesAudio", "../bad"],
      ["animeTitlePreference", "klingon"],
      ["skipRecap", "yes"],
      ["skipCredits", 1],
    ] as const)
      expect((await ask("/api/settings", { [name]: value })).status).toBe(400);
    expect(settings()).toEqual(before);
    expect((await ask("/api/clear-history", {})).status).toBe(400);
    expect(changed).toEqual([]);
    expect((await ask("/api/clear-history", { confirm: true })).status).toBe(200);
    expect(changed).toEqual([["clear-history"]]);
  });

  test("a failure does not show the phone what broke inside", async () => {
    const { ask, connect, errors } = harness();
    await connect();
    const answer = await ask("/api/search?q=dune");
    expect(answer.status).toBe(502);
    expect(await answer.text()).not.toContain("someone");
    expect(errors).toHaveLength(1);
  });

  test("a report that makes no sense is refused", async () => {
    const { ask, connect, reports } = harness();
    await connect();
    const good = { session: "s", position: 90, duration: 60, state: "playing", order: 1 };
    expect((await ask("/api/progress", good)).status).toBe(200);
    // A position past the end would finish something nobody finished.
    expect(reports).toEqual([
      { session: "s", position: 60, duration: 60, state: "playing", order: 1 },
    ]);
    expect((await ask("/api/progress", { ...good, position: -1 })).status).toBe(400);
    expect(readProgress({ ...good, state: "exploded" })).toBeNull();
    expect(readProgress({ ...good, order: 0 })).toBeNull();
    expect(readProgress({ ...good, duration: Number.NaN })).toBeNull();
  });

  test("filters, categories and saved filters validate input and round-trip", async () => {
    const { ask, connect } = harness();
    await connect();

    // Invalid lanes, pages, and custom years are refused with 400.
    expect((await ask("/api/filters?lane=youtube")).status).toBe(400);
    expect((await ask("/api/filters?lane=screen&year=notayear")).status).toBe(400);
    expect((await ask("/api/categories?lane=bogus")).status).toBe(400);
    expect((await ask("/api/search?q=dune&page=0")).status).toBe(400);
    expect((await ask("/api/search?q=dune&page=99")).status).toBe(400);
    expect((await ask("/api/search?q=dune&lane=other")).status).toBe(400);

    const filters = await readJsonObject(await ask("/api/filters?lane=screen&f=type:movie"));
    const groupKeys = Array.isArray(filters.groups)
      ? filters.groups.flatMap((g) => (isJsonObject(g) && isJsonString(g.key) ? [g.key] : []))
      : [];
    expect(groupKeys).toContain("maxMinutes");

    // Save, list in categories, rename, remove — rejecting bogus values.
    expect(
      (await ask("/api/saved-filters", { lane: "screen", f: "genre:madeup", name: "Bad" })).status,
    ).toBe(400);
    expect(
      (await ask("/api/saved-filters", { lane: "screen", f: "type:movie", name: "   " })).status,
    ).toBe(400);
    const created = await readJsonObject(
      await ask("/api/saved-filters", {
        lane: "screen",
        f: "type:movie genre:horror,-comedy rating:8",
        name: "Scary nights",
      }),
    );
    const createdItem = isJsonObject(created.item) ? created.item : null;
    expect(createdItem?.name).toBe("Scary nights");
    const createdId = isJsonString(createdItem?.id) ? createdItem.id : "";
    expect(createdId).not.toBe("");

    const cats = await readJsonObject(await ask("/api/categories?lane=screen"));
    const yours = Array.isArray(cats.sections)
      ? cats.sections.find((s) => isJsonObject(s) && s.id === "yours")
      : undefined;
    const yoursItems =
      isJsonObject(yours) && Array.isArray(yours.items)
        ? yours.items.flatMap((item: JsonValue) =>
            isJsonObject(item) && isJsonString(item.name) ? [item.name] : [],
          )
        : [];
    expect(yoursItems).toEqual(["Scary nights"]);

    const renamed = await readJsonObject(
      await ask("/api/saved-filters/rename", { id: createdId, name: "Late horror" }),
    );
    expect(isJsonObject(renamed.item) ? renamed.item.name : undefined).toBe("Late horror");
    expect((await ask("/api/saved-filters/rename", { id: "missing", name: "Other" })).status).toBe(
      404,
    );

    expect((await ask("/api/saved-filters/remove", { id: createdId })).status).toBe(200);
    expect((await ask("/api/saved-filters/remove", { id: createdId })).status).toBe(404);
    const after = await readJsonObject(await ask("/api/categories?lane=screen"));
    const afterHasYours =
      Array.isArray(after.sections) &&
      after.sections.some((s) => isJsonObject(s) && s.id === "yours");
    expect(afterHasYours).toBe(false);
  });
});

test("it opens only the addresses it was given, on one port", async () => {
  const peers: (string | undefined)[] = [];
  const server = listenForPhones({
    addresses: ["127.0.0.1"],
    port: 0,
    handler: async (_request, peer) => {
      peers.push(peer);
      return new Response("hello");
    },
  });
  try {
    expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe("hello");
    expect(peers).toEqual(["127.0.0.1"]);
  } finally {
    await server.stop();
  }
});

test("only paired devices can release a named media session", async () => {
  const { ask, connect, changed } = harness();
  expect((await ask("/api/release", { session: "first" })).status).toBe(401);
  await connect();
  expect((await ask("/api/release", {})).status).toBe(400);
  expect((await ask("/api/release", { session: "first" })).status).toBe(200);
  expect(changed).toEqual([["release", "first"]]);
});

test("chunked POST bodies over 8 KiB are refused with 413 on /api/pair and /api/settings", async () => {
  const gate = createPhoneGate({ port: () => 8486 });
  const hosts = new Set<string>();
  const raw = structuredClone(DEFAULT_CONFIG);
  const config = {
    getRaw: () => raw,
    update: async () => {},
    save: async () => {},
  };
  const handler = createPhoneHandler({
    gate,
    hosts,
    closing: new AbortController().signal,
    library: {
      home: async () => ({ rows: [] }),
      search: async () => ({ cards: [], failed: false }),
      similar: async () => null,
      title: async () => null,
      episodes: async () => null,
      marks: async () => null,
      around: async () => null,
      known: () => undefined,
      playable: async ({ title }, ref) => ({ title, episode: { ...ref } }),
      providerFor: () => "demo",
      resumeAt: () => 0,
    },
    playback: {
      play: async () => null,
      ready: async () => {},
      elsewhere: () => null,
      media: async () => new Response("video"),
      subtitle: async () => new Response("WEBVTT"),
      asked: () => [],
      skips: async () => [],
      release: () => {},
      progress: () => true,
    },
    shelf: {
      all: async () => ({ saved: [], watched: [] }),
      save: () => {},
      tick: async () => {},
      forget: () => {},
      clearHistory: () => {},
    },
    settings: {
      read: () => readSettings(config),
      change: (body) => changeSettings(config, body),
    },
  });
  const server = listenForPhones({
    addresses: ["127.0.0.1"],
    port: 0,
    handler,
  });
  const host = `127.0.0.1:${server.port}`;
  hosts.add(host);
  const chunked = (payload: string) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoded = new TextEncoder().encode(payload);
        for (let offset = 0; offset < encoded.length; offset += 2048) {
          controller.enqueue(encoded.subarray(offset, offset + 2048));
        }
        controller.close();
      },
    });
  try {
    const bigPair = JSON.stringify({ code: "123456", pad: "x".repeat(64 * 1024) });
    const pairRes = await fetch(`http://${host}/api/pair`, {
      method: "POST",
      headers: { host, origin: `http://${host}`, "content-type": "application/json" },
      body: chunked(bigPair),
    });
    expect(pairRes.status).toBe(413);
    expect(await pairRes.json()).toEqual({ error: "That file is too large." });

    const paired = await fetch(`http://${host}/api/pair`, {
      method: "POST",
      headers: { host, origin: `http://${host}`, "content-type": "application/json" },
      body: JSON.stringify({ secret: gate.secret }),
    });
    expect(paired.status).toBe(200);
    const cookie = paired.headers.get("set-cookie")?.split(";")[0] ?? "";

    const bigSettings = JSON.stringify({ movieSubtitles: "en", pad: "y".repeat(64 * 1024) });
    const settingsRes = await fetch(`http://${host}/api/settings`, {
      method: "POST",
      headers: { host, origin: `http://${host}`, cookie, "content-type": "application/json" },
      body: chunked(bigSettings),
    });
    expect(settingsRes.status).toBe(413);
    expect(await settingsRes.json()).toEqual({ error: "That file is too large." });
  } finally {
    await server.stop();
  }
});
