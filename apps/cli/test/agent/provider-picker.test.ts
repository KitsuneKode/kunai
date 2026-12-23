/**
 * L2 · the provider picker in the real root shell, on the bundled roster.
 *
 * The picker's whole point is that a row's state comes from somewhere: the
 * health stores for what this device has seen, the manifest for what a
 * maintainer audit saw. Unit tests pin each rule; this drives the real overlay
 * so a rule that never reaches the frame — the house silent no-op — fails here.
 * Nothing resolves a stream: opening and reading the picker is zero network.
 */
import { describe, expect, it } from "bun:test";

import type { Container } from "@/container";
import { DEFAULT_CONFIG } from "@kunai/config";

import { createAgentSession, type AgentSession } from "./agent-driver";
import { onBrowse } from "./frame-match";
import { K } from "./keys";
import { onboardedConfig } from "./seed";

/** Health the returning user's device recorded, relative to the real clock the shell reads. */
function seedObservedHealth(container: Container): void {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  container.providerHealth.set({
    providerId: "vidlink",
    status: "healthy",
    checkedAt: minutesAgo(6),
    consecutiveFailures: 0,
  });
  container.providerHealth.set({
    providerId: "rivestream",
    status: "down",
    checkedAt: minutesAgo(12),
    consecutiveFailures: 5,
  });
  container.endpointHealth.recordFailure("rivestream", "scrapper.rivestream.app", {
    class: "route-dead",
    at: minutesAgo(12),
  });
}

async function openProviderPicker(s: AgentSession): Promise<void> {
  await s.waitForFrame(onBrowse, "browse shell");
  // The browse footer already says "commands", so the palette is waited on by
  // its own title, and "/" is pressed only once the shell has settled: sent
  // into the first frame it is dropped and "provider" lands in the search box.
  await s.waitSettled();
  s.press("/");
  await s.waitForFrame((f) => f.includes("Type a command"), "command palette");
  await s.waitSettled();
  s.press("provider");
  await s.waitForFrame((f) => f.includes("/provider"), "provider command listed");
  s.press(K.enter);
  // `/provider` lands on the Sources menu; the picker is its first row.
  await s.waitForFrame((f) => f.includes("Switch for now"), "sources menu");
  await s.waitSettled();
  s.press(K.enter);
  await s.waitForFrame(onPicker, "source picker");
  await s.waitSettled();
}

const onPicker = (frame: string): boolean => /Sources +Type to find/.test(frame);

/** The list row that starts with this provider's name (the header names the provider too). */
function rowOf(frame: string, name: string): string {
  const row = frame.split("\n").find((line) => line.replace(/^[\s▌]+/, "").startsWith(`${name} `));
  if (!row) throw new Error(`no row for ${name} in:\n${frame}`);
  return row;
}

/** Walk the selection to a source by name; the focus bar says which row is highlighted. */
async function highlight(s: AgentSession, name: string): Promise<void> {
  const highlighted = (frame: string) => new RegExp(`▌ ${name} `).test(frame);
  for (let presses = 0; presses < 12 && !highlighted(s.frame()); presses += 1) {
    const before = s.frame();
    s.press(K.down);
    await s.waitForFrame((frame) => frame !== before, `selection moved toward ${name}`);
  }
  await s.waitForFrame(highlighted, `${name} highlighted`);
  await s.waitSettled();
}

async function withPicker(
  label: string,
  columns: number,
  run: (s: AgentSession) => Promise<void>,
): Promise<void> {
  const session = await createAgentSession({
    label,
    columns,
    providers: "production",
    seed: { ...onboardedConfig(), provider: "movy" },
    beforeMount: ({ container }) => seedObservedHealth(container),
  });
  try {
    await openProviderPicker(session);
    await run(session);
    session.assertPrivacyClean();
  } finally {
    await session.dispose();
  }
}

