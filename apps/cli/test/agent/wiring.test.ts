/**
 * L2 wiring scenarios — the tests plan 010 was blocked on. Each one drives the
 * REAL root shell + session loop with keystrokes and asserts BOTH the rendered
 * frame and the committed SQLite/config state in the same run, catching the
 * failure class unit tests cannot see: the silent no-op (a key that updates
 * the screen but writes nothing, a flag persisted but never read).
 *
 * One session per test — sessions share process env, so they are sequential,
 * never concurrent (the driver enforces this with a throwing guard).
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { measureColumns } from "@/app-shell/shell-text";
import { gatePlaybackDependencies } from "@/app/playback/playback-dependency-gate";
import type { Container } from "@/container";
import { VLC_CAPABILITIES } from "@/domain/playback/player-capabilities";
import { probeCapabilities } from "@/ui";
import { DownloadJobsRepository, RecommendationCacheRepository } from "@kunai/storage";
import type { JsonObject } from "@kunai/types";

import { createAgentSession, type AgentSession } from "./agent-driver";
import { keyRow, onBrowse, onPlaying } from "./frame-match";
import { K } from "./keys";
import { onboardedConfig } from "./seed";

const SETTINGS_KEY = "/";

function occurrences(frame: string, needle: string): number {
  return frame.split(needle).length - 1;
}

describe("agent wiring · recommendation refresh", () => {
  it("keeps the highlighted search result as the download target after late picks arrive", async () => {
    const picksRequested = Promise.withResolvers<void>();
    const releasePicks = Promise.withResolvers<void>();
    const picksMapped = Promise.withResolvers<void>();
    let readResults: (() => readonly string[]) | undefined;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (url: Parameters<typeof fetch>[0]) => {
        if (!String(url).includes("/trending/all/week")) throw new Error("fixture request only");
        picksRequested.resolve();
        await releasePicks.promise;
        return Response.json({
          results: [{ id: 854, media_type: "movie", title: "Late Recommendation" }],
        });
      },
      { preconnect: originalFetch.preconnect },
    );
    try {
      await withSession(
        "wiring-late-picks",
        {
          network: "live",
          bootstrap: { initialRoute: "recommendation" },
          beforeMount({ container }) {
            readResults = () => container.stateManager.getState().searchResults.map((r) => r.title);
            container.downloadService.getEnqueueEligibility = () => ({ allowed: true });
            const service = container.resultEnrichmentService;
            const enrich = service.enrichResults.bind(service);
            service.enrichResults = async (results, options) => {
              const enriched = await enrich(results, options);
              if (options?.preloadedHistory && results[0]?.title === "Late Recommendation") {
                setImmediate(picksMapped.resolve);
              }
              return enriched;
            };
          },
        },
        async (s) => {
          await s.waitForFrame((f) => f.includes("Finding something to watch"), "cold picks");
          await picksRequested.promise;
          s.press("smoke", K.enter);
          await s.waitForFrame((f) => f.includes("▌ Smoke Movie"), "search results");
          releasePicks.resolve();
          await picksMapped.promise;
          expect(s.frame()).toContain("▌ Smoke Movie");
          await runCommand(s, "download");
          await s.waitForFrame((f) => /Download .+\?/u.test(f), "download confirmation");
          expect(s.frame()).toContain("Download Smoke Movie?");
          expect(readResults?.()).toEqual(["Smoke Movie", "Smoke Series"]);
        },
      );
    } finally {
      releasePicks.resolve();
      globalThis.fetch = originalFetch;
    }
  });
});

describe("agent wiring · first-run browse focus", () => {
  it("takes typed input on arrival and moves to picks only after Down", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      () => Promise.reject(new Error("network disabled for deterministic first-run focus test")),
      { preconnect: originalFetch.preconnect },
    );
    try {
      await withSession(
        "wiring-first-run-focus",
        {
          columns: 54,
          rows: 25,
          network: "live",
          bootstrap: { initialRoute: "recommendation" },
          beforeMount({ container }) {
            const now = Date.now();
            new RecommendationCacheRepository(container.cacheDb).set(
              "catalog:trending:series",
              JSON.stringify({
                cachedAt: now,
                sourceId: "tmdb",
                results: [
                  {
                    id: "tmdb:smoke-movie-1",
                    type: "movie",
                    title: "Smoke Movie",
                    year: "2026",
                    overview: "Compiled smoke movie",
                    posterPath: null,
                  },
                ],
              }),
              new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
              new Date(now).toISOString(),
            );
          },
        },
        async (s) => {
          await s.waitForFrame(
            (f) => onBrowse(f) && f.includes("Smoke Movie"),
            "first-run recommendation surface",
            20_000,
          );

          s.press("x");
          await s.waitForFrame((f) => /❯ x/u.test(f), "typed into the initial query field");
          s.press(K.backspace);
          await s.waitForFrame((f) => keyRow(f).includes("↓ results"), "query cleared");
          s.press(K.down);
          await s.waitForFrame(
            (f) => keyRow(f).includes("Enter play") && f.includes("▌ Smoke Movie"),
            "Down puts focus on the recommendation",
          );

          // A letter on a row goes back to searching instead of running a shortcut.
          s.press("series");
          await s.waitForFrame((f) => f.includes("❯ series"), "query draft accepted");
          s.press(K.enter);
          await s.waitForFrame(
            (f) => f.includes("▌ Smoke Series") && !f.includes("Smoke Movie"),
            "typed query searched",
          );
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  }, 45_000);
});

async function withSession(
  label: string,
  options: Parameters<typeof createAgentSession>[0],
  run: (session: AgentSession) => Promise<void>,
): Promise<void> {
  const session = await createAgentSession({ ...options, label });
  try {
    await run(session);
    session.assertPrivacyClean();
  } finally {
    await session.dispose();
  }
}

/** Letters search, so every command goes through the palette. */
async function runCommand(s: AgentSession, command: string): Promise<void> {
  s.press("/");
  await s.waitForFrame((f) => /type a command|Command palette/.test(f), "command palette");
  s.press(command, K.enter);
}

async function openSettingsPanel(s: AgentSession): Promise<void> {
  await s.waitForFrame(onBrowse, "browse shell");
  await runCommand(s, "settings");
  await s.waitForFrame(
    (f) => f.includes("Settings") && f.includes("next launch"),
    "settings panel with focused-row timing",
  );
  await s.waitSettled();
}

function expectFrameWithinWidth(frame: string, columns: number): void {
  for (const line of frame.split("\n")) {
    expect(measureColumns(line.trimEnd())).toBeLessThanOrEqual(columns);
  }
}

describe("agent wiring · settings effect timing and narrow rows", () => {
  it("keeps one focus glyph, uncollapsed rows, and a timing tag at 40x20", async () => {
    await withSession("wiring-settings-40", { columns: 40, rows: 20 }, async (s) => {
      await openSettingsPanel(s);
      const frame = s.frame();
      expectFrameWithinWidth(frame, 40);
      expect(occurrences(frame, "▌")).toBe(1);
      expect(frame).not.toContain("▌▸");
      expect(frame).not.toContain("▌ ▸");
      expect(frame).not.toContain("mode  mode");
      expect(frame).toContain("next launch");
    });
  }, 30_000);

  it("keeps one focus glyph, uncollapsed rows, and a timing tag at 120x32", async () => {
    await withSession("wiring-settings-120", { columns: 120, rows: 32 }, async (s) => {
      await openSettingsPanel(s);
      const frame = s.frame();
      expectFrameWithinWidth(frame, 120);
      expect(occurrences(frame, "▌")).toBe(1);
      expect(frame).not.toContain("▌▸");
      expect(frame).not.toContain("▌ ▸");
      expect(frame).not.toContain("mode  mode");
      expect(frame).toContain("next launch");
    });
  }, 30_000);

  it("plain mode fits 54x25 and an env-locked row explains itself without persisting", async () => {
    await withSession(
      "wiring-settings-env-lock",
      { columns: 54, rows: 25, extraEnv: { KUNAI_PLAIN: "1" } },
      async (s) => {
        await openSettingsPanel(s);
        expectFrameWithinWidth(s.frame(), 54);
        expect(s.frame()).toContain("[selected]");
        expect(s.frame()).toContain("next launch");

        s.press(K.down, K.down, K.down);
        await s.waitForFrame(
          (f) => f.includes("[selected] Plain /") && f.includes("(env)"),
          "env-locked plain-mode row focused",
        );
        await s.waitSettled();
        const before = s.snapshot();
        s.press(K.space);
        await s.waitForFrame(
          (f) => f.includes("Set by KUNAI_PLAIN; unset it to change here"),
          "env-lock reason",
        );

        const delta = s.diffSince(before);
        expect(delta.has("config.json")).toBe(false);
        expect(s.inspect().config().plainMode).toBe(false);
        expectFrameWithinWidth(s.frame(), 54);
      },
    );
  }, 30_000);
});

