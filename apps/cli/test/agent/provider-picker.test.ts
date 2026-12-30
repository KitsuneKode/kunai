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
import { PROVIDER_ROSTER } from "@kunai/providers/roster";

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
  s.press("sources");
  await s.waitForFrame((f) => f.includes("/sources"), "sources command listed");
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
  return /^ +(\S+) {2}[A-Z]/m.exec(frame)?.[1] ?? "";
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
  resolve?: Container["engine"]["resolve"],
): Promise<void> {
  const session = await createAgentSession({
    label,
    columns,
    providers: "production",
    seed: { ...onboardedConfig(), provider: "movy" },
    beforeMount: ({ container }) => {
      seedObservedHealth(container);
      if (resolve) container.engine.resolve = resolve;
    },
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
    await withPicker("provider-picker-wide", 160, async (s) => {
      const frame = s.frame();

      // The fixture only changes the first choice to Movy. The former first
      // choice is still available after the configured fallbacks.
      const order = [
        ...new Set(["movy", ...DEFAULT_CONFIG.providerPriority, DEFAULT_CONFIG.provider]),
      ];
      const series = PROVIDER_ROSTER.filter(({ lane }) => lane === "series");
      expect(order.toSorted()).toEqual(series.map(({ id }) => id).sort());
      expect(frame).toContain("1 of " + series.length + " lit");

      // Every source must have its own state under its name, in user order.
      // A down source stays in place even when another source worked recently.
      let previous = -1;
      for (const id of order) {
        const entry = series.find((row) => row.id === id);
        if (!entry) throw new Error("missing provider " + id);
        const name = (await entry.load()).manifest.displayName;
        const position = frame.indexOf(name);
        expect(position).toBeGreaterThan(previous);
        previous = position;
        const state = stateOf(frame, name);
        if (id === "movy") expect(state).toBe("in use");
        else if (id === "vidlink") expect(state).toMatch(/^worked \dm ago$/);
        else if (id === "rivestream") expect(state).toMatch(/^(down|not working, 1\dm ago)$/);
        else expect(state).toBe("not tried yet");
      }
      // Retired Videasy is gone from the shipped production roster.
      expect(frame).not.toContain("Videasy");
      // The engine family is not a name either site is known by.
      expect(frame).not.toContain("P-Stream");

      for (const key of ["Enter keep", "Space try it", "Tab try all", "/ commands", "Esc back"]) {
        expect(frame.split(key)).toHaveLength(2);
      }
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
    // Keep the real roster and input path, but hold the answer until the
    // pending state is visible. Provider retries can outlast the frame wait.
    const answer = Promise.withResolvers<never>();
    const tried: string[] = [];
    await withPicker(
      "provider-picker-try",
      160,
      async (s) => {
        s.press(" ");
        await s.waitForFrame((f) => stateOf(f, "Movy").includes("trying it"), "checking Movy");
        expect(tried).toEqual(["movy"]);
        answer.reject(new Error("offline"));
        await s.waitForFrame((f) => stateOf(f, "Movy").includes("no answer"), "Movy was tried");
        expect(stateOf(s.frame(), "VidLink")).toMatch(/worked/);
      },
      (_title, id) => {
        tried.push(id);
        return answer.promise;
      },
    );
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