describe("agent wiring · provider picker", () => {
  it("every row states where it stands, and one line carries the keys", async () => {
    await withPicker("provider-picker-wide", 140, async (s) => {
      const frame = s.frame();

      // Stores: the one in use, a clean resolve, a failure streak, nothing recorded.
      expect(rowOf(frame, "Movy")).toMatch(/Movy +in use/);
      expect(rowOf(frame, "VidLink")).toMatch(/worked \dm ago/);
      expect(rowOf(frame, "Rivestream")).toMatch(/not working, 1\dm ago/);
      expect(rowOf(frame, "VidRock")).toContain("not tried yet");
      // Retired Videasy is gone from the shipped production roster.
      expect(frame).not.toContain("Videasy");
      // The engine family is not a name either site is known by.
      expect(frame).not.toContain("P-Stream");

      // Every shipped film and series source: the first choice plus its fallbacks.
      const shipped = new Set([DEFAULT_CONFIG.provider, ...DEFAULT_CONFIG.providerPriority]);
      expect(frame.match(/not tried yet|worked \dm ago|not working,|in use/g)).toHaveLength(
        shipped.size,
      );
      for (const key of ["Enter keep", "/ commands", "Esc back"]) {
        expect(frame.split(key)).toHaveLength(2);
      }

      // Picker order stays the configured order: being down does not sink
      // Rivestream below a source that is healthy or was never checked.
      const rows = frame.split("\n");
      const places = ["VidLink", "Rivestream", "ModiPlay"].map((name) =>
        rows.indexOf(rowOf(frame, name)),
      );
      expect(DEFAULT_CONFIG.providerPriority.slice(-3)).toEqual([
        "vidlink",
        "rivestream",
        "modiplay",
      ]);
      expect(places).toEqual(places.toSorted((left, right) => left - right));
    });
  }, 30_000);

  it("the panel follows the highlighted row, and a broken source is still a choice", async () => {
    await withPicker("provider-picker-switch", 140, async (s) => {
      await highlight(s, "Rivestream");
      expect(s.frame()).toMatch(/Failed 5 times, last tried 1\dm ago/);
      expect(s.frame()).toContain("You can still try it.");
      expect(s.frame()).toContain("Enter use this one");

      s.press(K.enter);
      // The pick lands: the shell is now on Rivestream even though it is down.
      // This entry is "switch for now", so the saved default is still Movy.
      await s.waitForFrame(onBrowse, "back in browse");
      expect(s.sessionState().provider).toBe("rivestream");
      expect(onPicker(s.frame())).toBe(false);
      expect(s.inspect().config().provider).toBe("movy");
    });
  }, 30_000);

  it("typing narrows, Esc is advertised as clearing first, and then it closes", async () => {
    await withPicker("provider-picker-filter", 140, async (s) => {
      expect(s.frame()).toContain("Esc back");
      s.press("vid");
      await s.waitForFrame((f) => /Sources +vid/.test(f), "search applied");
      await s.waitSettled();
      const filtered = s.frame();
      expect(filtered).toContain("VidLink");
      expect(filtered).not.toContain("Rivestream");
      expect(filtered).toContain("Esc clear");

      s.press(K.esc);
      await s.waitForFrame(
        (f) => onPicker(f) && f.includes("Rivestream"),
        "search cleared, picker still open",
      );
      expect(s.frame()).toContain("Esc back");
      await s.waitSettled();
      s.press(K.esc);
      await s.waitForFrame((f) => !onPicker(f), "picker closed");
      // Reading the picker is not choosing from it.
      expect(s.inspect().config().provider).toBe("movy");
    });
  }, 30_000);

  it("at 72 columns every state and key is still there, and the reason moves under the list", async () => {
    await withPicker("provider-picker-narrow", 72, async (s) => {
      const frame = s.frame();
      for (const key of ["Enter keep", "/ commands", "Esc back"]) expect(frame).toContain(key);
      expect(rowOf(frame, "VidLink")).toMatch(/worked \dm ago/);
      expect(rowOf(frame, "Rivestream")).toMatch(/not working, 1\dm ago/);
      await highlight(s, "Rivestream");
      expect(s.frame()).toContain("Failed 5 times");
    });
  }, 30_000);
});