describe("agent wiring · settings toggle", () => {
  it("footer hints: Minimal persists to config.json and back", async () => {
    await withSession("wiring-settings", {}, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");

      // Open the palette → /settings → Footer hints submenu → Minimal.
      // Each step waits for its surface — a human does the same; typing into a
      // palette that hasn't rendered yet drops keys (verified by failure).
      s.press(SETTINGS_KEY);
      await s.waitForFrame((f) => f.includes("type a command"), "command palette");
      s.press("settings", K.enter);
      await s.waitForFrame((f) => f.includes("Footer hints"), "settings panel");
      // The panel frame renders before its input handlers are fully attached —
      // keys sent into that gap are dropped (verified: immediate Down+Enter
      // never opened the submenu). A human's next keystroke lands after seeing
      // the settled surface; waitSettled is that beat.
      await s.waitSettled();
      s.press(K.down, K.enter);
      await s.waitForFrame((f) => f.includes("Minimal"), "footer-hints submenu");
      // Same input-attach gap as the panel: keys sent the instant the submenu
      // renders can be dropped — and "Minimal" matches the open submenu's
      // option row even when nothing was picked, so the frame predicate alone
      // can't tell pick from no-op. Settle, then assert the PICKED state:
      // the submenu closes and the General panel list returns — Mascot & tips
      // still lives in General after the five-section merge; Usage analytics
      // moved to Privacy & System.
      await s.waitSettled();
      s.press(K.down, K.enter);
      await s.waitForFrame(
        (f) => f.includes("Mascot & tips") && f.includes("Minimal"),
        "pick applied — panel shows Minimal",
      );

      // Frame claims it AND the debounced config write lands — both required.
      await s.waitForBackend(
        (i) => i.config().footerHints === "minimal",
        "config.footerHints === minimal",
      );

      // Reverse the same path — a one-way door is a bug, not a feature.
      // Verified: the cursor stays on the picked row, so Enter reopens the
      // submenu with the cursor already on Detailed — no navigation through
      // unrelated sections (hazard 3 is a real risk of sloppy key plans).
      s.press(K.enter);
      await s.waitForFrame((f) => f.includes("Detailed"), "footer-hints submenu again");
      await s.waitSettled();
      s.press(K.enter);
      await s.waitForFrame(
        (f) => f.includes("Mascot & tips") && f.includes("Detailed"),
        "pick applied — panel shows Detailed",
      );
      await s.waitForBackend(
        (i) => i.config().footerHints === "detailed" || i.config().footerHints === undefined,
        "config.footerHints back to detailed",
      );
    });
  }, 30_000);
});

describe("agent wiring · destructive confirmations", () => {
  function seedHistoryRows({ container }: { readonly container: Container }): void {
    const base = {
      episode: { season: 1, episode: 2 },
      positionSeconds: 120,
      durationSeconds: 1200,
      completed: false,
      providerId: "videasy",
    };
    container.historyRepository.upsertProgress({
      title: { id: "fixture:fleetest-one", kind: "series", title: "Fleetest One" },
      ...base,
      updatedAt: "2026-11-20T10:00:00.000Z",
    });
    container.historyRepository.upsertProgress({
      title: { id: "fixture:fleetest-two", kind: "series", title: "Fleetest Two" },
      ...base,
      updatedAt: "2026-11-21T10:00:00.000Z",
    });
  }

  for (const [columns, rows] of [
    [120, 32],
    [54, 25],
    [40, 20],
  ]) {
    it(`History and Up Next arm, cancel, keep filters, and disarm on movement at ${columns}x${rows}`, async () => {
      await withSession(
        `wiring-confirm-strip-${columns}x${rows}`,
        { columns, rows, beforeMount: seedHistoryRows },
        async (s) => {
          await s.waitForFrame(onBrowse, "browse shell");

          // Up Next: x arms, never deletes; Escape cancels the strip and keeps
          // the overlay open; y is the only confirming key.
          s.press("movie", K.enter);
          await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
          const queueBaseline = s.inspect().queue().length;
          await runCommand(s, "queue-add");
          await s.waitForBackend(
            (i) => i.queue().length === queueBaseline + 1,
            "playlist_queue +1",
          );
          await runCommand(s, "up-next");
          await s.waitForFrame((f) => f.includes("UP NEXT"), "up-next surface");
          await s.waitSettled();
          s.press("x");
          await s.waitForFrame(
            (f) => f.includes("[y] remove") && f.includes("[esc] cancel"),
            "up-next confirm footer",
          );
          expect(s.frame()).not.toContain("[enter] play");
          s.press(K.esc);
          await s.waitForFrame(
            (f) => f.includes("UP NEXT") && f.includes("Smoke") && !f.includes("[y] remove"),
            "Escape disarms while Up Next stays open",
          );
          expect(s.inspect().queue()).toHaveLength(queueBaseline + 1);
          s.press("x");
          await s.waitForFrame((f) => f.includes("[y] remove"), "up-next re-armed");
          await s.waitSettled();
          s.press("y");
          await s.waitForBackend(
            (i) => i.queue().length === queueBaseline,
            "playlist_queue back to baseline after y",
          );
          s.press(K.esc);
          await s.waitForFrame((f) => !f.includes("UP NEXT"), "queue closed");

          // History: the armed strip owns the footer, Escape cancels it before
          // the typed filter, and moving the selection disarms without deleting.
          await runCommand(s, "history");
          await s.waitForFrame((f) => f.includes("Fleete"), "history overlay rows");
          await s.waitSettled();
          const historyBaseline = s.inspect().history().length;
          s.press("x");
          await s.waitForFrame(
            (f) => f.includes("[y] delete") && f.includes("[esc] cancel"),
            "history confirm footer",
          );
          expect(s.frame()).not.toContain("[enter] resume");
          s.press(K.esc);
          await s.waitForFrame(
            (f) => f.includes("History") && f.includes("Fleete") && !f.includes("[y] delete"),
            "Escape disarms while History stays open",
          );
          expect(s.inspect().history()).toHaveLength(historyBaseline);

          s.press("ee");
          await s.waitForFrame((f) => f.includes("Filter: ee"), "history filter typed");
          s.press(K.delete);
          await s.waitForFrame((f) => f.includes("[y] delete"), "confirm armed over filter");
          s.press(K.esc);
          await s.waitForFrame(
            (f) => f.includes("Filter: ee") && !f.includes("[y] delete"),
            "Escape cancels confirmation before clearing filter",
          );

          s.press(K.delete);
          await s.waitForFrame((f) => f.includes("[y] delete"), "confirm re-armed");
          s.press(K.down);
          await s.waitForFrame(
            (f) => !f.includes("[y] delete"),
            "moving the selection disarms the confirmation",
          );
          expect(s.inspect().history()).toHaveLength(historyBaseline);
        },
      );
    }, 60_000);
  }
});

