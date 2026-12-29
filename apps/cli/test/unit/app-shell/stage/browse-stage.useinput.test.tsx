import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { requestBrowseIdleContextRefresh } from "@/app-shell/browse-idle-context";
import { BrowseShell } from "@/app-shell/browse-shell";
import type { BrowseShellProps } from "@/app-shell/browse-shell-props";
import { SEARCH_BROWSE_COMMAND_IDS } from "@/app-shell/search-browse-command-ids";
import { fallbackCommandState } from "@/app-shell/shell-command-model";
import type { SearchResult } from "@/domain/types";
import { flushSearchHistory } from "@/services/persistence/search-history";
import React, { act } from "react";

import { HOME_CONTEXT, RESULTS } from "../../../harness/capture-browse";
import { render, stripAnsi } from "../../../harness/render-capture";
import { applyStorageRootEnv } from "../../../helpers/storage-env";

const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const ENTER = "\r";
const CTRL_Z = "\x1a";
const CTRL_N = "\x0e";

let storageRoot = "";
let restoreEnv: () => void = () => undefined;
beforeAll(() => {
  storageRoot = mkdtempSync(join(tmpdir(), "kunai-browse-stage-"));
  restoreEnv = applyStorageRootEnv(storageRoot);
});
afterAll(async () => {
  try {
    await flushSearchHistory();
  } finally {
    restoreEnv();
    rmSync(storageRoot, { recursive: true, force: true });
  }
});

function mount(
  props: Partial<BrowseShellProps<SearchResult>> = {},
  viewport: { readonly columns?: number; readonly rows?: number } = {},
) {
  const calls: string[] = [];
  const log = (name: string) => (value?: SearchResult) => {
    calls.push(`${name}:${value?.title ?? ""}`);
  };
  const handle = render(
    <BrowseShell<SearchResult>
      mode="series"
      provider="vidking"
      placeholder="Type a title"
      commands={fallbackCommandState(SEARCH_BROWSE_COMMAND_IDS).map((command) => ({
        ...command,
        enabled: false,
        reason: "No title selected.",
      }))}
      onSearch={async (query) => {
        calls.push(`search:${query}`);
        return { options: [], subtitle: "" };
      }}
      onWatchlistSelected={log("save")}
      onQueueSelected={log("queue")}
      onFavoriteSelected={log("favourite")}
      onFollowSelected={log("follow")}
      onUndo={log("undo")}
      onResolve={(action, value) => calls.push(`${action}:${value?.title ?? ""}`)}
      onSubmit={log("play")}
      onCancel={log("cancel")}
      {...props}
    />,
    { columns: viewport.columns ?? 100, rows: viewport.rows ?? 32 },
  );
  return {
    calls,
    frame: () => stripAnsi(handle.lastFrame()),
    /** Each key is its own read, as a terminal delivers them. */
    press: async (...keys: string[]) => {
      for (const key of keys) {
        await act(async () => {
          handle.stdin.enqueue([key]);
          await new Promise<void>((resolve) => setImmediate(resolve));
        });
      }
    },
    /** Every key arrives before React has painted once. */
    burst: (...keys: string[]) => act(() => handle.stdin.enqueue(keys)),
    [Symbol.dispose]: () => handle.unmount(),
  };
}

const results = { initialResults: RESULTS, initialQuery: "dune" } as const;

describe("home", () => {
  test("a queued title stays open and can be added again after removal", async () => {
    const queued = { entryId: "first", title: "Dune", titleId: "tmdb:438631", mediaKind: "movie" };
    const other = { ...queued, entryId: "second", title: "Arrival", titleId: "tmdb:329865" };
    const ids: Array<string | undefined> = [];
    const loadIdleContext = async () => ({
      upNext: { titles: ids.length ? [other] : [queued, other], total: ids.length ? 1 : 2 },
    });
    using shell = mount({
      idleContext: await loadIdleContext(),
      loadIdleContext,
      onQueueSelected: (_, id) => {
        ids.push(id);
        requestBrowseIdleContextRefresh();
      },
    });
    await shell.press(" ");
    expect(shell.frame()).toContain("Remove from Queue");
    await shell.press(CTRL_N);
    expect(shell.frame()).toContain("Dune");
    expect(shell.frame()).not.toContain("Remove from Queue");
    await shell.press(CTRL_N);
    expect(ids).toEqual(["first", undefined]);
  });

  test("Enter resumes the card on screen without a search", async () => {
    using shell = mount({ idleContext: HOME_CONTEXT });
    expect(shell.frame()).toContain("Enter resume");
    await shell.press(ENTER);
    expect(shell.calls).toEqual(["resume-continue-watching:"]);
  });

  test("a title typed and entered in one burst searches; it never plays the card", () => {
    using shell = mount({ idleContext: HOME_CONTEXT });
    shell.burst("d", "u", "n", "e", ENTER);
    expect(shell.calls).toEqual(["search:dune"]);
  });

  test("arrows reach another shelf and Enter runs its card", async () => {
    using shell = mount({ idleContext: HOME_CONTEXT });
    await shell.press(DOWN, ENTER);
    expect(shell.calls).toEqual(["notifications:"]);
  });

  test("Space opens details, and Enter there still resumes rather than restarts", async () => {
    using shell = mount({ idleContext: HOME_CONTEXT });
    await shell.press(" ");
    expect(shell.frame()).toContain("Esc back");
    await shell.press(ENTER);
    expect(shell.calls).toEqual(["resume-continue-watching:"]);
  });
});

