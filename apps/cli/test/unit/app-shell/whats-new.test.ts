import { describe, expect, test } from "bun:test";

import { PALETTE_WORKFLOW_ACTIONS } from "@/app-shell/dispatch-palette-command";
import { buildGuideRows, guideCommandIds, guideSurfaceFor } from "@/app-shell/guide-model";
import { ROOT_OVERLAY_NAV_COMMANDS } from "@/app-shell/root-overlay-commands";
import { SEARCH_BROWSE_COMMAND_IDS } from "@/app-shell/search-browse-command-ids";
import { toShellAction } from "@/app-shell/types";
import { hasNewsFor, WHATS_NEW } from "@/app-shell/whats-new";
import { resolveCommands } from "@/domain/session/command-registry";
import { createInitialState } from "@/domain/session/SessionState";

import packageJson from "../../../package.json";

const HERE: ReadonlySet<string> = new Set([
  ...ROOT_OVERLAY_NAV_COMMANDS,
  ...PALETTE_WORKFLOW_ACTIONS,
]);
const SEARCH: ReadonlySet<string> = new Set(SEARCH_BROWSE_COMMAND_IDS);

test("the news is not older than the version being built", () => {
  const minor = (version: string) => {
    const [major = 0, second = 0] = version.split(".").map(Number);
    return major * 1_000 + second;
  };
  expect(minor(WHATS_NEW.version)).toBeGreaterThanOrEqual(minor(packageJson.version));
});

test("a patch has the news of its minor version, another minor does not", () => {
  expect(hasNewsFor(WHATS_NEW.version.replace(/\d+$/, "9"))).toBe(true);
  expect(hasNewsFor("0.1.0")).toBe(false);
});

describe("each thing on the page", () => {
  const ids = guideCommandIds(WHATS_NEW.sections);

  test("is listed once and can be run or says where it works", () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      const surface = guideSurfaceFor(id, HERE, SEARCH);
      if (surface === "run") expect(HERE.has(toShellAction(id))).toBe(true);
      if (surface === "search") expect(SEARCH.has(id)).toBe(true);
    }
  });

  test("is described by what changed, not by the command", () => {
    const lane = { audio: "original", subtitle: "en", quality: "auto" } as const;
    const state = createInitialState("vidking", "allanime", {
      anime: lane,
      series: lane,
      movie: lane,
    });
    const rows = buildGuideRows({
      directory: WHATS_NEW.sections,
      commands: resolveCommands(state, ids),
      runnableHere: HERE,
      searchSurface: SEARCH,
    }).flatMap((section) => section.rows);
    expect(rows.map((row) => row.description)).toEqual(
      WHATS_NEW.sections.flatMap((section) => section.entries.map((entry) => entry.says ?? "")),
    );
  });
});