describe("agent wiring · session undo", () => {
  it("queueing a result offers an undo that restores playlist_queue exactly", async () => {
    await withSession("wiring-undo-queue", {}, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");

      s.press("movie", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");

      const baseline = s.inspect().queue();
      await runCommand(s, "queue-add");
      await s.waitForBackend((i) => i.queue().length === baseline.length + 1, "playlist_queue +1");
      // The affordance is a frame claim AND a DB fact: strip advertises z
      // while the row sits committed underneath it.
      await s.waitForFrame((f) => f.includes("added to queue · Ctrl+Z undo"), "undo strip");

      s.press(K.ctrlZ);
      await s.waitForFrame((f) => f.includes("undid queue add"), "undo outcome line");
      await s.waitForBackend(
        (i) => i.queue().length === baseline.length,
        "playlist_queue back to baseline after z",
      );

      // The undo wrote nothing new to undo: a second z is a silent no-op —
      // no error surface, no strip, no DB drift.
      await s.waitForFrame((f) => f.includes("Compiled smoke movie"), "details beside the row");
      const frameAfterUndo = s.frame();
      s.press(K.ctrlZ);
      await s.waitSettled();
      expect(s.frame()).toBe(frameAfterUndo);
      expect(s.inspect().queue().length).toBe(baseline.length);
    });
  }, 30_000);

  it("x inside Up Next journals a removal that z reverses", async () => {
    await withSession("wiring-undo-remove", {}, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");

      s.press("movie", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
      await runCommand(s, "queue-add");
      await s.waitForBackend((i) => i.queue().length === 1, "queued");
      // Consume the add's undo affordance so the remove is what z pops.
      s.press(K.ctrlZ);
      await s.waitForBackend((i) => i.queue().length === 0, "add undone");
      await runCommand(s, "queue-add");
      await s.waitForBackend((i) => i.queue().length === 1, "queued again");

      await runCommand(s, "up-next");
      await s.waitForFrame((f) => f.includes("UP NEXT"), "up-next surface");
      await s.waitSettled();
      // Destructive remove is explicit: x arms the row-keyed strip and y is
      // what the undo journal must capture.
      s.press("x");
      await s.waitForFrame((f) => f.includes("[y] remove"), "remove armed");
      s.press("y");
      await s.waitForBackend((i) => i.queue().length === 0, "y removed the row");

      s.press(K.ctrlZ);
      await s.waitForBackend(
        (i) => i.queue().length === 1 && i.queue()[0]?.status === "pending",
        "z restored the removed row",
      );
    });
  }, 45_000);
});

describe("agent wiring · post-play history", () => {
  it("a played title lands in history_progress", async () => {
    await withSession("wiring-history", { mpv: "fake" }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");

      s.press("movie", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
      s.press(K.enter);
      // Fake-mpv playback runs a real process spawn + EOF path — on a loaded
      // CI runner that exceeds the default 10s frame budget.
      await s.waitForFrame((f) => f.includes("Stopped early"), "post-play surface", 30_000);

      await s.waitForBackend(
        (i) => i.history().some((row) => row.title_id === "tmdb:smoke-movie-1"),
        "history_progress contains the played title",
      );
    });
  }, 45_000);
});

describe("agent wiring · post-play shell v4 state", () => {
  it("keeps stopped-early honest and inside a 40-column terminal", async () => {
    await withSession(
      "wiring-post-play-narrow",
      { mpv: "fake", columns: 40, rows: 20 },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("movie", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
        s.press(K.enter);
        await s.waitForFrame((f) => f.includes("Stopped early"), "post-play surface", 30_000);

        const frame = s.frame();
        expect(frame).not.toContain("Up Next");
        expect(keyRow(frame)).toContain("Enter resume");
        expect(frame).not.toContain("x cancel");
        expect(frame).not.toContain("▶ RESUME");
        expect(occurrences(frame, "Resume")).toBe(1);
        for (const line of frame.split("\n")) {
          expect(measureColumns(line.trimEnd())).toBeLessThanOrEqual(40);
        }
      },
    );
  }, 45_000);
});

describe("agent wiring · calendar error state", () => {
  it("shows an issue header and dedicated retry footer without dead day chrome", async () => {
    await withSession(
      "wiring-calendar-error",
      { providers: "none", columns: 120, rows: 32 },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("/", "calendar", K.enter);
        await s.waitForFrame(
          (f) => f.includes("Could not reach the release schedule") && f.includes("● issue"),
          "settled calendar issue",
        );
        const frame = s.frame();
        expect(frame).toContain("● issue");
        expect(frame).not.toContain("● ready");
        expect(keyRow(frame)).toContain("r retry");
        expect(keyRow(frame)).toContain("Esc home");
        expect(frame).not.toContain("anime mode");
        expect(frame).not.toContain("← → day");
        expect(s.sessionState().searchState).toBe("error");
      },
    );
  }, 45_000);
});

describe("agent wiring · shell v4 narrow layout", () => {
  it("keeps 40-column search rows below the scroll affordance", async () => {
    await withSession("wiring-browse-narrow", { columns: 40, rows: 22 }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press("smoke", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");

      const frame = s.frame();
      expect(frame).not.toContain("▼ ...e Movie");
      expect(frame).toContain("Smoke Movie");
      expect(frame).toContain("Smoke Series");
      expect(keyRow(frame)).toContain("Enter play");
      for (const line of frame.split("\n")) {
        expect(measureColumns(line.trimEnd())).toBeLessThanOrEqual(40);
      }
    });
  }, 45_000);

  it("shows a useful command palette window at 120 columns", async () => {
    await withSession("wiring-palette-wide", { columns: 120, rows: 32 }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press("/");
      await s.waitForFrame((f) => f.includes("GLOBAL"), "browse command palette");

      const commandRows = s
        .frame()
        .split("\n")
        .filter((line) => /^\s+▌? \/[a-z]/u.test(line));
      expect(commandRows.length).toBeGreaterThanOrEqual(6);
    });
  }, 45_000);

  it("ranks a queued local-title prefix above fuzzy commands for /sm", async () => {
    await withSession("wiring-palette-sm-title", { columns: 54, rows: 25 }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press("movie", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
      await runCommand(s, "queue-add");
      await s.waitForBackend(
        (i) => i.queue().some((row) => row.title_id === "tmdb:smoke-movie-1"),
        "Smoke Movie queued",
      );

      s.press("/", "sm");
      await s.waitForFrame(
        (f) => f.includes("JUMP TO") && f.includes("Smoke Movie") && f.includes("/history"),
        "ranked /sm palette",
      );
      const paletteFrame = s.frame().slice(s.frame().indexOf("JUMP TO"));
      expect(paletteFrame.indexOf("Smoke Movie")).toBeGreaterThanOrEqual(0);
      expect(paletteFrame.indexOf("/history")).toBeGreaterThanOrEqual(0);
      expect(paletteFrame.indexOf("Smoke Movie")).toBeLessThan(paletteFrame.indexOf("/history"));

      s.press(K.esc);
      await s.waitForFrame((f) => !f.includes("JUMP TO"), "palette closed by Esc");
      expect(s.inspect().queue()).toHaveLength(1);
      expect(s.inspect().history()).toEqual([]);
    });
  }, 45_000);

  it("offers catalog search for an unmatched query and Enter searches the current TMDB lane", async () => {
    await withSession("wiring-palette-search-fallback", { columns: 120, rows: 32 }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press("/", "frieren");
      await s.waitForFrame(
        (f) => f.includes('Search catalog for "frieren"'),
        "catalog-search fallback row",
      );

      s.press(K.esc);
      await s.waitForFrame(
        (f) => !f.includes('Search catalog for "frieren"'),
        "fallback palette closed by Esc",
      );
      expect(s.sessionState().searchState).toBe("idle");

      // `/` reopens the surviving draft; typing it again would duplicate it.
      s.press("/", K.enter);
      await s.waitForFrame(
        (f) => f.includes("Frieren: Beyond Journey's End") && f.includes("1 result"),
        "frieren catalog results",
      );
      expect(s.sessionState().searchQuery).toBe("frieren");
      expect(s.sessionState().searchState).toBe("ready");
    });
  }, 45_000);

  it("uses the same catalog-search fallback in the anime lane", async () => {
    await withSession(
      "wiring-palette-search-fallback-anime",
      { columns: 120, rows: 32 },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press(K.tab);
        await s.waitForFrame((f) => f.includes("Tab YouTube"), "anime lane");
        s.press("/", "frieren", K.enter);
        await s.waitForFrame(
          (f) => f.includes("Frieren: Beyond Journey's End") && f.includes("1 result"),
          "anime frieren catalog results",
        );
        expect(s.sessionState().mode).toBe("anime");
        expect(s.sessionState().searchQuery).toBe("frieren");
      },
    );
  }, 45_000);

  it("keeps the catalog-search fallback usable in plain mode", async () => {
    await withSession(
      "wiring-palette-search-fallback-plain",
      { columns: 54, rows: 25, extraEnv: { KUNAI_PLAIN: "1" } },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("/", "frieren", K.enter);
        await s.waitForFrame(
          (f) => f.includes("> Frieren: Beyond Journey's End"),
          "plain-mode frieren catalog results",
        );
        expect(s.sessionState().searchQuery).toBe("frieren");
      },
    );
  }, 45_000);

  it("keeps Where to start compact and escapable at 120x32", async () => {
    await withSession(
      "wiring-start-menu-compact-wide",
      {
        columns: 120,
        rows: 32,
        mpv: "fake",
        beforeMount({ container }) {
          container.historyRepository.upsertProgress({
            title: { id: "tmdb:smoke-series-1", kind: "series", title: "Smoke Series" },
            episode: { season: 1, episode: 1 },
            positionSeconds: 1400,
            durationSeconds: 1400,
            completed: true,
            providerId: "videasy",
            updatedAt: "2026-11-20T10:00:00.000Z",
          });
        },
      },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("series", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Series"), "series fixture results");
        await runCommand(s, "menu");
        await s.waitForFrame((f) => f.includes("Where to start?"), "starting-point dialog");
        const frame = s.frame();
        expect(frame).not.toContain("Type to narrow this list");
        expect(frame).not.toContain("Filter");

        s.press(K.down);
        await s.waitForFrame((f) => f.includes("▌ ☰ Pick"), "arrow moves compact selection");
        s.press(K.esc);
        await s.waitForFrame(
          (f) => onBrowse(f) && !f.includes("Where to start?"),
          "Esc returns to browse without playback",
        );
        expect(
          s
            .inspect()
            .history()
            .filter((row) => row.title_id === "tmdb:smoke-series-1"),
        ).toHaveLength(1);
      },
    );
  }, 45_000);

  it("keeps Where to start compact and number-keyed at 40x20", async () => {
    await withSession(
      "wiring-start-menu-compact-narrow",
      {
        columns: 40,
        rows: 20,
        mpv: "fake",
        beforeMount({ container }) {
          container.historyRepository.upsertProgress({
            title: { id: "tmdb:smoke-series-1", kind: "series", title: "Smoke Series" },
            episode: { season: 1, episode: 1 },
            positionSeconds: 1400,
            durationSeconds: 1400,
            completed: true,
            providerId: "videasy",
            updatedAt: "2026-11-20T10:00:00.000Z",
          });
        },
      },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("series", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Series"), "series fixture results");
        await runCommand(s, "menu");
        await s.waitForFrame((f) => f.includes("Where to start?"), "starting-point dialog");
        expect(s.frame()).not.toContain("Type to narrow this list");
        expect(s.frame()).not.toContain("Filter");

        s.press("2");
        // The fixture has no season metadata, so the activated Pick flow
        // cancels cleanly; the observable proof is that the key did not drop
        // into the dialog as text — it ran row 2 and closed the menu.
        await s.waitForFrame(
          (f) => f.includes("Smoke Series") && !f.includes("Where to start?"),
          "number shortcut activates Pick season/episode",
        );
      },
    );
  }, 45_000);

  it("keeps the title, stop and commands on a 40-column playing screen", async () => {
    await withSession(
      "wiring-playback-narrow",
      { mpv: "fake", fakeMpvMode: "hold", columns: 40, rows: 20 },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
        s.press(K.enter);
        await s.waitForFrame(onPlaying, "playback live", 30_000);

        const frame = s.frame();
        expectFrameWithinWidth(frame, 40);
        expect(frame).toMatch(/Smoke Movie +Share/);
        expect(keyRow(frame)).toContain("q stop");
        expect(keyRow(frame)).toContain("/ c");
      },
    );
  }, 45_000);
});