describe("nothing watched yet", () => {
  test("the first letter lands in the field, and Enter searches", () => {
    using shell = mount();
    expect(shell.frame()).toContain("like Dune");
    shell.burst("d", "u", "n", "e", ENTER);
    expect(shell.calls).toEqual(["search:dune"]);
  });

  test("Down opens what is popular", async () => {
    const asked: string[] = [];
    using shell = mount({
      onLoadDiscovery: async () => {
        asked.push("popular");
        return { options: [], subtitle: "" };
      },
    });
    await shell.press(DOWN);
    expect(asked).toEqual(["popular"]);
  });

  test("Enter with nothing typed does nothing", async () => {
    using shell = mount();
    await shell.press(ENTER);
    expect(shell.calls).toEqual([]);
  });

  test("narrow 60-column terminals keep all three mode tabs visible on opening and home", () => {
    using openShell = mount({}, { columns: 60, rows: 24 });
    expect(openShell.frame()).toContain("Series & films");
    expect(openShell.frame()).toContain("Anime");
    expect(openShell.frame()).toContain("YouTube");

    using homeShell = mount({ idleContext: HOME_CONTEXT }, { columns: 60, rows: 24 });
    expect(homeShell.frame()).toContain("Series & films");
    expect(homeShell.frame()).toContain("Anime");
    expect(homeShell.frame()).toContain("YouTube");
  });
});

describe("results", () => {
  test.each(["q", "w", "i", "d", "m", "f", "z", "W", "?"])(
    "%s on the list starts a search instead of acting on the row",
    async (letter) => {
      using shell = mount(results);
      await shell.press(DOWN, letter);
      expect(shell.calls).toEqual([]);
      expect(shell.frame()).toContain(`❯ ${letter}`);
      expect(shell.frame()).not.toContain("Prophecy");
    },
  );

  test("a word typed on the list in one burst keeps every letter", () => {
    using shell = mount(results);
    shell.burst("a", "k", "i", "r", "a");
    expect(shell.frame()).toContain("❯ akira");
  });

  test("Backspace on the list edits the search that led here", async () => {
    using shell = mount(results);
    await shell.press("\x7f");
    expect(shell.frame()).toContain("❯ dun");
    expect(shell.frame()).toContain("Prophecy");
  });

  test("Enter plays the highlighted title", async () => {
    using shell = mount(results);
    await shell.press(DOWN, DOWN, ENTER);
    expect(shell.calls).toEqual(["play:Dune: Prophecy"]);
  });

  test("Ctrl+Z undoes from the list and from the search box", async () => {
    using shell = mount(results);
    await shell.press(CTRL_Z, "a", CTRL_Z);
    expect(shell.calls).toEqual(["undo:", "undo:"]);
  });
});

describe("suggestions", () => {
  /** A real little store, so hiding and bringing back both reach the screen. */
  function hiddenTitles() {
    const hidden = new Set<string>();
    const listeners = new Set<() => void>();
    let version = 0;
    return {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      version: () => version,
      has: (value: SearchResult) => hidden.has(value.title),
      toggle: (value: SearchResult) => {
        if (!hidden.delete(value.title)) hidden.add(value.title);
        version += 1;
        for (const listener of listeners) listener();
        return "";
      },
    };
  }

  test("the synopsis follows the highlighted row while artwork is settling", async () => {
    using shell = mount(results);
    await shell.press(DOWN, DOWN);
    expect(shell.frame()).toContain("Prophecy is here");
    await shell.press(DOWN);
    expect(shell.frame()).not.toContain("Prophecy is here");
  });

  test("one key saves a pick, one key takes it off the list for good", async () => {
    const control = hiddenTitles();
    using shell = mount({ initialResults: RESULTS, hiddenTitles: control });
    await shell.press(DOWN);
    expect(shell.frame()).toContain("Ctrl+S save");
    await shell.press("\x13");
    expect(shell.calls).toEqual(["save:Dune"]);
    await shell.press(DOWN, "\x18");
    expect(shell.frame()).not.toContain("Prophecy");
    act(() => void control.toggle({ ...RESULTS[2]!.value }));
    expect(shell.frame()).toContain("Prophecy");
  });

  test("a search still finds a title that is no longer suggested", async () => {
    const control = hiddenTitles();
    using shell = mount({ ...results, hiddenTitles: control });
    await shell.press(DOWN, DOWN, "\x18");
    expect(shell.frame()).toContain("Prophecy");
    expect(shell.frame()).not.toContain("not interested");
  });
});

