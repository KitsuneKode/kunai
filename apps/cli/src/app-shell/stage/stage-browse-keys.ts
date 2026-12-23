// Which keys the bottom line of the browse surface names
//
// One line, the most useful key first; the row drops hints from the end when
// it runs out of room. Every hint here is a key the surface answers to.

import type { ShellMode } from "@/domain/types";

import { PRESS, type StageKey } from "./stage-parts";

export type BrowseStage =
  | { readonly kind: "open" }
  | { readonly kind: "home"; readonly verb?: string; readonly details: boolean }
  | { readonly kind: "typing"; readonly suggesting: boolean; readonly results: boolean }
  | { readonly kind: "results"; readonly suggested?: boolean }
  | { readonly kind: "no-results" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "narrow" }
  | { readonly kind: "details"; readonly action?: string; readonly choices: number }
  | { readonly kind: "calendar"; readonly failed: boolean; readonly rows: boolean };

export const LANES = [
  { id: "series", label: "Series & films" },
  { id: "anime", label: "Anime" },
  { id: "youtube", label: "YouTube" },
] as const satisfies readonly { readonly id: ShellMode; readonly label: string }[];

function nextLane(mode: ShellMode): string {
  const index = LANES.findIndex((lane) => lane.id === mode);
  return LANES[(index + 1) % LANES.length]?.label ?? "";
}

const enter = (label: string): StageKey => ({ key: "Enter", label, press: PRESS.enter });
const esc = (label: string): StageKey => ({ key: "Esc", label, press: PRESS.escape });
const space: StageKey = { key: "Space", label: "details", press: PRESS.space };
const COMMANDS: StageKey = { key: "/", label: "commands", press: PRESS.slash };

export function browseStageKeys(stage: BrowseStage, mode: ShellMode): readonly StageKey[] {
  const lane: StageKey = { key: "Tab", label: nextLane(mode), press: PRESS.tab };
  switch (stage.kind) {
    case "open":
      return [{ key: "↓", label: "popular now", press: PRESS.down }, lane, COMMANDS];
    case "home":
      return [
        ...(stage.verb ? [enter(stage.verb.toLowerCase())] : []),
        ...(stage.details ? [space] : []),
        ...(stage.verb ? [{ key: "↑↓←→", label: "move" }] : []),
        COMMANDS,
        lane,
      ];
    case "typing":
      return [
        enter("search"),
        ...(stage.suggesting
          ? [{ key: "↓", label: "suggestions" }]
          : stage.results
            ? [{ key: "↓", label: "results" }]
            : []),
        esc(stage.suggesting ? "close" : "clear"),
        COMMANDS,
      ];
    case "results":
      // A suggestion wants an answer; a search already is one.
      return stage.suggested
        ? [
            enter("play"),
            { key: "Ctrl+S", label: "save", press: "\x13" },
            { key: "Ctrl+X", label: "not interested", press: "\x18" },
            COMMANDS,
            esc("home"),
            { key: "→", label: "details" },
          ]
        : [enter("play"), { key: "→", label: "details" }, esc("home"), COMMANDS, lane];
    case "no-results":
      return [esc("home"), lane, COMMANDS];
    case "loading":
      return [esc("cancel"), COMMANDS];
    case "failed":
      return [enter("try again"), esc("home"), COMMANDS];
    case "narrow":
      return [enter("done"), esc("close")];
    case "details":
      return [
        ...(stage.action ? [enter(stage.action.toLowerCase())] : []),
        ...(stage.choices > 1 ? [{ key: "←→", label: "choose" }] : []),
        esc("back"),
        COMMANDS,
      ];
    case "calendar":
      if (stage.failed) return [{ key: "r", label: "retry", press: "r" }, esc("home"), COMMANDS];
      return [
        ...(stage.rows ? [enter("play"), space] : []),
        { key: "←→", label: "day" },
        { key: "Tab", label: "type", press: PRESS.tab },
        esc("home"),
        COMMANDS,
      ];
  }
}