describe("agent wiring · anime episode picker", () => {
  it("opens with the cursor on an episode, so one Enter plays it", async () => {
    // The picker used to open on nothing when the current episode was not in
    // the list (here: episode 1 of a title offering only 7), so Enter was a
    // silent no-op until the user pressed ↓.
    await withSession("wiring-anime-episode", { mpv: "fake" }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press(K.tab);
      await s.waitForFrame((f) => f.includes("Tab YouTube"), "anime mode");
      s.press("smoke", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Anime"), "anime fixture results");
      s.press(K.enter);
      await s.waitForFrame((f) => f.includes("▌ Episode 7"), "episode picker with a cursor");
      await s.waitSettled();
      s.press(K.enter);
      await s.waitForFrame((f) => f.includes("Stopped early"), "post-play surface", 30_000);

      await s.waitForBackend(
        (i) =>
          i
            .history()
            .some((row) => row.title_id === "anilist:smoke-anime-1" && row.media_kind === "anime"),
        "history_progress records the anime episode",
      );
    });
  }, 45_000);
});

describe("agent wiring · next up on the home row", () => {
  it("a finished episode with a later aired one offers it, and Enter plays it", async () => {
    // Episode 1 finished; the release cache knows episode 6 aired long ago,
    // so reconciliation calls the title caught-up (nothing aired since the
    // last watch). The home row must still offer episode 2.
    const finishedAt = "2026-11-20T10:00:00.000Z";
    const seedNextUp = ({ container }: { readonly container: Container }) => {
      container.historyRepository.upsertProgress({
        title: { id: "tmdb:smoke-series-1", kind: "series", title: "Smoke Series" },
        episode: { season: 1, episode: 1 },
        positionSeconds: 1400,
        durationSeconds: 1400,
        completed: true,
        // The fixture provider stands in for videasy; real rows always carry
        // the provider they played on.
        providerId: "videasy",
        updatedAt: finishedAt,
      });
      container.releaseProgressCache.upsert({
        titleId: "tmdb:smoke-series-1",
        mediaKind: "series",
        source: "tmdb",
        title: "Smoke Series",
        anchorSeason: 1,
        anchorEpisode: 1,
        latestAiredSeason: 1,
        latestAiredEpisode: 6,
        newEpisodeCount: 0,
        status: "caught-up",
        checkedAt: finishedAt,
        nextCheckAt: "2999-01-01T00:00:00.000Z",
        staleAfterAt: "2999-01-01T00:00:00.000Z",
        sourceFingerprint: "wiring:next-up",
        errorCount: 0,
      });
    };

    await withSession("wiring-next-up", { mpv: "fake", beforeMount: seedNextUp }, async (s) => {
      await s.waitForFrame(
        (f) => f.includes("Smoke Series") && /Episode 2 +Up next/.test(f),
        "next-up continue row",
      );
      await s.waitSettled();

      s.press(K.enter);
      await s.waitForFrame((f) => f.includes("Stopped early"), "post-play surface", 30_000);

      await s.waitForBackend(
        (i) =>
          i
            .history()
            .some(
              (row) =>
                row.title_id === "tmdb:smoke-series-1" && row.season === 1 && row.episode === 2,
            ),
        "history_progress records episode 2, the next-up target",
      );
    });
  }, 45_000);
});

