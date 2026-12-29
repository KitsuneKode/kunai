import { describe, expect, test } from "bun:test";

import { searchWithRescue } from "@/app/search/search-with-rescue";
import type { SearchResult, ShellMode } from "@/domain/types";
import type { Provider } from "@/services/providers/Provider";
import type {
  SearchRoutingContext,
  SearchRoutingResult,
} from "@/services/search/SearchRoutingService";
import { isJsonString } from "@kunai/types";

const STUB_PROVIDER: Provider = {
  metadata: {
    id: "tmdb",
    name: "TMDB",
    description: "",
    isAnimeProvider: false,
    isYoutubeProvider: false,
    providerLane: "series",
    domain: "tmdb.org",
  },
  canHandle: () => true,
  search: async () => [],
};

const STUB_CONTEXT: SearchRoutingContext = {
  mode: "series",
  providerId: "tmdb",
  animeLanguageProfile: { audio: "original", subtitle: "en" },
  providerRegistry: {
    get: () => STUB_PROVIDER,
    getManifest: () => undefined,
    getAll: () => [STUB_PROVIDER],
    getAllRegistered: () => [STUB_PROVIDER],
    getAllIds: () => ["tmdb"],
    getCompatible: () => [STUB_PROVIDER],
    getDefault: () => STUB_PROVIDER,
    getDefaultForMode: () => STUB_PROVIDER,
    getMetadata: () => STUB_PROVIDER.metadata,
    setPriority: () => {},
    syncModules: () => {},
  },
  searchRegistry: {
    getDefault: () => ({
      metadata: { id: "tmdb", name: "TMDB", description: "" },
      compatibleProviders: [],
      search: async () => [],
      getTitleDetails: async () => null,
    }),
    getForProvider: () => undefined,
  },
};

const severance: SearchResult = {
  id: "95396",
  type: "series",
  title: "Severance",
  year: "2022",
  overview: "",
  posterPath: null,
};

function rescue(input: {
  readonly query: string;
  readonly mode?: ShellMode;
  readonly known?: readonly string[];
  readonly similar?: readonly { title: string; weight: number }[] | Error;
  /** What the catalog finds for other searches. */
  readonly catalog?: Readonly<Record<string, readonly SearchResult[]>>;
  readonly first?: Partial<SearchRoutingResult>;
}) {
  const asked: string[] = [];
  const lanes: string[] = [];
  const mode = input.mode ?? "series";
  const answer = searchWithRescue({
    intent: { query: input.query, mode: "all", filters: {}, sort: "relevance" },
    context: STUB_CONTEXT,
    knownTitles: () => (input.known ?? []).map((title) => ({ title })),
    findSimilar: async (_query, lane) => {
      lanes.push(lane);
      if (input.similar instanceof Error) throw input.similar;
      return [...(input.similar ?? [])];
    },
    searchTitles: async (intent) => {
      const query = isJsonString(intent) ? intent : intent.query;
      asked.push(query);
      return {
        results: query === "Severance" ? [severance] : [...(input.catalog?.[query] ?? [])],
        resolvedLane: mode,
        sourceId: "tmdb",
        sourceName: "TMDB",
        strategy: "registry",
        evidence: { upstream: [], local: [], unsupported: [] },
        ...(asked.length === 1 ? input.first : null),
      };
    },
  });
  return { answer, asked, lanes };
}

describe("searchWithRescue", () => {
  test("a title you know needs no second catalog", async () => {
    const { answer, lanes } = rescue({ query: "sevrance", known: ["Severance"] });
    expect(await answer).toMatchObject({ correctedTo: "Severance", results: [severance] });
    expect(lanes).toEqual([]);
  });

  test("otherwise the open catalog says what was meant", async () => {
    const { answer, asked, lanes } = rescue({
      query: "sevrance",
      similar: [{ title: "Severance", weight: 36 }],
    });
    expect((await answer).correctedTo).toBe("Severance");
    expect(asked).toEqual(["sevrance", "Severance"]);
    expect(lanes).toEqual(["series"]);
  });

  test("one misspelled word is read off the titles the others find", async () => {
    const towers = { ...severance, id: "121", title: "The Lord of the Rings: The Two Towers" };
    const { answer } = rescue({
      query: "lord of the rngs",
      catalog: { "lord of the": [towers], "Lord of the Rings": [towers] },
    });
    expect(await answer).toMatchObject({ correctedTo: "Lord of the Rings", results: [towers] });
  });

  test("other titles that merely share a word are not offered", async () => {
    const other = { ...severance, id: "9", title: "Lord of War" };
    const { answer } = rescue({ query: "lord zzqqxx", catalog: { lord: [other] } });
    expect((await answer).results).toEqual([]);
  });

  test("a search that found something is left alone", async () => {
    const { answer, asked } = rescue({ query: "Severance", known: ["Severance"] });
    expect((await answer).correctedTo).toBeUndefined();
    expect(asked).toEqual(["Severance"]);
  });

  test("an outage is not a typo", async () => {
    const { answer, asked } = rescue({
      query: "sevrance",
      known: ["Severance"],
      first: { providerSearchFailures: [{ providerId: "a", message: "down" }] },
    });
    expect((await answer).results).toEqual([]);
    expect(asked).toEqual(["sevrance"]);
  });

  test("YouTube corrects spelling itself", async () => {
    const { answer, lanes } = rescue({ query: "sevrance", mode: "youtube", known: ["Severance"] });
    expect((await answer).correctedTo).toBeUndefined();
    expect(lanes).toEqual([]);
  });

  test("when the open catalog is down the plain miss still stands", async () => {
    const { answer } = rescue({ query: "sevrance", similar: new Error("down") });
    expect((await answer).results).toEqual([]);
  });
});

test("an exact title never displaces a higher rated result when the user asks for rating order", async () => {
  const higher = { ...severance, id: "2", title: "Something Else", rating: 9 };
  const exact = { ...severance, title: "Other Title", rating: 7 };
  const answer = await searchWithRescue({
    intent: { query: "Other Title", mode: "series", filters: {}, sort: "rating" },
    knownTitles: () => [],
    context: STUB_CONTEXT,
    searchTitles: async () => ({
      results: [higher, exact],
      resolvedLane: "series",
      sourceId: "tmdb",
      sourceName: "TMDB",
      strategy: "registry",
      evidence: { upstream: [], local: ["sort"], unsupported: [] },
    }),
  });
  expect(answer.results).toEqual([higher, exact]);
});

test("explicit YouTube mode never sends a miss for movie spelling correction", async () => {
  const { answer, lanes, asked } = rescue({
    query: "my private search",
    first: { resolvedLane: "youtube" },
  });
  await answer;
  expect(lanes).toEqual([]);
  expect(asked).toEqual(["my private search"]);
});
