import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { openBrowseShell } from "@/app-shell/open-browse-shell";
import { clearDiscoveryListCache } from "@/app/discover/discovery-lists";
import { SearchPhase } from "@/app/search/SearchPhase";
import type { Container } from "@/container";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";
import type { SearchResult } from "@/domain/types";
import type { Logger } from "@/infra/logger/Logger";
import { clearTmdbSessionCache } from "@/services/catalog/tmdb-proxy";
import { Connectivity } from "@/services/network/Connectivity";
import { flushSearchHistory, getSearchHistory } from "@/services/persistence/search-history";
import type { searchTitles } from "@/services/search/SearchRoutingService";
import { isJsonString } from "@kunai/types";

import { applyStorageRootEnv } from "../../../helpers/storage-env";

type Browse = typeof openBrowseShell<SearchResult>;
const logger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
  child: () => logger,
};
const cleanups: (() => void)[] = [];
afterEach(async () => {
  await flushSearchHistory();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function session(offline = false) {
  const dir = mkdtempSync(join(tmpdir(), "filter-session-"));
  const restore = applyStorageRootEnv(dir);
  cleanups.push(() => {
    restore();
    rmSync(dir, { recursive: true, force: true });
  });
  const stateManager = new SessionStateManagerImpl({ logger });
  const lookups: string[] = [];
  const provider = {
    metadata: { id: "videasy", isAnimeProvider: false, isYoutubeProvider: false },
  };
  // SAFETY: the phase uses only these local services on the search and remount paths.
  const container = {
    stateManager,
    logger,
    connectivity: new Connectivity(() => offline),
    workControl: { beginLaunch() {}, endLaunch() {} },
    catalogIdentityService: {
      enrich: async ({ id }: { id: string }) => {
        lookups.push(id);
        return {};
      },
    },
    updateService: { currentVersion: "0.4.1" },
    diagnosticsService: { record() {} },
    config: {
      offlineMode: offline,
      animeLanguageProfile: {},
      youtubeMetadata: {},
      getRaw: () => ({}),
    },
    searchRegistry: { getDefault: () => ({ metadata: { id: "tmdb" } }) },
    providerRegistry: {
      get: () => provider,
      getAll: () => [provider],
      getDefaultForMode: () => provider,
    },
    queueService: { getUnplayed: () => [], getAll: () => [] },
    releaseProgressCache: {
      summarizeActive: () => ({ episodeCount: 0, titleCount: 0 }),
      getByTitleIds: () => new Map(),
    },
    offlineAssetService: {
      listNextReadyByTitleCursors: () => [],
      listAllAssets: () =>
        ["movie", "series"].map((mediaKind) => ({
          titleId: mediaKind,
          titleName: "Dune",
          state: "ready",
          mediaKind,
          updatedAt: "2026-01-01",
        })),
    },
    historyRepository: { listLatestByTitle: () => [] },
    followedTitleRepository: { get: () => undefined },
    resultEnrichmentService: { enrichResults: async () => new Map() },
  } as unknown as Container;
  const queries: string[] = [];
  const answer: typeof searchTitles = async (input) => {
    if (isJsonString(input)) throw new Error("expected a parsed search");
    queries.push(input.query);
    return {
      results:
        input.filters.type === "series" && !input.query
          ? []
          : [
              {
                id: input.query,
                title: input.query,
                type: input.filters.type === "series" ? "series" : "movie",
                year: "2022",
                overview: "",
                posterPath: null,
              },
            ],
      resolvedLane: "series",
      sourceId: "tmdb",
      sourceName: "TMDB",
      strategy: "registry",
      evidence: { upstream: [], local: ["type"], unsupported: [] },
    };
  };
  const run = async (
    initialQuery: string,
    openBrowseShell: Browse,
    search: typeof searchTitles = answer,
  ) => {
    const result = await new SearchPhase({ openBrowseShell, searchTitles: search }).execute(
      { initialQuery },
      { container, signal: new AbortController().signal },
    );
    expect(result.status).toBe("cancelled");
  };
  return { run, answer, container, lookups, queries, state: () => stateManager.getState() };
}

test("late answers cannot replace the next filtered search or its history", async () => {
  const s = session();
  const old = Promise.withResolvers<void>();
  let first: AbortSignal | undefined;
  await s.run(
    "",
    async (input) => {
      const a = input.onSearch("old type:movie").catch(() => undefined);
      await input.onSearch("new type:series");
      old.resolve();
      await a;
      return { type: "cancelled" };
    },
    async (q, ctx) => {
      if (!isJsonString(q) && q.query === "old") {
        first = ctx.signal;
        await old.promise;
      }
      return s.answer(q, ctx);
    },
  );
  expect(s.state().searchResults.map((r) => r.title)).toEqual(["new"]);
  expect(first?.aborted).toBe(true);
  expect(getSearchHistory("series")).toEqual(["new type:series"]);
});

test("offline bootstrap and Enter search local words, then filter before a pick", async () => {
  const s = session(true);
  const rows: string[][] = [];
  await s.run("Dune type:movie", async (input) => {
    rows.push((input.initialResults ?? []).map((r) => r.value.id));
    for (const q of ["Dune type:series", "type:movie downloaded:true"]) {
      rows.push((await input.onSearch(q)).options.map((r) => r.value.id));
    }
    return { type: "cancelled" };
  });
  expect(s.queries).toEqual([]);
  expect(rows).toEqual([["movie"], ["series"], ["movie"]]);
  expect(s.state().searchResults.map((r) => r.id)).toEqual(["movie"]);
});

test("a changed panel query remounts with its own rows even when save bypasses Enter", async () => {
  const s = session();
  const rows: string[][] = [];
  await s.run("dune type:movie", async (input) => {
    rows.push((input.initialResults ?? []).map((r) => r.value.type));
    if (rows.length === 1) {
      input.onFiltersEvent?.({ applied: true, query: "dune type:series" });
      return { type: "cancelled", displaced: true };
    }
    return { type: "cancelled" };
  });
  expect(rows).toEqual([["movie"], ["series"]]);
});

test("bootstrap records the whole search and filter-only categories", async () => {
  const s = session();
  for (const q of ["dune type:movie", "genre:horror"])
    await s.run(q, async () => ({ type: "cancelled" }));
  expect(getSearchHistory("series")).toEqual(["genre:horror", "dune type:movie"]);
});

test("remounting a completed empty search does not start it again", async () => {
  const s = session();
  let mounts = 0;
  await s.run("type:series", async () => ({
    type: "cancelled",
    displaced: ++mounts === 1 ? true : undefined,
  }));
  expect(s.queries).toEqual([""]);
});

test("Esc discards a pending query even if its provider later rejects", async () => {
  const s = session();
  const hold = Promise.withResolvers<void>();
  const request = new AbortController();
  let mounts = 0;
  await s.run(
    "",
    async (input) => {
      if (++mounts === 1) {
        const pending = input.onSearch("old type:movie", request.signal).catch(() => undefined);
        request.abort();
        hold.reject(new Error("catalog failed"));
        await pending;
        return { type: "cancelled", displaced: true };
      }
      return { type: "cancelled" };
    },
    async (q, ctx) => {
      await hold.promise;
      return s.answer(q, ctx);
    },
  );
  expect(s.state()).toMatchObject({ searchQuery: "", searchResults: [], searchState: "idle" });
  expect(getSearchHistory("series")).toEqual([]);
});

test("clearing a panel query removes the previous results on remount", async () => {
  const s = session();
  let mounts = 0;
  await s.run("dune type:movie", async (input) => {
    if (++mounts === 1) {
      input.onFiltersEvent?.({ applied: true, query: "" });
      return { type: "cancelled", displaced: true };
    }
    return { type: "cancelled" };
  });
  expect(s.state()).toMatchObject({ searchQuery: "", searchResults: [], searchState: "idle" });
});

test("offline filters report missing facts and distinguish downloads from history", async () => {
  const s = session(true);
  await s.run("Dune type:movie", async (input) => {
    const response = await input.onSearch("type:movie year:2024 downloaded:false");
    expect(response.unsupportedFilterBadges).toEqual(["year"]);
    expect(response.localFilterBadges).toContain("downloaded");
    expect(response.options).toEqual([]);
    return { type: "cancelled" };
  });
  expect(getSearchHistory("series")).toEqual([
    "type:movie year:2024 downloaded:false",
    "Dune type:movie",
  ]);
});

test("a numbered offline pick uses filtered downloads without an identity request", async () => {
  const s = session(true);
  const phase = new SearchPhase({
    searchTitles: s.answer,
    openBrowseShell: async () => ({ type: "cancelled" }),
  });
  const result = await phase.execute(
    { initialQuery: "Dune type:series", autoPickSearchResultIndex: 1 },
    { container: s.container, signal: new AbortController().signal },
  );
  expect(result).toMatchObject({ status: "success", value: { id: "series" } });
  expect(s.lookups).toEqual([]);
  expect(s.queries).toEqual([]);
});

test("offline startup with a filter-only -S query searches titles on this device", async () => {
  const s = session(true);
  let seenResults: readonly string[] = [];
  let seenSubtitle: string | undefined;
  await s.run("genre:action", async (input) => {
    seenResults = (input.initialResults ?? []).map((opt) => opt.label);
    seenSubtitle = input.initialResultSubtitle;
    return { type: "cancelled" };
  });
  expect(seenResults).toEqual(["Dune", "Dune"]);
  expect(seenSubtitle).toContain("on this device");
  expect(s.queries).toEqual([]);
});

test("closing Downloads in offline mode leaves instead of reopening the same list", async () => {
  const s = session(true);
  const phase = new SearchPhase({
    searchTitles: s.answer,
    openBrowseShell: async () => ({ type: "cancelled" }),
  });
  const pending = phase.execute(
    {},
    { container: s.container, signal: new AbortController().signal },
  );
  await Bun.sleep(0);
  expect(s.state().activeModals.some((modal) => modal.type === "library")).toBe(true);
  s.container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
  expect(await pending).toEqual({ status: "quit" });
});

test("Popular completing after a filtered search cannot overwrite its session rows", async () => {
  const s = session();
  const request = new AbortController();
  const hold = Promise.withResolvers<void>();
  const original = globalThis.fetch;
  clearDiscoveryListCache();
  clearTmdbSessionCache();
  globalThis.fetch = Object.assign(
    async () => {
      await hold.promise;
      return Response.json({ results: [{ id: 123, title: "Popular film", media_type: "movie" }] });
    },
    { preconnect: original.preconnect },
  );
  try {
    await s.run("", async (input) => {
      const popular = input.onLoadDiscovery?.(request.signal).catch(() => undefined);
      await input.onSearch("new type:series");
      hold.resolve();
      await popular;
      return { type: "cancelled" };
    });
    expect(s.state().searchResults.map((r) => r.title)).toEqual(["new"]);
  } finally {
    hold.resolve();
    globalThis.fetch = original;
    clearDiscoveryListCache();
    clearTmdbSessionCache();
  }
});

test("saving an unchanged empty search keeps its completed state", async () => {
  const s = session();
  let mounts = 0;
  await s.run("type:series", async (input) => {
    if (++mounts === 1) {
      input.onFiltersEvent?.({ applied: true, query: "type:series" });
      return { type: "cancelled", displaced: true };
    }
    return { type: "cancelled" };
  });
  expect(s.queries).toEqual([""]);
});

test("a failed replacement search never remounts the previous query's rows", async () => {
  const s = session();
  const rows: string[][] = [];
  let errorMessage: string | undefined;
  await s.run(
    "dune type:movie",
    async (input) => {
      errorMessage = input.initialErrorMessage;
      rows.push((input.initialResults ?? []).map((row) => row.value.type));
      if (rows.length === 1) {
        await input.onSearch("dune type:series").catch(() => undefined);
        return { type: "cancelled", displaced: true };
      }
      return { type: "cancelled" };
    },
    async (intent, context) => {
      if (typeof intent !== "string" && intent.filters.type === "series")
        throw new Error("catalog unavailable");
      return s.answer(intent, context);
    },
  );
  expect(rows).toEqual([["movie"], []]);
  expect(errorMessage).toBe("Search is not answering right now.");
  expect(s.state().searchState).toBe("error");
});
