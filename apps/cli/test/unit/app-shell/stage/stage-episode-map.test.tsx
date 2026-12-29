import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetailsSheetLocalContext } from "@/app-shell/browse-shell-props";
import type { LoadSeason } from "@/app-shell/stage/use-episode-map";
import { useTitlePage, useTitlePageView } from "@/app-shell/stage/use-title-page";
import type { EpisodeAt } from "@/domain/media/episode-map";
import type { SearchResult, ShellMode } from "@/domain/types";
import { Text, useInput } from "ink";
import React, { act } from "react";

import { applyStorageRootEnv } from "../../../helpers/storage-env";
import { renderWithPointer } from "../../../support/pointer-render";

let root = "";
let restoreEnv: () => void = () => undefined;
const realFetch = globalThis.fetch;

/** Two seasons, or one run of 12 with 5 of them out. */
const catalog = {
  tv: {
    id: 77,
    name: "Paper Boats",
    overview: "Two sisters run a ferry.",
    seasons: [
      { season_number: 1, episode_count: 3, air_date: "2020-01-01", name: "Season 1" },
      { season_number: 2, episode_count: 4, air_date: "2021-01-01", name: "Season 2" },
    ],
  },
  Media: {
    id: 900,
    title: { english: "Paper Boats" },
    episodes: 12,
    status: "RELEASING",
    nextAiringEpisode: { episode: 6 },
  },
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "kunai-episode-map-"));
  restoreEnv = applyStorageRootEnv(root);
});

beforeEach(() => {
  const answer = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("anilist")) return Response.json({ data: { Media: catalog.Media } });
    return url.includes("/tv/") && !url.includes("/season/")
      ? Response.json(catalog.tv)
      : new Response("{}", { status: 404 });
  };
  globalThis.fetch = Object.assign(answer, { preconnect: realFetch.preconnect });
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(() => {
  restoreEnv();
  rmSync(root, { recursive: true, force: true });
});

const loadSeason: LoadSeason = async (_id, season) =>
  Array.from({ length: season === 1 ? 3 : 4 }, (_, index) => ({
    number: index + 1,
    name: `Crossing ${season}.${index + 1}`,
    airDate: "2021-03-04",
    overview: "They miss the tide.",
    runtimeMinutes: 41,
    rating: 7 + index / 2,
  }));

function Page({
  value,
  mode,
  local,
  load,
  onPlay,
}: {
  readonly value: SearchResult;
  readonly mode: ShellMode;
  readonly local: DetailsSheetLocalContext;
  readonly load: LoadSeason;
  readonly onPlay: (at: EpisodeAt | "title") => void;
}) {
  const page = useTitlePage<SearchResult>({
    mode,
    shell: { detailsContextFor: () => local },
    covered: false,
    onOpen: () => {},
    onClose: () => {},
  });
  const view = useTitlePageView(page, {
    can: {
      play: true,
      watchlist: true,
      queue: false,
      download: false,
      trailer: false,
      page: false,
    },
    onAction: () => onPlay("title"),
    onEpisode: onPlay,
    onType: () => {},
    loadSeason: load,
    active: true,
    width: 90,
    rows: 34,
    art: undefined,
  });
  useInput((input, key) => {
    if (view) view.key(input, key);
    else page.open({ value, label: value.title });
  });
  return view ? view.body : <Text>closed</Text>;
}

const show: SearchResult = {
  id: "77",
  type: "series",
  title: "Paper Boats",
  year: "2020",
  overview: "",
  posterPath: null,
};

