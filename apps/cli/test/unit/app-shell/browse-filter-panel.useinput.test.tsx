import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BrowseShell, type BrowseQueryDraft } from "@/app-shell/browse-shell";
import type { ResolvedAppCommand } from "@/app-shell/commands";
import type { BrowseLaneSwitcher } from "@/app-shell/hooks/use-browse-lane-switch";
import type {
  BrowseNotice,
  BrowseShellOption,
  BrowseShellSearchResponse,
  ShellAction,
} from "@/app-shell/types";
import type { SearchResult } from "@/domain/types";
import { flushSearchHistory } from "@/services/persistence/search-history";
import React, { act } from "react";

import { stripAnsi } from "../../harness/render-capture";
import { applyStorageRootEnv } from "../../helpers/storage-env";
import { renderWithPointer } from "../../support/pointer-render";

let storageRoot = "";
let restoreEnv: () => void = () => undefined;

beforeAll(() => {
  storageRoot = mkdtempSync(join(tmpdir(), "kunai-browse-filter-panel-"));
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

const ENTER = "\r";
const ESC = "\x1b[27u";
const RIGHT = "\x1b[C";
const BACKSPACE = "\x7f";
const CTRL_F = "\x06";
const CTRL_S = "\x13";

const FILTERS_COMMAND: ResolvedAppCommand = {
  id: "filters",
  label: "Filters",
  aliases: ["filters", "filter"],
  description: "Narrow a search by year, genre, rating and more",
  enabled: true,
};

function makeOption(id: string, title: string, year = "2024"): BrowseShellOption<SearchResult> {
  return {
    label: title,
    previewTitle: title,
    previewMeta: ["Film", year],
    localFilterFacts: { mediaType: "movie", year: Number(year) },
    value: {
      id,
      type: "movie",
      title,
      year,
      overview: "",
      posterPath: null,
    },
  };
}

function mountBrowse(
  props: {
    readonly mode?: "series" | "anime" | "youtube";
    readonly initialQuery?: string;
    readonly initialResults?: readonly BrowseShellOption<SearchResult>[];
    readonly initialSearchComplete?: boolean;
    readonly initialNotice?: BrowseNotice;
    readonly queryDraft?: BrowseQueryDraft;
    readonly onSearch?: (query: string) => Promise<BrowseShellSearchResponse<SearchResult>>;
    readonly onResolve?: (action: ShellAction) => void;
    readonly onSwitchLane?: BrowseLaneSwitcher;
    readonly commands?: readonly ResolvedAppCommand[];
    readonly columns?: number;
    readonly rows?: number;
  } = {},
) {
  const searched: string[] = [];
  const actions: ShellAction[] = [];
  const handle = renderWithPointer(
    <BrowseShell<SearchResult>
      mode={props.mode ?? "series"}
      provider="movy"
      placeholder="Type a title"
      initialQuery={props.initialQuery}
      initialResults={props.initialResults}
      initialSearchComplete={props.initialSearchComplete}
      initialNotice={props.initialNotice}
      queryDraft={props.queryDraft}
      commands={props.commands ?? [FILTERS_COMMAND]}
      suggestionDebounceMs={0}
      onSearch={
        props.onSearch ??
        (async (query) => {
          searched.push(query);
          return { options: [], subtitle: "" };
        })
      }
      onResolve={(action) => {
        actions.push(action);
        props.onResolve?.(action);
      }}
      onSwitchLane={props.onSwitchLane}
      onSubmit={() => {}}
      onCancel={() => {}}
    />,
    { columns: props.columns ?? 100, rows: props.rows ?? 34 },
  );
  const flush = async () => {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
  };
  const press = async (...keys: readonly string[]) => {
    for (const key of keys) {
      await act(async () => {
        handle.stdin.enqueue([key]);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
    }
  };
  const frame = () => stripAnsi(handle.lastFrame() ?? "");
  return { handle, press, flush, frame, searched, actions };
}

describe("BrowseShell filter panel and active filter line", () => {
  test("Ctrl+F opens panel from home, Enter searches with filters only, box stays free of tokens, and typing 1917 works", async () => {
    const { handle, press, frame, searched } = mountBrowse({
      onSearch: async (query) => {
        searched.push(query);
        return { options: [makeOption("1", "Nosferatu", "1992")], subtitle: "1 result" };
      },
    });
    try {
      await press(CTRL_F);
      expect(frame()).toContain("Filters");

      // Type "hor" -> Enter directly picks Horror and searches
      await press("h", "o", "r", ENTER);
      expect(searched).toEqual(["genre:horror"]);

      const afterApply = frame();
      expect(afterApply).toContain("Horror");
      expect(afterApply).not.toContain("genre:horror");
      expect(afterApply).not.toContain("1 Horror");

      // Typing "1917" puts 1917 into the search box instead of clearing filter #1
      await press("1", "9", "1", "7");
      const with1917 = frame();
      expect(with1917).toContain("❯ 1917");
      expect(with1917).toContain("Horror");

      await press(ENTER);
      expect(searched).toEqual(["genre:horror", "1917 genre:horror"]);
    } finally {
      handle.unmount();
    }
  });

  test("Backspace in an empty box removes the last filter and keeps remaining ones", async () => {
    const { handle, press, frame, searched } = mountBrowse({
      initialQuery: "genre:action year:1990..1999",
    });
    try {
      // Search with filters and no text works on Enter
      await press(ENTER);
      expect(searched).toEqual(["genre:action year:1990..1999"]);
      expect(frame()).toContain("Action");
      expect(frame()).toContain("1990s");
      expect(frame()).not.toContain("year:1990..1999");

      // Backspace in empty box peels 1990s and re-searches
      await press(BACKSPACE);
      expect(searched).toEqual(["genre:action year:1990..1999", "genre:action"]);
      expect(frame()).toContain("Action");
      expect(frame()).not.toContain("1990s");
    } finally {
      handle.unmount();
    }
  });

  test("hand-typed tokens still work and split into plain filter words on Enter", async () => {
    const { handle, press, frame, searched } = mountBrowse();
    try {
      await press("d", "u", "n", "e", " ", "r", "a", "t", "i", "n", "g", ":", "8", ENTER);
      expect(searched).toEqual(["dune rating:8"]);
      const out = frame();
      expect(out).toContain("❯ dune");
      expect(out).toContain("8 and up");
      expect(out).not.toContain("rating:8");
    } finally {
      handle.unmount();
    }
  });

  test("/filters opens the same filter panel as Ctrl+F", async () => {
    const { handle, press, frame } = mountBrowse();
    try {
      await press("/", "f", "i", "l", "t", "e", "r", "s", ENTER);
      expect(frame()).toContain("Filters");
      expect(frame()).toContain("No filters");
    } finally {
      handle.unmount();
    }
  });

  test("Ctrl+F over results narrows loaded rows via Only titles with text, and Esc restores all rows", async () => {
    const results = [makeOption("1", "Alpha Dawn"), makeOption("2", "Beta Moon")];
    const { handle, press, frame, searched } = mountBrowse({
      onSearch: async (query) => {
        searched.push(query);
        return { options: results, subtitle: "2 results" };
      },
    });
    try {
      await press("m", "o", "o", "n", ENTER);
      expect(frame()).toContain("Alpha Dawn");
      expect(frame()).toContain("Beta Moon");

      // Open panel over results, type "beta", hit Enter on Only titles with "beta"
      await press(CTRL_F, "b", "e", "t", "a", ENTER);
      expect(searched).toEqual(["moon"]); // did NOT trigger a new remote search
      const narrowed = frame();
      expect(narrowed).toContain("Beta Moon");
      expect(narrowed).not.toContain("Alpha Dawn");

      // Esc clears the narrow filter and restores Alpha Dawn
      await press(ESC);
      const restored = frame();
      expect(restored).toContain("Alpha Dawn");
      expect(restored).toContain("Beta Moon");
    } finally {
      handle.unmount();
    }
  });

  test("empty results with active filters offer Remove, Change filters, and Clear all buttons", async () => {
    const { handle, press, frame, searched } = mountBrowse({
      initialQuery: "dune genre:horror rating:9",
    });
    try {
      await press(ENTER);
      const emptyFrame = frame();
      expect(emptyFrame).toContain("Remove 9 and up");
      expect(emptyFrame).toContain("Change filters");
      expect(emptyFrame).toContain("Clear all");

      // Enter runs Remove 9 and up and re-searches
      await press(ENTER);
      expect(searched).toEqual(["dune genre:horror rating:9", "dune genre:horror"]);

      // Move right to Change filters and press Enter -> opens FilterPanel
      await press(RIGHT, ENTER);
      expect(frame()).toContain("Filters");
      await press(ESC);

      // Move right twice to Clear all and press Enter -> clears all filters and re-searches dune
      await press(RIGHT, RIGHT, ENTER);
      expect(searched).toEqual(["dune genre:horror rating:9", "dune genre:horror", "dune"]);
    } finally {
      handle.unmount();
    }
  });

  test("clicking an active filter word under the search box removes that single filter", async () => {
    const { handle, press, frame, searched } = mountBrowse({
      initialQuery: "dune genre:action,-horror rating:8",
    });
    try {
      await press(ENTER);
      expect(frame()).toContain("Action");
      expect(frame()).toContain("not Horror");
      expect(frame()).toContain("8 and up");

      await act(async () => {
        handle.click("browse:filter:genres:not Horror");
      });
      expect(searched).toEqual([
        "dune genre:action,-horror rating:8",
        "dune genre:action rating:8",
      ]);
      expect(frame()).toContain("Action");
      expect(frame()).not.toContain("not Horror");
      expect(frame()).toContain("8 and up");
    } finally {
      handle.unmount();
    }
  });

  test("category query shows plain words under an empty box and does not duplicate applied filters on the right", async () => {
    const { handle, press, frame } = mountBrowse({
      initialQuery: "type:movie rating:8 sort:rating",
      onSearch: async () => ({
        options: [makeOption("1", "The Godfather", "1972")],
        subtitle: "1 result",
        upstreamFilterBadges: ["type", "minRating", "sort"],
        localFilterBadges: [],
        unsupportedFilterBadges: [],
      }),
    });
    try {
      await press(ENTER);
      const out = frame();
      expect(out).not.toContain("type:movie");
      expect(out).not.toContain("rating:8");
      expect(out).not.toContain("sort:rating");
      expect(out).toContain("Films   8 and up   Best rated first");
      // Right side shows count only, not a second copy of the applied filters.
      expect(out).toContain("1 result");
      expect(out).not.toContain("1 result, Films");
    } finally {
      handle.unmount();
    }
  });

  test("Ctrl+S inside the filter panel syncs queryDraft and routes to save-filter", async () => {
    const queryDraft: BrowseQueryDraft = { value: "", mode: "series" };
    const { handle, press, actions } = mountBrowse({ queryDraft });
    try {
      await press(CTRL_F, RIGHT, " ", CTRL_S);
      expect(queryDraft.value).toBe("type:movie");
      expect(actions).toEqual(["save-filter"]);
    } finally {
      handle.unmount();
    }
  });

  test("at 40 columns active filter line uses +N more and shows notice and result status", async () => {
    const { handle, press, frame } = mountBrowse({
      initialQuery: "type:movie genre:science-fiction rating:8 sort:rating",
      initialNotice: { text: "Dropped Horror (not in YouTube)", tone: "warn" },
      columns: 40,
      rows: 16,
      onSearch: async () => ({
        options: [makeOption("1", "Interstellar", "2014")],
        subtitle: "1 result",
        upstreamFilterBadges: ["type", "genres", "minRating", "sort"],
        localFilterBadges: [],
        unsupportedFilterBadges: [],
      }),
    });
    try {
      const initial = frame();
      expect(initial).toContain("Films");
      expect(initial).toContain("+2 more");
      expect(initial).toContain("Dropped Horror");

      await press(ENTER);
      const after = frame();
      expect(after).toContain("1 result");
      expect(after).toContain("+2 more");
    } finally {
      handle.unmount();
    }
  });

  test("six quick Tab presses count every press and only load the final lane", async () => {
    const switchedTo: string[] = [];
    const searched: Array<{ mode: string; query: string }> = [];
    let currentMode: "series" | "anime" | "youtube" = "series";
    let scheduledSearch: (() => void) | undefined;
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const scheduled: {
      readonly handle: ReturnType<typeof setTimeout>;
      readonly run: () => void;
    }[] = [];
    const realHandles = new Set<ReturnType<typeof setTimeout>>();
    // Intercept only the 60ms lane-switch debounce so the test stays deterministic with zero sleep.
    // SAFETY: setTimeout's overloads cannot be written as one arrow; this wrapper preserves both call shapes.
    const setSpy = spyOn(globalThis, "setTimeout").mockImplementation(
      Object.assign(
        (fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
          if (ms === 60) {
            // A real handle, cleared immediately: identity is all the fake queue needs.
            const handle = origSetTimeout(() => {}, 0);
            origClearTimeout(handle);
            const run = () => fn(...rest);
            scheduled.push({ handle, run });
            scheduledSearch = run;
            return handle;
          }
          const real = origSetTimeout(fn, ms, ...rest);
          realHandles.add(real);
          return real;
        },
        { __promisify__: origSetTimeout.__promisify__ },
      ) as typeof setTimeout,
    );
    const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
      const index = scheduled.findIndex((item) => item.handle === id);
      if (index >= 0) {
        scheduled.splice(index, 1);
        return;
      }
      for (const real of realHandles) {
        if (real === id) {
          realHandles.delete(real);
          origClearTimeout(real);
          return;
        }
      }
    });

    const { handle, flush, frame } = mountBrowse({
      mode: "series",
      initialQuery: "dune",
      initialResults: [makeOption("1", "Dune", "2021")],
      initialSearchComplete: true,
      onSwitchLane: (targetMode, carry) => {
        currentMode = targetMode;
        switchedTo.push(targetMode);
        return {
          mode: targetMode,
          provider: targetMode === "youtube" ? "youtube" : "vidking",
          placeholder: targetMode === "youtube" ? "Type a video or channel" : "Type a title",
          commands: [FILTERS_COMMAND],
          query: carry?.query ?? "",
          searchOnOpen: Boolean(carry?.run && carry.query.trim()),
        };
      },
      onSearch: async (query) => {
        searched.push({ mode: currentMode, query });
        return { options: [makeOption("2", "Dune", "2021")], subtitle: "1 result" };
      },
    });
    try {
      await act(async () => {
        for (let i = 0; i < 6; i++) {
          handle.stdin.enqueue("\t");
        }
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });

      expect(switchedTo).toEqual(["anime", "youtube", "series", "anime", "youtube", "series"]);
      expect(searched).toEqual([]);
      expect(scheduled.length).toBe(1);

      await act(async () => {
        scheduledSearch?.();
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
      await flush();
      expect(searched).toEqual([{ mode: "series", query: "dune" }]);
      expect(frame()).toContain("Dune");
    } finally {
      setSpy.mockRestore();
      clearSpy.mockRestore();
      handle.unmount();
    }
  });

  test("Ctrl+U clears the typed text on YouTube even from results so retyping never doubles it", async () => {
    const searched: string[] = [];
    const { handle, press, frame } = mountBrowse({
      mode: "youtube",
      initialQuery: "lofi",
      initialResults: [makeOption("yt1", "Lofi Girl", "2024")],
      initialSearchComplete: true,
      onSearch: async (query) => {
        searched.push(query);
        return { options: [makeOption("yt2", "Lofi Beats", "2024")], subtitle: "1 result" };
      },
    });
    try {
      await press("\x15");
      for (const ch of "lofi") await press(ch);
      await press(ENTER);
      expect(searched).toEqual(["lofi"]);
      expect(frame()).not.toContain("lofilofi");
    } finally {
      handle.unmount();
    }
  });

  test("genre:notareal warns once and does not search or show as an active filter", async () => {
    const searched: string[] = [];
    const { handle, press, frame } = mountBrowse({
      onSearch: async (query) => {
        searched.push(query);
        return { options: [], subtitle: "" };
      },
    });
    try {
      for (const ch of "genre:notareal") await press(ch);
      await press(ENTER);
      expect(searched).toEqual([]);
      const out = frame();
      expect(out).toContain('Genre "notareal" is not recognised');
      expect(out).not.toContain("notareal ignored");
    } finally {
      handle.unmount();
    }
  });

  test("type:series genre:horror explains Horror is for films only and offers removing Series or Horror", async () => {
    const searched: string[] = [];
    const { handle, press, frame } = mountBrowse({
      initialQuery: "type:series genre:horror",
      onSearch: async (query) => {
        searched.push(query);
        if (query === "type:series genre:horror") {
          return {
            options: [],
            subtitle: "0 results",
            upstreamFilterBadges: ["type", "genres"],
            localFilterBadges: [],
            unsupportedFilterBadges: [],
          };
        }
        return { options: [makeOption("h1", "Hereditary", "2018")], subtitle: "1 result" };
      },
    });
    try {
      await press(ENTER);
      const empty = frame();
      expect(empty).toContain("Horror is for films only");
      expect(empty).not.toContain("Horror ignored");
      expect(empty).toContain("Remove Series");
      expect(empty).toContain("Remove Horror");

      // Enter runs the first button: Remove Series, keeping Horror.
      await press(ENTER);
      expect(searched).toEqual(["type:series genre:horror", "genre:horror"]);
      expect(frame()).toContain("Hereditary");
    } finally {
      handle.unmount();
    }
  });

  test("loading line uses plain filter words instead of raw filter tokens", async () => {
    const pending = Promise.withResolvers<BrowseShellSearchResponse<SearchResult>>();
    const { handle, press, flush, frame } = mountBrowse({
      initialQuery: "type:movie genre:horror rating:8",
      onSearch: () => pending.promise,
    });
    try {
      await press(ENTER);
      const loading = frame();
      expect(loading).toContain("Finding Films, Horror, 8 and up");
      expect(loading).not.toContain("type:movie");
      expect(loading).not.toContain("genre:horror");
      pending.resolve({ options: [], subtitle: "0 results" });
      await flush();
    } finally {
      handle.unmount();
    }
  });

  test("Home bottom line shows Ctrl+F filters and plain mode uses Down instead of ↓", () => {
    const normal = mountBrowse({ columns: 100, rows: 30 });
    try {
      const out = normal.frame();
      expect(out).toContain("Ctrl+F filters");
    } finally {
      normal.handle.unmount();
    }

    const prev = process.env.KUNAI_PLAIN;
    process.env.KUNAI_PLAIN = "1";
    const plain = mountBrowse({ columns: 100, rows: 30 });
    try {
      const out = plain.frame();
      expect(out).toContain("Down popular now");
      expect(out).toContain("Ctrl+F filters");
      expect(out).not.toContain("↓");
    } finally {
      if (prev === undefined) delete process.env.KUNAI_PLAIN;
      else process.env.KUNAI_PLAIN = prev;
      plain.handle.unmount();
    }
  });
});
