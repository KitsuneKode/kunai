/**
 * Resizing the window in a real terminal (L3, tmux-gated).
 *
 * `resize-blocker.test.tsx` covers the sizes and the words. What only a real
 * terminal shows is the trip there and back: the app hears the resize, and
 * what was typed is still there, still editable, with nothing left behind by
 * the old size.
 */
import { describe, expect, it } from "bun:test";

import { K } from "./keys";
import { startTmuxSession } from "./tmux-session";

/** First paint is a cold `bun src/main.ts` boot, slow on a throttled runner. */
const BOOT_MS = 45_000;

describe("agent driver · resizing the window", () => {
  const hasTmux = Bun.which("tmux") !== null;
  if (!hasTmux) console.log("resize tier skipped: tmux not on PATH");
  const itTmux = hasTmux ? it : it.skip;

  itTmux(
    "a window made too small and big again keeps the typed title",
    async () => {
      const s = await startTmuxSession();
      try {
        await s.waitFor((f) => f.includes("like Dune"), "the search field", BOOT_MS);
        await s.send("blade");
        await s.waitFor((f) => f.includes("blade"), "the typed title");

        await s.resize(30, 12);
        await s.waitFor((f) => f.includes("Now 30×12"), "the too-small notice");

        await s.resize(80, 24);
        await s.waitFor((f) => f.includes("blade"), "the typed title after growing back");
        await s.send(" runnerx", K.backspace);
        await s.waitFor((f) => /blade runner(?!x)/.test(f), "typing and deleting after the resize");
        await s.waitSettled();

        const frame = await s.see();
        expect(frame).not.toContain("too small");
        // A second copy is the old size's frame left on screen.
        expect(frame.split("blade runner").length - 1).toBe(1);
      } finally {
        await s.stop();
      }
    },
    BOOT_MS * 2,
  );
});