describe("agent wiring · notifications inbox", () => {
  /**
   * The harness has no signal producer wired to the fixture catalog, so the
   * notice is written the way NotificationService persists it — a row in the
   * notifications table with the full media identity in item_json. Reads are
   * live (NotificationService.listActive queries per open), so a post-boot
   * insert surfaces like a real notice.
   */
  function seedEpisodeNotification(
    session: AgentSession,
    notice: {
      readonly dedupKey: string;
      readonly title: string;
      readonly body: string;
      readonly item: JsonObject;
    },
  ): void {
    const db = new Database(join(session.profile.paths.dataDir, "kunai-data.sqlite"));
    try {
      const now = new Date().toISOString();
      db.query(
        `INSERT INTO notifications
           (id, dedup_key, kind, title, body, item_json, action_json, created_at, updated_at)
         VALUES (?, ?, 'new-episode', ?, ?, ?, '["dismiss"]', ?, ?)`,
      ).run(
        `seed-${notice.dedupKey}`,
        notice.dedupKey,
        notice.title,
        notice.body,
        JSON.stringify(notice.item),
        now,
        now,
      );
    } finally {
      db.close();
    }
  }

  it("Enter on an episode notice plays it through the awaited inbox route", async () => {
    await withSession("wiring-inbox-play", { mpv: "fake" }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      seedEpisodeNotification(s, {
        dedupKey: "wiring:smoke-series-s1e2",
        title: "Smoke Series S01E02 available",
        body: "episode 2 just landed",
        item: {
          mediaKind: "series",
          contentType: "series",
          titleId: "tmdb:smoke-series-1",
          title: "Smoke Series",
          season: 1,
          episode: 2,
        },
      });

      // Awaited route: the browse palette's /notifications awaits the outcome
      // bridge — Enter resolves a playback outcome into a history-entry.
      s.press("/");
      await s.waitForFrame((f) => f.includes("type a command"), "command palette");
      s.press("notifications", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Series S01E02"), "inbox row");
      await s.waitSettled();

      s.press(K.enter);
      await s.waitForFrame((f) => f.includes("Stopped early"), "post-play surface", 30_000);

      await s.waitForBackend(
        (i) =>
          i
            .history()
            .some(
              (row) =>
                row.title_id === "tmdb:smoke-series-1" && row.season === 1 && row.episode === 2,
            ),
        "history_progress contains the announced episode",
      );
    });
  }, 45_000);

  it("Enter self-delivers a title switch while playback is live", async () => {
    // `hold` keeps the fake mpv alive so the notifications overlay can open
    // over a genuinely-playing session — the direct-dispatch delivery target.
    await withSession(
      "wiring-inbox-play-direct",
      { mpv: "fake", fakeMpvMode: "hold" },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        seedEpisodeNotification(s, {
          dedupKey: "wiring:smoke-anime-ep7",
          title: "Smoke Anime ep 7 available",
          body: "absolute episode 7 just landed",
          item: {
            mediaKind: "anime",
            titleId: "anilist:smoke-anime-1",
            title: "Smoke Anime",
            absoluteEpisode: 7,
          },
        });

        // Start live playback of the smoke movie — it holds instead of ending.
        s.press("movie", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
        s.press(K.enter);
        await s.waitForFrame(onPlaying, "playback live", 30_000);

        // Direct route: /history opens a root overlay over the live playback
        // mount; the overlay's own / palette then dispatches OPEN_OVERLAY with
        // no bridge awaiter, so the row must self-deliver a switch-title.
        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "command palette");
        s.press("history", K.enter);
        await s.waitForFrame((f) => f.includes("History"), "history overlay");
        await s.waitSettled();

        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "overlay command palette");
        s.press("notifications", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Anime ep 7"), "inbox row (direct)");
        await s.waitSettled();

        // Live playback gates play-now behind "Switch playback?" first.
        s.press(K.enter);
        await s.waitForFrame((f) => f.includes("Switch playback"), "switch confirmation");
        await s.waitSettled();
        s.press(K.enter);

        // Proof the announced title actually launched: the resolve/startup
        // diagnostics carry the title id — a frame claim alone would also
        // match the lingering inbox toast.
        await s.waitForBackend(
          (i) =>
            i
              .tableRows("cache.diagnostic_events")
              .some((row) => row.includes("anilist:smoke-anime-1")),
          "playback startup diagnostics for the announced anime title",
          30_000,
        );
      },
    );
  }, 60_000);
});

describe("agent wiring · details sheet", () => {
  it("opens in place of the results and closes back to the row", async () => {
    await withSession("wiring-details", { columns: 120, rows: 32 }, async (s) => {
      await s.waitForFrame(onBrowse, "browse shell");
      s.press("movie", K.enter);
      await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");

      s.press(K.right);
      await s.waitForFrame((f) => f.includes("Smoke Movie") && !onBrowse(f), "title view");
      const detailsFrame = s.frame();
      expect(detailsFrame).not.toContain("Smoke Series");
      expect(keyRow(detailsFrame)).toContain("Enter play");
      expect(keyRow(detailsFrame)).toContain("Esc");

      s.press(K.esc);
      await s.waitForFrame(
        (f) => onBrowse(f) && f.includes("▌ Smoke Movie"),
        "details closes back to the highlighted result",
      );
    });
  }, 30_000);
});

describe("agent wiring · offline mode", () => {
  it("offline mode parks on the library instead of starving the session loop", async () => {
    // Regression for the livelock: offlineMode + empty query used to return a
    // synchronous `cancelled` from SearchPhase, and SessionController retried
    // it on pure microtasks — CPU spin, SIGINT undeliverable, dispose() never
    // resolving (only SIGKILL stopped the process). On the buggy code this
    // test times out before the first frame; on the fix the library surface
    // mounts, Esc closes and re-parks it, and shutdown lands through the
    // parked wait.
    await withSession(
      "wiring-offline",
      { seed: { ...onboardedConfig(), offlineMode: true } },
      async (s) => {
        await s.waitForFrame((f) => f.includes("Library"), "offline library surface");

        s.press(K.esc);
        await s.waitSettled();
        await s.waitForFrame((f) => f.includes("Library"), "library re-parked after esc");

        s.press(K.ctrlC);
        await s.waitSettled();
        expect(s.quitRequested()).not.toBeNull();
      },
    );
  }, 30_000);
});

describe("agent wiring · playback failure", () => {
  it.skipIf(process.platform !== "linux")(
    "the VLC failure panel gives the Arch VLC command",
    async () => {
      let showFailure: (() => void) | undefined;
      await withSession(
        "wiring-vlc-install",
        {
          extraEnv: { PATH: process.env.PATH ?? "" },
          async beforeMount({ container, profile }) {
            const pacman = join(profile.rootDir, "pacman");
            await Bun.write(pacman, "#!/bin/sh\nexit 0\n");
            chmodSync(pacman, 0o755);
            process.env.PATH = `${profile.rootDir}:${process.env.PATH}`;
            const playerMode = { kind: "managed-vlc" } as const;
            const capabilitySnapshot = await probeCapabilities({
              playerMode,
              which: () => null,
              listPathEntries: () => [],
              exists: () => false,
            });
            Object.assign(container, { capabilitySnapshot });
            const gate = await gatePlaybackDependencies({
              player: { isAvailable: async () => false },
              playerMode,
            });
            if (gate.ok) throw new Error("VLC should be missing in this fixture");
            showFailure = () => {
              container.stateManager.dispatch({
                type: "SET_PLAYBACK_PROBLEM",
                problem: gate.problem,
              });
              container.stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "error" });
            };
          },
        },
        async (s) => {
          await s.waitForFrame(onBrowse, "browse shell");
          showFailure?.();
          await s.waitForFrame((f) => f.includes("VLC is not installed"), "VLC failure");
          const panel = s.frame().split("VLC is not installed")[1];
          expect(panel).toContain("sudo pacman -S vlc vlc-plugin-ffmpeg");
          expect(panel).not.toContain("apt install");
          expect(s.inspect().history()).toEqual([]);
        },
      );
    },
  );

  it("an exhausted startup failover still lets the session shut down", async () => {
    // Regression for the abort-blind error wait: showPlaybackError parked on a
    // stateManager.subscribe predicate that only a user dismissal could
    // satisfy — context.signal was never wired in, so after failover exhausted
    // its budget the phase outlived the abort and dispose() timed out on run().
    // withSession's finally disposes the session: pre-fix that threw after the
    // stop deadline; on the fix the abort releases the wait and it settles.
    await withSession(
      "wiring-failover",
      { mpv: "fake", fakeMpvMode: "fail-pre-loaded" },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
        s.press(K.enter);
        // Assert the failure actually happened from the backend — the frame
        // text on the failure surface is presentation detail; the committed
        // diagnostics row is the truth. Failover hops + diagnostic writes can
        // exceed the 10s budget on a loaded CI runner — the assertion is the
        // wait, not the speed.
        await s.waitForBackend(
          (i) =>
            i.tableRows("cache.diagnostic_events").some((row) => /failover|exhausted/i.test(row)),
          "diagnostic_events records failover exhaustion",
          30_000,
        );
      },
    );
  }, 45_000);
});