const KEYS = { up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", enter: "\r" };

async function open(
  input: {
    readonly value?: SearchResult;
    readonly mode?: ShellMode;
    readonly seen?: DetailsSheetLocalContext["seen"];
    readonly load?: LoadSeason;
    readonly marksFor?: DetailsSheetLocalContext["marksFor"];
  } = {},
) {
  const played: (EpisodeAt | "title")[] = [];
  const page = renderWithPointer(
    <Page
      value={input.value ?? show}
      mode={input.mode ?? "series"}
      local={{ history: null, availability: null, seen: input.seen, marksFor: input.marksFor }}
      load={input.load ?? loadSeason}
      onPlay={(at) => played.push(at)}
    />,
    { columns: 100, rows: 40 },
  );
  const press = async (...keys: readonly string[]) => {
    for (const key of keys) {
      await act(async () => {
        page.stdin.enqueue(key);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
    }
  };
  const until = async (text: string) => {
    for (let turn = 0; turn < 200; turn += 1) {
      if (page.lastFrame()?.includes(text)) break;
      await act(async () => {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
    }
    expect(page.lastFrame()).toContain(text);
  };
  await press("o");
  return { ...page, press, until, played };
}

test("down goes from the buttons to the next episode, and Enter plays that one", async () => {
  const page = await open({ seen: [{ season: 1, episode: 3, done: true }] });
  try {
    await page.until("S2    1  2  3  4");
    await page.press(KEYS.enter);
    expect(page.played).toEqual(["title"]);

    await page.press(KEYS.down);
    await page.until("S2 E1, Crossing 2.1");
    expect(page.lastFrame()).toContain("★7.0, Mar 4, 2021, 41 min");
    await page.press(KEYS.right, KEYS.right, KEYS.enter);
    expect(page.played.at(-1)).toEqual({ season: 2, episode: 3 });

    // Up through season 1 and back out to the buttons.
    await page.press(KEYS.up, KEYS.up, KEYS.enter);
    expect(page.played.at(-1)).toBe("title");
  } finally {
    page.unmount();
  }
});

test("held arrows that land in one burst all count", async () => {
  const page = await open();
  try {
    await page.until("S2    1  2  3  4");
    await page.press(KEYS.down);
    await act(async () => {
      page.stdin.enqueue([KEYS.right, KEYS.right, KEYS.right, KEYS.right]);
      await Promise.resolve();
    });
    await page.press(KEYS.enter);
    expect(page.played).toEqual([{ season: 2, episode: 2 }]);
  } finally {
    page.unmount();
  }
});

test("a first tap points, a second one plays", async () => {
  const page = await open();
  try {
    await page.until("S2    1  2  3  4");
    const region = page.dispatcher.debugRegions().find((row) => row.id === "details:episodes");
    if (!region) throw new Error("the episodes cannot be clicked");
    const tap = async () => {
      const event = { x: region.rect.x + 5 + 4, y: region.rect.y + 1, button: "left" } as const;
      const none = { ctrl: false, shift: false, alt: false };
      await act(async () => {
        page.dispatcher.dispatch({ ...event, ...none, kind: "press" });
        page.dispatcher.dispatch({ ...event, ...none, kind: "release" });
      });
    };
    await tap();
    expect(page.played).toEqual([]);
    await page.until("S2 E2, Crossing 2.2");
    await tap();
    expect(page.played).toEqual([{ season: 2, episode: 2 }]);
  } finally {
    page.unmount();
  }
});

test("an anime entry is one run, and only what is out can be picked", async () => {
  const asked: number[] = [];
  const page = await open({
    value: { ...show, id: "anilist:900", isAnime: true },
    mode: "anime",
    load: async (_id, season) => {
      asked.push(season);
      return null;
    },
  });
  try {
    await page.until("1  2  3  4  5");
    expect(page.lastFrame()).not.toContain("5  6");
    await page.press(KEYS.down, KEYS.right);
    await page.until("Episode 2");
    expect(page.lastFrame()).toContain("  1  2  3  4  5");
    await page.press(KEYS.enter);
    expect(page.played).toEqual([{ season: 1, episode: 2 }]);
    expect(asked).toEqual([]);
  } finally {
    page.unmount();
  }
});

test("without the catalog the episodes are still there to pick", async () => {
  const page = await open({ load: async () => null });
  try {
    await page.until("S2    1  2  3  4");
    await page.press(KEYS.down, KEYS.down, KEYS.enter);
    expect(page.played).toEqual([{ season: 2, episode: 1 }]);
  } finally {
    page.unmount();
  }
});

test("a film has no grid", async () => {
  const page = await open({ value: { ...show, id: "78", type: "movie" } });
  try {
    expect(page.dispatcher.debugRegions().map((row) => row.id)).not.toContain("details:episodes");
  } finally {
    page.unmount();
  }
});

test("filler is counted on the page, dotted in the grid and named on the episode", async () => {
  const asked: unknown[] = [];
  const marks = {
    whole: true,
    episodes: [1, 2, 3, 4, 5].map((episode) =>
      episode === 1 || episode === 4
        ? ({ season: 1, episode, mark: "filler" } as const)
        : { season: 1, episode },
    ),
  };
  const page = await open({
    mode: "anime",
    value: { ...show, id: "900", isAnime: true, externalIds: { anilistId: "900" } },
    marksFor: (shown) => {
      asked.push(shown.aired);
      return shown.aired
        ? { key: String(shown.aired), peek: () => null, load: async () => marks }
        : null;
    },
  });
  try {
    await page.until("2 of 5 are filler (·)");
    expect(asked).toContain(5);
    expect(page.lastFrame()).toContain("4·");
    await page.press(KEYS.down);
    await page.until("Episode 1");
    expect(page.lastFrame()).not.toContain("2 of 5 are filler");
    expect(page.lastFrame()).toContain("filler");
  } finally {
    page.unmount();
  }
});

test("plain mode does not navigate or play a hidden episode grid", async () => {
  const prevPlain = process.env.KUNAI_PLAIN;
  process.env.KUNAI_PLAIN = "1";
  const page = await open();
  try {
    await page.until("Paper Boats");
    await page.press(KEYS.down, KEYS.enter);
    expect(page.played).toEqual(["title"]);
  } finally {
    page.unmount();
    if (prevPlain === undefined) delete process.env.KUNAI_PLAIN;
    else process.env.KUNAI_PLAIN = prevPlain;
  }
});
