/**
 * Real-mpv playback proof (L4, opt-in).
 *
 * Gated by KUNAI_REAL_MPV=1 + mpv/ffmpeg/tmux on PATH. When the gate is off
 * this file lands in the skip line — the house rule ("a skip is not a pass")
 * is why the gate prints its reason instead of silently vacuous-passing.
 *
 * The assertion is deliberately two independent witnesses:
 *   - mpv's own IPC `time-pos` advancing (the player really decoded), and
 *   - Kunai's history_progress row (the app really noticed).
 * Either alone would be weaker: argv alone proves a spawn, a DB row alone
 * could come from a fixture shortcut. Both together mean the real chain ran.
 */
import { describe, expect, it } from "bun:test";

import { keyRow, onBrowse } from "./frame-match";
import { realMpvRequested, startRealMpvSession } from "./real-mpv";

// Only opt-out skips. An explicit request with a missing binary fails in startRealMpvSession.
const requested = realMpvRequested();
if (!requested) console.log("real-mpv tier skipped: KUNAI_REAL_MPV=1 not set");
const itReal = requested ? it : it.skip;

describe("agent driver · real mpv tier", () => {
  itReal(
    "plays generated media through the real CLI (mpv IPC + history row)",
    async () => {
      // A long, unique profile name deliberately exceeds the Unix socket path
      // budget if IPC is nested under the profile. CI's TMPDIR may be deep too.
      const rm = await startRealMpvSession({
        name: `real-mpv-proof-${process.pid}-${crypto.randomUUID()}`,
      });
      try {
        const s = rm.session;
        await s.waitFor(onBrowse, "browse shell");
        await s.send("smoke");
        // Keep the submit key out of the same terminal read as the pasted text.
        await s.waitFor(
          (f) => f.includes("❯ smoke") && keyRow(f).includes("Enter search"),
          "search input ready to submit",
        );
        await s.send("\r");
        // The title shows as a suggestion first, while Enter still means "search".
        await s.waitFor(
          (f) => keyRow(f).includes("Enter play") && f.includes("Smoke Movie"),
          "fixture results",
        );
        await s.send("\r");

        // Witness 1: mpv's IPC socket reports playback progress. Poll before
        // accelerated playback reaches EOF and releases the socket.
        let pos: number | null = null;
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
          pos = await rm.mpvTimePos();
          if (pos !== null && pos > 0) break;
          // sleep-allow: waits for a real mpv process to paint a frame
          await Bun.sleep(150);
        }
        expect(pos, "mpv IPC time-pos should advance past 0 (mpv really decoded)").toBeGreaterThan(
          0,
        );

        // Witness 2: Kunai's own watch-progress/history write lands in SQLite.
        await s.waitFor(
          (f) => /you finished/i.test(f) && f.includes("Smoke Movie"),
          "completed movie",
        );
        const history = s.inspect().history();
        expect(
          history.some((row) => row.title_id === "tmdb:smoke-movie-1"),
          "history_progress should record the played title (Kunai noticed playback)",
        ).toBe(true);
      } finally {
        await rm.stop();
      }
    },
    60_000,
  );
});