describe("agent wiring · first-run Browse", () => {
  it("keeps the field and its keys on screen while picks load at 40×16", async () => {
    const picks = Promise.withResolvers<Response>();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(() => picks.promise, {
      preconnect: originalFetch.preconnect,
    });
    try {
      await withSession(
        "wiring-cold-start-floor",
        {
          columns: 40,
          rows: 16,
          network: "live",
          bootstrap: { initialRoute: "recommendation" },
        },
        async (s) => {
          await s.waitForFrame((f) => f.includes("Finding something to watch"), "cold cache");
          expect(s.frame()).toContain("Type a title");
          expect(keyRow(s.frame())).toContain("Esc cancel");
          picks.resolve(new Response("fixture ended", { status: 503 }));
        },
      );
    } finally {
      picks.resolve(new Response("fixture ended", { status: 503 }));
      globalThis.fetch = originalFetch;
    }
  });

  it("the field is live before the picks land, and a typed query searches", async () => {
    // The landing a never-onboarded install gets. Picks used to be awaited
    // before Browse mounted (no typing until the catalog answered) and then
    // took focus when they arrived, so "type a title, press Enter" opened a
    // recommendation. Whether the picks land before, during or after the
    // typing below is exactly the race this must survive, so the scenario
    // does not wait for them.
    await withSession(
      "wiring-first-browse",
      { seed: "fresh", bootstrap: { initialRoute: "recommendation" }, mpv: "fake" },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
        expect(s.frame()).toContain("2 results");
        // Backend witness: Enter searched. Nothing was resolved or played.
        expect(s.inspect().history()).toEqual([]);

        // The reverse case: Enter on the result list is what plays.
        s.press(K.enter);
        await s.waitForBackend(
          (i) => i.history().length > 0,
          "history records the title the user chose",
          30_000,
        );
        expect(s.inspect().history()[0]?.title_id).toBe("tmdb:smoke-movie-1");
      },
    );
  }, 60_000);
});

describe("agent wiring · setup owns the machine verdict", () => {
  it("/setup hides the shell's capability strip at 100×30, and Browse shows it again", async () => {
    // On a machine missing mpv and ffmpeg the shell strip sat above setup,
    // which already reports this machine, and pushed the frame past 30 rows:
    // the terminal scrolled and the setup rows rendered one line off.
    let forgetPlayers = () => {};
    await withSession(
      "wiring-setup-strip",
      {
        columns: 100,
        rows: 30,
        async beforeMount({ container }) {
          const capabilitySnapshot = await probeCapabilities({
            playerMode: { kind: "managed-mpv" },
            which: () => null,
            listPathEntries: () => [],
            exists: () => false,
          });
          forgetPlayers = () => Object.assign(container, { capabilitySnapshot });
          forgetPlayers();
        },
      },
      async (s) => {
        const strip = "mpv is missing. Nothing can play";
        await s.waitForFrame(onBrowse, "browse shell");
        await s.waitForFrame((f) => f.includes(strip), "capability strip in Browse");

        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "command palette");
        s.press("setup", K.enter);
        await s.waitForFrame((f) => f.includes("Enter check again"), "setup mounted");
        expect(s.frame()).not.toContain(strip);
        expect(s.frame().split("\n").length).toBeLessThanOrEqual(30);

        // Setup looked at the real machine; put the empty one back.
        forgetPlayers();
        s.press(K.esc);
        await s.waitForFrame(onBrowse, "back in browse");
        await s.waitForFrame((f) => f.includes(strip), "strip returns outside setup");
      },
    );
  }, 45_000);
});

describe("agent wiring · failover banner and startup failure", () => {
  const viewports = [
    { columns: 120, rows: 32, plain: false },
    { columns: 54, rows: 25, plain: false },
    { columns: 40, rows: 20, plain: false },
    { columns: 80, rows: 24, plain: true },
  ];

  for (const viewport of viewports) {
    const label = `${viewport.columns}x${viewport.rows}${viewport.plain ? " plain" : ""}`;

    it(`startup failure stays on the failed screen at ${label}`, async () => {
      await withSession(
        `wiring-startup-failure-${viewport.columns}x${viewport.rows}${viewport.plain ? "-plain" : ""}`,
        {
          mpv: "fake",
          fakeMpvMode: "fail-pre-loaded",
          columns: viewport.columns,
          rows: viewport.rows,
          extraEnv: viewport.plain ? { KUNAI_PLAIN: "1" } : undefined,
        },
        async (s) => {
          await s.waitForFrame(onBrowse, "browse shell");
          s.press("smoke", K.enter);
          await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
          s.press(K.enter);
          await s.waitForFrame(
            (f) => f.includes("The stream stopped") || f.includes("It did not start"),
            "failed screen",
            45_000,
          );
          const frame = s.frame();
          expect(frame).toContain("Try again");
        },
      );
    }, 70_000);

    it(`resolving does not claim to be playing before launch at ${label}`, async () => {
      await withSession(
        `wiring-resolving-${viewport.columns}x${viewport.rows}${viewport.plain ? "-plain" : ""}`,
        {
          mpv: "fake",
          fakeMpvMode: "hold",
          columns: viewport.columns,
          rows: viewport.rows,
          extraEnv: viewport.plain ? { KUNAI_PLAIN: "1" } : undefined,
        },
        async (s) => {
          await s.waitForFrame(onBrowse, "browse shell");
          s.press("smoke", K.enter);
          await s.waitForFrame((f) => f.includes("Smoke Movie"), "fixture results");
          s.press(K.enter);
          await s.waitForFrame(onPlaying, "playing", 30_000);
          const finding = s.frames().filter((frame) => /\bEsc\b.*cancel/.test(keyRow(frame)));
          expect(finding.some((frame) => frame.includes("Smoke Videasy"))).toBe(true);
          for (const frame of finding) expect(frame).not.toContain("Playing");
        },
      );
    }, 45_000);
  }

  for (const lane of [
    {
      id: "tmdb",
      from: "Smoke Videasy",
      to: "Smoke Series Fallback",
      async drive(s: AgentSession) {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Movie"), "movie fixture results");
        s.press(K.enter);
      },
    },
    {
      id: "anime",
      from: "Smoke AllAnime",
      to: "Smoke Anime Fallback",
      async drive(s: AgentSession) {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press(K.tab);
        await s.waitForFrame((f) => f.includes("Tab YouTube"), "anime mode");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Anime"), "anime fixture results");
        s.press(K.enter);
        await s.waitForFrame((f) => f.includes("▌ Episode 7"), "anime episode picker");
        await s.waitSettled();
        s.press(K.enter);
      },
    },
  ] as const) {
    it(`mid-stream switch follows the real player death path in the ${lane.id} lane`, async () => {
      let evidencePath = "";
      await withSession(
        `wiring-real-midstream-failover-${lane.id}`,
        {
          mpv: "fake",
          fakeMpvMode: "die-mid-stream",
          columns: 120,
          rows: 32,
          extraEnv: { KUNAI_SMOKE_FAILOVER_PROVIDERS: "1" },
          beforeMount({ profile }) {
            evidencePath = join(profile.rootDir, "fake-mpv-evidence.jsonl");
          },
        },
        async (s) => {
          await lane.drive(s);
          const failed = "didn't work";
          await s.waitForFrame(
            (f) => f.includes(failed) && f.includes("Starts again at 12:34"),
            "the switch says what failed and where playback resumes",
            45_000,
          );
          expect(s.frame()).toContain(lane.from);
          expect(s.frame()).toContain(lane.to.slice(0, 12));
          expect(s.sessionState().playbackFailover?.tone).toBe("warn");
          expect(s.frame()).not.toContain("sourceId");

          await s.waitForFrame(
            (f) => !f.includes(failed),
            "it clears after replacement source reports playing",
            45_000,
          );
          expect(s.sessionState().playbackFailover).toBeNull();

          const evidence = readFileSync(evidencePath, "utf8");
          expect(occurrences(evidence, '"type":"end-file","reason":"error"')).toBe(1);
          expect(occurrences(evidence, '"type":"mid-stream-load"')).toBe(2);
          expect(evidence).toContain(
            `${lane.to === "Smoke Series Fallback" ? "-series-fallback" : "-anime-fallback"}.mp4`,
          );
        },
      );
    }, 70_000);
  }
});

