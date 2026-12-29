/**
 * A first session, in a real terminal (L3, tmux-gated).
 *
 * There is nothing that has to be set up, so what this proves is mostly what
 * does not happen: the opening can be left at once, no config nobody chose, and
 * no analytics. The harness profile sets `DO_NOT_TRACK`, so quitting must not ask
 * either; what each key does on that page is tested where it renders
 * (`stage/pages.useinput.test.tsx`).
 */
import { describe, expect, it } from "bun:test";

import { DEFAULT_CONFIG } from "@kunai/config";

import { version } from "../../package.json";
import { K } from "./keys";
import { startTmuxSession, type TmuxSession } from "./tmux-session";

const hasTmux = Bun.which("tmux") !== null;
if (!hasTmux) {
  // Loud skip — the skip line carries the reason, not silence.
  console.log("first-session tier skipped: tmux not on PATH");
}

const itTmux = hasTmux ? it : it.skip;

/** First paint is a cold `bun src/main.ts` boot, slow on a throttled runner. */
const BOOT_MS = 45_000;

function consent(s: TmuxSession) {
  const config = s.inspect().config();
  return { analytics: config.analytics ?? "unset", installId: config.installId ?? "" };
}

async function left(s: TmuxSession): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await s.isDead())) {
    if (Date.now() > deadline) throw new Error(`still running after /quit:\n${await s.see()}`);
    // sleep-allow: polls a real CLI child for its exit
    await Bun.sleep(100);
  }
}

describe("agent driver · a first session", () => {
  itTmux(
    "opens with the opening, then the search field, remembers the lane, and leaves without asking",
    async () => {
      const s = await startTmuxSession({ seed: "fresh" });
      try {
        // The film may still be running; any key ends it, and then Esc leaves.
        await s.waitFor((f) => f.trim() !== "", "the opening", BOOT_MS);
        await s.send("x");
        await s.waitFor((f) => f.includes("Type a title, watch it."), "the first words");
        await s.send(K.esc);
        await s.waitFor((f) => f.includes("like Dune"), "the search field");
        await s.send(K.tab);
        await s.waitFor((f) => f.includes("like Frieren"), "the anime lane");
        await s.send("/");
        await s.send("quit");
        await s.waitFor((f) => f.includes("Exit Kunai"), "the quit command");
        await s.send(K.enter);
        await left(s);
        expect(s.inspect().config().defaultMode).toBe("anime");
        expect(s.inspect().config().lastOpenedVersion).toBe(version);
        expect(consent(s)).toEqual({ analytics: "unset", installId: "" });
      } finally {
        await s.stop();
      }
    },
    BOOT_MS * 2,
  );

  itTmux(
    "--setup shows what this computer has and changes nothing",
    async () => {
      const s = await startTmuxSession({ seed: "fresh", command: "--setup" });
      try {
        await s.waitFor((f) => f.includes("check again"), "the machine check", BOOT_MS);
        await s.send(K.esc);
        await s.waitFor((f) => f.includes("like Dune"), "the search field");
        // Wait for pending saves so a late update notice cannot slip past this check.
        await s.quit();
        // The background version check may have stamped its own fields.
        const {
          onboardingVersion: _seen,
          lastKnownLatestVersion: _latest,
          lastUpdateCheckAt: _checked,
          lastUpdateCheckFailedAt: _failed,
          ...saved
        } = s.inspect().config();
        expect(saved.lastOpenedVersion).toBeUndefined();
        expect(saved.seenTips ?? []).toEqual([]);
        expect(DEFAULT_CONFIG).toMatchObject(saved);
        expect(consent(s)).toEqual({ analytics: "unset", installId: "" });
      } finally {
        await s.stop();
      }
    },
    BOOT_MS * 2,
  );
});