describe("Queue", () => {
  test("one key adds the title in focus from results, from its page and from home", async () => {
    using shell = mount(results);
    await shell.press(DOWN);
    expect(shell.frame()).toContain("Ctrl+N queue");
    await shell.press(CTRL_N, DOWN, RIGHT, CTRL_N);
    expect(shell.calls).toEqual(["queue:Dune", "queue:Dune: Prophecy"]);

    using home = mount({ idleContext: HOME_CONTEXT });
    await home.press(CTRL_N);
    expect(home.calls).toEqual([`queue:${HOME_CONTEXT.continueWatching?.title}`]);
  });

  test("what waits is on home, and Enter starts the row in focus", async () => {
    const started: string[] = [];
    const waiting = (entryId: string, title: string) =>
      ({ entryId, title, titleId: `tmdb:${entryId}`, mediaKind: "movie" }) as const;
    using shell = mount({
      idleContext: { upNext: { total: 2, titles: [waiting("1", "Dune"), waiting("2", "Heat")] } },
      onQueuedPick: (id) => started.push(id),
    });
    expect(shell.frame()).toContain("Queue (2)");
    expect(shell.frame()).toContain("Plays next");
    await shell.press(DOWN, ENTER);
    expect(started).toEqual(["2"]);
    await shell.press(DOWN, ENTER);
    expect(shell.calls).toEqual(["up-next:"]);
  });
});

describe("details", () => {
  test("the row in focus opens, and its buttons act on that title", async () => {
    using shell = mount(results);
    await shell.press(DOWN, DOWN, RIGHT);
    expect(shell.frame()).toContain("Enter  Play");
    await shell.press(RIGHT, ENTER);
    expect(shell.calls).toEqual(["save:Dune: Prophecy"]);
    await shell.press(RIGHT, ENTER);
    expect(shell.calls.at(-1)).toBe("queue:Dune: Prophecy");
  });

  test("typing leaves details and searches", async () => {
    using shell = mount(results);
    await shell.press(RIGHT, "a");
    expect(shell.frame()).toContain("❯ a");
    expect(shell.calls).toEqual([]);
  });
});

describe("palette", () => {
  test.each([
    ["favourite", "favourite:Dune: Prophecy"],
    ["follow", "follow:Dune: Prophecy"],
    ["bookmark", "save:Dune: Prophecy"],
    ["add-to-queue", "queue:Dune: Prophecy"],
    ["download", "download:Dune: Prophecy"],
    ["menu", "menu:Dune: Prophecy"],
  ])("/%s acts on the highlighted row, though the session has no title", async (typed, call) => {
    using shell = mount(results);
    await shell.press(DOWN, DOWN, "/", ...typed, ENTER);
    expect(shell.calls).toEqual([call]);
  });

  test("with nothing in focus a row command stays unavailable", async () => {
    using shell = mount({ idleContext: undefined });
    await shell.press("/", ..."favourite", ENTER);
    expect(shell.calls).toEqual([]);
  });

  test("pasting a YouTube or catalog URL keeps it in search instead of opening commands", async () => {
    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    using shell = mount();
    await shell.press(url, ENTER);
    expect(shell.calls).toEqual([`search:${url}`]);
  });
});

test("Enter browses a channel and Ctrl+Y reaches the author without launching playback", async () => {
  const opened: string[] = [];
  using shell = mount({
    ...results,
    mode: "youtube",
    provider: "youtube",
    youtubeTarget: (row) => ({
      kind: row === RESULTS[0]?.value ? "channel" : "author",
      open: () => opened.push(row.title),
    }),
  });
  await shell.press(ENTER, DOWN, "\x19");
  expect(opened).toEqual([RESULTS[0]!.value.title, RESULTS[1]!.value.title]);
  expect(shell.calls).toEqual([]);
});

test("Ctrl+Y restores the query without opening the creator behind the editor", async () => {
  let opens = 0;
  using shell = mount({
    mode: "youtube",
    provider: "youtube",
    idleContext: {
      continueWatching: {
        titleId: "youtube:abcdefghijk",
        title: "Field notes",
        mediaKind: "video",
        ep: "",
        remainingLabel: "2 min left",
        progress: 0.3,
      },
    },
    youtubeTarget: () => ({
      kind: "author",
      open: () => {
        opens++;
      },
    }),
  });
  await shell.press(..."dune", "\x15");
  expect(shell.frame()).toContain("Field notes");
  expect(shell.frame()).not.toContain("Ctrl+Y channel");
  await shell.press("\x19");
  expect(shell.frame()).toContain("dune");
  expect(opens).toBe(0);
});