describe("agent wiring · relaunch", () => {
  it("starts playback after relaunch and keeps what the profile already stored", async () => {
    // #848: relaunch() stopped the player, then built the next session on that
    // same container, so the next play reached `ready` and never spawned mpv.
    // A restart is a new container on the same profile directory. beforeMount
    // does not run again, so this queue row is visible only if the profile survived.
    const session = await createAgentSession({ label: "wiring-relaunch", mpv: "fake" });
    try {
      await session.waitForFrame(onBrowse, "browse shell");
      session.press("smoke", K.enter);
      await session.waitForFrame((f) => f.includes("Smoke"), "fixture results");
      await session.waitSettled();
      await runCommand(session, "queue-add");
      await session.waitForBackend(
        (i) => i.queue().some((row) => row.title_id === "tmdb:smoke-movie-1"),
        "queue row committed before relaunch",
      );

      const firstRelaunch = session.relaunch();
      const overlappedRelaunch = session.relaunch();
      await Promise.all([firstRelaunch, overlappedRelaunch]);
      await session.waitForFrame(onBrowse, "browse after relaunch");
      // The overlapped call waited for the first. It did not retire a second container.
      expect(session.containerDisposalCounts()).toEqual([1]);
      expect(
        session
          .inspect()
          .queue()
          .some((row) => row.title_id === "tmdb:smoke-movie-1"),
      ).toBe(true);

      await session.waitSettled();
      session.press("smoke", K.enter);
      await session.waitForFrame((f) => f.includes("Smoke"), "fixture results after relaunch");
      await session.waitSettled();
      session.press(K.enter);
      await session.waitForFrame((f) => f.includes("Stopped early"), "post-play");
      // The relaunch retired the container it stopped. The one that just played
      // is still live, so dispose() has to retire that one — once.
      expect(session.containerDisposalCounts()).toEqual([1]);
      session.assertPrivacyClean();
      await session.dispose();
      expect(session.containerDisposalCounts()).toEqual([1, 1]);
      await session.dispose();
      expect(session.containerDisposalCounts()).toEqual([1, 1]);
    } finally {
      await session.dispose();
    }
  }, 60_000);
});

describe("agent wiring · plain quiet", () => {
  it("keeps the idle browse field from looking typed at 120, 54, and 40 columns", async () => {
    for (const [columns, rows] of [
      [120, 32],
      [54, 25],
      [40, 20],
    ] as const) {
      await withSession(
        `wiring-plain-quiet-browse-${columns}x${rows}`,
        { columns, rows, extraEnv: { KUNAI_PLAIN: "1" } },
        async (session) => {
          await session.waitForFrame(onBrowse, "plain browse");
          const frame = session.frame();
          expect(frame).toContain("(empty, e.g.");
          expect(frame).not.toMatch(/Search \(focused\): (?!\(empty)/);
          expect(frame).not.toContain("❀");
          expect(frame).not.toContain("╭");
        },
      );
    }
  }, 45_000);
});

describe("agent wiring · title control confirmation", () => {
  it("arms a destructive history menu row, cancels with Esc, and confirms with y", async () => {
    await withSession(
      "wiring-title-control-confirm",
      {
        columns: 120,
        rows: 32,
        beforeMount({ container }) {
          container.historyRepository.upsertProgress({
            title: { id: "fixture:fleetest-one", kind: "series", title: "Fleetest One" },
            episode: { season: 1, episode: 2 },
            positionSeconds: 120,
            durationSeconds: 1200,
            completed: false,
            providerId: "videasy",
            updatedAt: "2026-11-20T10:00:00.000Z",
          });
        },
      },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        await runCommand(s, "history");
        await s.waitForFrame((frame) => frame.includes("Fleetest"), "history overlay");
        await s.waitSettled();
        s.press("m");
        await s.waitForFrame(
          (frame) => frame.includes("Where to start?") && frame.includes("This title"),
          "title control menu",
        );
        s.press("2");
        await s.waitForFrame((frame) => frame.includes("Mark unwatched"), "this title expanded");
        for (let step = 0; step < 8; step += 1) {
          const selected = s
            .frame()
            .split("\n")
            .find((line) => line.includes("▌"));
          if (selected?.includes("Mark unwatched")) break;
          s.press(K.down);
          await s.waitSettled();
        }
        s.press(K.enter);
        await s.waitForFrame(
          (frame) => frame.includes("[y] confirm") && frame.includes("[esc] cancel"),
          "destructive row armed",
        );
        s.press(K.esc);
        await s.waitForFrame(
          (frame) => frame.includes("Where to start?") && !frame.includes("[y] confirm"),
          "Escape cancels the confirmation",
        );
        for (let step = 0; step < 8; step += 1) {
          const selected = s
            .frame()
            .split("\n")
            .find((line) => line.includes("▌"));
          if (selected?.includes("Mark unwatched")) break;
          s.press(K.down);
          await s.waitSettled();
        }
        s.press(K.enter);
        await s.waitForFrame(
          (frame) => frame.includes("[y] confirm"),
          "destructive row armed again",
        );
        await s.waitSettled();
        s.press("y");
        await s.waitForFrame(
          (frame) =>
            frame.includes("History") &&
            frame.includes("Fleetest") &&
            !frame.includes("Where to start?"),
          "y confirms the armed row and returns to history",
        );
        expect(s.inspect().history()).toHaveLength(1);
      },
    );
  }, 45_000);
});

function seedSeriesResume(container: Container): void {
  container.historyRepository.upsertProgress({
    title: { id: "tmdb:smoke-series-1", kind: "series", title: "Smoke Series" },
    episode: { season: 1, episode: 2 },
    positionSeconds: 100,
    durationSeconds: 1400,
    completed: false,
    providerId: "videasy",
    updatedAt: "2026-11-20T10:00:00.000Z",
  });
}

function hasFloatingPetal(frame: string): boolean {
  return frame.split("\n").some((line) => line.trim() === "❀" || line.trim() === "✿");
}

