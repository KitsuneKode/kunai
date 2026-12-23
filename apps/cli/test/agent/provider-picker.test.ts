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

/** What stands under a source's name on its lantern. */
function stateOf(frame: string, name: string): string {
  const lines = frame.split("\n");
  const at = lines.findIndex((line) => new RegExp(`(^| {2,})${name}( {2,}|$)`).test(line));
  const names = lines[at];
  if (names === undefined) throw new Error(`no lantern for ${name} in:\n${frame}`);
  const middle = names.indexOf(name) + name.length / 2;
  // States are centred under their names with at least two spaces between them.
  for (const said of (lines[at + 1] ?? "").matchAll(/\S+(?: \S+)*/g)) {
    if (said.index <= middle && middle <= said.index + said[0].length) return said[0];
  }
  throw new Error(`nothing under ${name} in:\n${frame}`);
}

/** The line under the rack starts with the name in focus, two spaces, then what it has. */
function focusedSource(frame: string): string {
  return /^ +(\S+) {2}(?! )/m.exec(frame)?.[1] ?? "";
}

/** Walk the rack to a source by name; the line under it says which one is in focus. */
async function highlight(s: AgentSession, name: string): Promise<void> {
  for (let presses = 0; presses < 12 && focusedSource(s.frame()) !== name; presses += 1) {
    const before = s.frame();
    s.press(K.right);
    await s.waitForFrame((frame) => frame !== before, `focus moved toward ${name}`);
  }
  await s.waitForFrame((frame) => focusedSource(frame) === name, `${name} in focus`);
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
      expect(stateOf(frame, "Movy")).toBe("in use");
      expect(stateOf(frame, "VidLink")).toMatch(/^worked \dm ago$/);
      expect(stateOf(frame, "Rivestream")).toMatch(/^down$|^not working/);
      expect(stateOf(frame, "VidRock")).toBe("not tried yet");
      expect(frame).toContain("1 of 6 lit");
      // Retired Videasy is gone from the shipped production roster.
      expect(frame).not.toContain("Videasy");
      // The engine family is not a name either site is known by.
      expect(frame).not.toContain("P-Stream");

      // Every shipped film and series source: the first choice plus its fallbacks.
      const shipped = new Set([DEFAULT_CONFIG.provider, ...DEFAULT_CONFIG.providerPriority]);
      expect(frame.match(/not tried yet|worked \dm ago|down|in use/g)).toHaveLength(shipped.size);
      for (const key of ["Enter keep", "Space try it", "Tab try all", "/ commands", "Esc back"]) {
        expect(frame.split(key)).toHaveLength(2);
      }

      // Picker order stays the configured order: being down does not sink
      // Rivestream below a source that is healthy or was never checked.
      const places = ["VidLink", "Rivestream", "ModiPlay"].map((name) => frame.indexOf(name));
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

  it("Space tries the source in focus and shows how it went", async () => {
    await withPicker("provider-picker-try", 140, async (s) => {
      s.press(" ");
      // This drive has no network, so an honest answer is the only right one.
      await s.waitForFrame((f) => stateOf(f, "Movy").includes("no answer"), "Movy was tried");
      expect(stateOf(s.frame(), "VidLink")).toMatch(/worked/);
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
      for (const key of ["Enter keep", "Tab try all", "Esc back"]) expect(frame).toContain(key);
      expect(stateOf(frame, "VidLink")).toMatch(/worked|works/);
      expect(stateOf(frame, "Rivestream")).toMatch(/^down$|^not working/);
      await highlight(s, "Rivestream");
      expect(s.frame()).toContain("Failed 5 times");
    });
  }, 30_000);
});
