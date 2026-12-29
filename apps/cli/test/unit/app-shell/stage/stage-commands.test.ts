import { describe, expect, test } from "bun:test";

import type { ResolvedAppCommand } from "@/app-shell/commands";
import { withRowCommands } from "@/app-shell/stage/browse-row-command";
import { browseStageKeys } from "@/app-shell/stage/stage-browse-keys";

const labels = (keys: ReturnType<typeof browseStageKeys>) =>
  keys.map((key) => `${key.key} ${key.label}`);

describe("the browse key line", () => {
  test("an empty home names no action it cannot run", () => {
    expect(labels(browseStageKeys({ kind: "home", details: false }, "series"))).toEqual([
      "/ commands",
      "Tab Anime",
      "Ctrl+F filters",
    ]);
  });

  test("Enter is named after what it does to the card in focus", () => {
    const keys = browseStageKeys({ kind: "home", verb: "Resume", details: true }, "anime");
    expect(labels(keys)[0]).toBe("Enter resume");
    expect(labels(keys)).toContain("Space details");
  });

  test("Tab names the lane it goes to, and wraps", () => {
    expect(labels(browseStageKeys({ kind: "results" }, "youtube"))).toContain("Tab Series & films");
  });

  test("details with one action offers nothing to choose between", () => {
    const keys = browseStageKeys({ kind: "details", action: "play", choices: 1 }, "series");
    expect(labels(keys)).toEqual(["Enter play", "Esc back", "/ commands", "Ctrl+G home"]);
  });
});

describe("row commands", () => {
  const command = (id: ResolvedAppCommand["id"], enabled: boolean): ResolvedAppCommand => ({
    id,
    label: id,
    aliases: [],
    description: "",
    enabled,
    reason: enabled ? undefined : "Play a title first.",
  });

  test("the title in focus turns on what it supports and nothing else", () => {
    const resolved = withRowCommands(
      [command("favorite", false), command("download", false), command("replay", false)],
      (id) => id === "favorite",
    );
    expect(resolved.map((entry) => entry.enabled)).toEqual([true, false, false]);
    expect(resolved[0]?.reason).toBeUndefined();
    expect(resolved[1]?.reason).toBe("Play a title first.");
  });
});