describe("agent wiring · playing", () => {
  async function openNowPlaying(s: AgentSession, query: string, title: string): Promise<void> {
    await s.waitForFrame(onBrowse, "browse shell");
    s.press(query, K.enter);
    await s.waitForFrame((f) => f.includes(title), "fixture results");
    s.press(K.enter);
    await s.waitForFrame(
      (f) => onPlaying(f) || f.includes("Where to start?") || f.includes("▌ Episode"),
      "playback entry",
      30_000,
    );
    if (s.frame().includes("Where to start?")) {
      s.press("1");
    } else if (s.frame().includes("▌ Episode") && !onPlaying(s.frame())) {
      await s.waitSettled();
      s.press(K.enter);
    }
    await s.waitForFrame((f) => onPlaying(f), "now playing", 30_000);
  }

  it("shows the episode keys at 120x32", async () => {
    await withSession(
      "wiring-now-playing-series",
      {
        mpv: "fake",
        fakeMpvMode: "hold",
        columns: 120,
        rows: 32,
        beforeMount({ container }) {
          seedSeriesResume(container);
        },
      },
      async (s) => {
        await openNowPlaying(s, "series", "Smoke Series");
        const frame = s.frame();
        expect(hasFloatingPetal(frame)).toBe(false);
        const strip = keyRow(frame);
        expect(strip).toContain("e episodes");
        expect(strip).toContain("o tracks");
        expect(measureColumns(strip.trimEnd())).toBeLessThanOrEqual(120);
      },
    );
  }, 45_000);

  it("a movie has no episode keys", async () => {
    await withSession(
      "wiring-now-playing-movie",
      { mpv: "fake", fakeMpvMode: "hold", columns: 120, rows: 32 },
      async (s) => {
        await openNowPlaying(s, "smoke", "Smoke Movie");
        const strip = keyRow(s.frame());
        expect(strip).toContain("o tracks");
        expect(strip).not.toContain("n next");
        expect(strip).not.toContain("p prev");
        expect(strip).not.toContain("e episodes");
        expect(hasFloatingPetal(s.frame())).toBe(false);
      },
    );
  }, 45_000);

  it("anime playback keeps the episode shortcut", async () => {
    await withSession(
      "wiring-now-playing-anime",
      { mpv: "fake", fakeMpvMode: "hold", columns: 120, rows: 32 },
      async (s) => {
        await s.waitForFrame(onBrowse, "browse shell");
        s.press(K.tab);
        await s.waitForFrame((f) => f.includes("Tab YouTube"), "anime mode");
        s.press("smoke", K.enter);
        await s.waitForFrame((f) => f.includes("Smoke Anime"), "anime fixture");
        s.press(K.enter);
        await s.waitForFrame((f) => f.includes("▌ Episode 7"), "episode picker");
        await s.waitSettled();
        s.press(K.enter);
        await s.waitForFrame(onPlaying, "now playing", 30_000);
        expect(keyRow(s.frame())).toContain("e episodes");
      },
    );
  }, 45_000);

  it("fits the keys on one line at 40x20", async () => {
    await withSession(
      "wiring-now-playing-narrow",
      {
        mpv: "fake",
        fakeMpvMode: "hold",
        columns: 40,
        rows: 20,
        beforeMount({ container }) {
          seedSeriesResume(container);
        },
      },
      async (s) => {
        await openNowPlaying(s, "series", "Smoke Series");
        const frame = s.frame();
        const strip = keyRow(frame);
        expect(strip).toContain("q stop");
        expect(measureColumns(strip.trimEnd())).toBeLessThanOrEqual(40);
        expect(frame).not.toContain("╭");
        expect(hasFloatingPetal(frame)).toBe(false);
      },
    );
  }, 45_000);

  it("keeps stop and episodes on one line at 54x25", async () => {
    await withSession(
      "wiring-now-playing-54",
      {
        mpv: "fake",
        fakeMpvMode: "hold",
        columns: 54,
        rows: 25,
        beforeMount({ container }) {
          seedSeriesResume(container);
        },
      },
      async (s) => {
        await openNowPlaying(s, "series", "Smoke Series");
        const frame = s.frame();
        const strip = keyRow(frame);
        expect(strip).toContain("q stop");
        expect(measureColumns(strip.trimEnd())).toBeLessThanOrEqual(54);
        expect(strip).toContain("e episodes");
        expect(hasFloatingPetal(frame)).toBe(false);
      },
    );
  }, 45_000);

  it("says where the episode is in plain mode", async () => {
    await withSession(
      "wiring-now-playing-plain",
      {
        mpv: "fake",
        fakeMpvMode: "hold",
        columns: 80,
        rows: 24,
        extraEnv: { KUNAI_PLAIN: "1" },
        beforeMount({ container }) {
          seedSeriesResume(container);
        },
      },
      async (s) => {
        await openNowPlaying(s, "series", "Smoke Series");
        const frame = s.frame();
        const strip = keyRow(frame);
        expect(strip).toContain("[e] episodes");
        expect(frame).toMatch(/0:12, \d+%, \d+:\d\d left/);
      },
    );
  }, 45_000);

  it("VLC capabilities replace track shortcuts with one line", async () => {
    await withSession(
      "wiring-now-playing-vlc",
      {
        mpv: "fake",
        fakeMpvMode: "hold",
        columns: 120,
        rows: 32,
        beforeMount({ container }) {
          seedSeriesResume(container);
          Object.assign(container.player, { capabilities: VLC_CAPABILITIES });
        },
      },
      async (s) => {
        await openNowPlaying(s, "series", "Smoke Series");
        const frame = s.frame();
        expect(frame).toContain("Switching tracks needs mpv");
        expect(keyRow(frame)).not.toContain("o tracks");
        expect(keyRow(frame)).toContain("e episodes");
      },
    );
  }, 45_000);
});

describe("agent wiring · offline-first shell", () => {
  it("serves local search and guarded surfaces offline, then recovers online in-session", async () => {
    let connectivity: Container["connectivity"] | undefined;
    const seedOfflineLibrary = ({ container }: { readonly container: Container }) => {
      connectivity = container.connectivity;
      const now = new Date().toISOString();
      const home = process.env.HOME;
      if (!home) throw new Error("isolated HOME is required");
      const outputPath = join(home, "offline-smoke.mp4");
      void Bun.write(outputPath, "offline fixture");
      const jobs = new DownloadJobsRepository(container.dataDb);
      jobs.enqueue({
        id: "offline-smoke-job",
        titleId: "tmdb:smoke-movie-1",
        titleName: "Smoke Movie",
        mediaKind: "movie",
        contentType: "movie",
        providerId: "videasy",
        streamUrl: "https://example.invalid/offline-smoke.mp4",
        headers: {},
        outputPath,
        tempPath: `${outputPath}.tmp`,
        createdAt: now,
        updatedAt: now,
      });
      jobs.markRunning("offline-smoke-job", now);
      jobs.complete("offline-smoke-job", now);
      jobs.markArtifactValidated("offline-smoke-job", "ready", now);
      const completed = jobs.get("offline-smoke-job");
      if (!completed) throw new Error("completed offline seed missing");
      container.offlineAssetService.adoptCompletedJob(completed);
      container.historyRepository.upsertProgress({
        title: { id: "tmdb:smoke-movie-1", kind: "movie", title: "Smoke Movie" },
        positionSeconds: 20,
        durationSeconds: 120,
        completed: false,
        providerId: "videasy",
        updatedAt: now,
      });
      jobs.enqueue({
        id: "offline-failed-job",
        titleId: "tmdb:smoke-movie-2",
        titleName: "Smoke Movie 2",
        mediaKind: "movie",
        contentType: "movie",
        providerId: "videasy",
        streamUrl: "https://example.invalid/offline-failed.mp4",
        headers: {},
        outputPath: join(home, "offline-failed.mp4"),
        tempPath: join(home, "offline-failed.mp4.tmp"),
        createdAt: now,
        updatedAt: now,
      });
      jobs.markRunning("offline-failed-job", now);
      jobs.fail("offline-failed-job", "network unreachable", false, now, "network");
      connectivity.recordFailure("ENETUNREACH network is unreachable", "manual-refresh");
    };

    await withSession(
      "wiring-offline-first",
      { columns: 120, rows: 32, beforeMount: seedOfflineLibrary },
      async (s) => {
        await s.waitForFrame(
          (f) => /Search downloads +Offline/.test(f) && f.includes("Smoke Movie"),
          "offline home shelves the downloaded row",
        );

        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "offline palette");
        s.press("trending");
        await s.waitForFrame((f) => f.includes("needs a connection"), "trending disabled offline");
        s.press(
          K.backspace,
          K.backspace,
          K.backspace,
          K.backspace,
          K.backspace,
          K.backspace,
          K.backspace,
          K.backspace,
        );
        await s.waitSettled();
        s.press("calendar", K.enter);
        await s.waitForFrame(
          (f) => f.includes("The schedule needs the internet"),
          "calendar offline state",
        );

        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "palette for downloads");
        s.press("downloads", K.enter);
        await s.waitForFrame((f) => f.includes("◌ waiting"), "download row paused offline");
        expect(s.frame()).toContain("◌ waiting");

        connectivity?.recordSuccess("manual-refresh");
        await s.waitForFrame(
          (f) => f.includes("[r] retry") && !f.includes("waiting for connection"),
          "download retry returns online",
        );
        s.press(K.esc);
        await s.waitSettled();
        s.press(K.esc);
        await s.waitSettled();

        s.press(K.up, K.up);
        await s.waitSettled();
        connectivity?.recordFailure("ENETUNREACH network is unreachable", "manual-refresh");
        s.press("smoke", K.enter);
        await s.waitForFrame(
          (f) => f.includes("Smoke Movie") && f.includes("catalog search needs a connection"),
          "offline search local result",
        );
        expect(s.frame()).toContain("downloaded");

        connectivity?.recordSuccess("manual-refresh");
        s.press("/");
        await s.waitForFrame((f) => f.includes("type a command"), "online palette");
        s.press("trending");
        await s.waitForFrame((f) => {
          const paletteStart = f.indexOf("Tab autocomplete");
          return paletteStart >= 0 && !f.slice(paletteStart).includes("needs a connection");
        }, "trending command returns online");
      },
    );
  }, 45_000);
});
