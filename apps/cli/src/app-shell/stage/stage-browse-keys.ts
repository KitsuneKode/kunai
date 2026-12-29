// Which keys the bottom line of the browse surface names
//
// One line, the most useful key first; the row drops hints from the end when
// it runs out of room. Every hint here is a key the surface answers to.

import type { ShellMode } from "@/domain/types";

import { plainModeEnabled } from "../plain-mode";
import { PRESS, type StageKey, type StageTab } from "./stage-parts";

export type BrowseStage =
  | { readonly kind: "open" }
  | { readonly kind: "home"; readonly verb?: string; readonly details: boolean }
  | { readonly kind: "typing"; readonly suggesting: boolean; readonly results: boolean }
  | { readonly kind: "results"; readonly suggested?: boolean }
  | { readonly kind: "no-results" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "narrow" }
  | {
      readonly kind: "details";
      readonly action?: string;
      readonly choices: number;
      readonly trailer?: boolean;
      /** The grid of episodes: the keys are in it, or one ↓ away. */
      readonly episodes?: "in" | "below";
    };

export const LANES = [
  { id: "series", label: "Series & films", tint: "series" },
  { id: "anime", label: "Anime", tint: "anime" },
  { id: "youtube", label: "YouTube", tint: "video" },
] as const satisfies readonly StageTab<ShellMode>[];

function nextLane(mode: ShellMode): string {
  const index = LANES.findIndex((lane) => lane.id === mode);
  return LANES[(index + 1) % LANES.length]?.label ?? "";
}

const enter = (label: string): StageKey => ({ key: "Enter", label, press: PRESS.enter });
const esc = (label: string): StageKey => ({ key: "Esc", label, press: PRESS.escape });
const space: StageKey = { key: "Space", label: "details", press: PRESS.space };
const filters: StageKey = { key: "Ctrl+F", label: "filters", press: "\x06" };
const add: StageKey = { key: "Ctrl+N", label: "queue", press: "\x0e" };
const COMMANDS: StageKey = { key: "/", label: "commands", press: PRESS.slash };

export function browseStageKeys(
  stage: BrowseStage,
  mode: ShellMode,
  queued = false,
  youtube?: "channel" | "playlist" | "author",
): readonly StageKey[] {
  const plain = plainModeEnabled();
  const down = plain ? "Down" : "↓";
  const arrows = plain ? "Arrows" : "↑↓←→";
  const right = plain ? "Right" : "→";
  const leftRight = plain ? "Left/Right" : "←→";
  const queue = queued ? { ...add, label: "remove from queue" } : add;
  const lane: StageKey = { key: "Tab", label: nextLane(mode), press: PRESS.tab };
  if (youtube && ["results", "home", "details"].includes(stage.kind)) {
    const channel = { key: "Ctrl+Y", label: "channel", press: "\x19" };
    if (stage.kind === "results")
      return [
        enter(youtube === "author" ? "play" : "open " + youtube),
        ...(youtube === "author" ? [queue, channel] : []),
        { key: right, label: "details" },
        esc("home"),
        COMMANDS,
        lane,
      ];
    const keys = browseStageKeys(stage, mode, queued);
    return youtube === "author" ? [...keys.slice(0, 1), channel, ...keys.slice(1)] : keys;
  }
  switch (stage.kind) {
    case "open":
      return [
        { key: down, label: "popular now", press: PRESS.down },
        { key: "/browse", label: "categories", press: "/browse" },
        lane,
        COMMANDS,
        filters,
      ];
    case "home":
      return [
        ...(stage.verb ? [enter(stage.verb.toLowerCase())] : []),
        ...(stage.details ? [space] : []),
        ...(stage.verb ? [{ key: arrows, label: "move" }] : []),
        COMMANDS,
        lane,
        filters,
        ...(stage.details ? [queue] : []),
      ];
    case "typing":
      return [
        enter("search"),
        ...(stage.suggesting
          ? [{ key: down, label: "suggestions" }]
          : stage.results
            ? [{ key: down, label: "results" }]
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
            COMMANDS,
            { key: "Ctrl+X", label: "not interested", press: "\x18" },
            esc("home"),
            { key: right, label: "details" },
            queue,
          ]
        : [enter("play"), { key: right, label: "details" }, esc("home"), COMMANDS, lane, queue];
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
        ...(stage.action ? [enter(stage.action)] : []),
        ...(stage.trailer
          ? [
              { key: "Space", label: "pause", press: PRESS.space },
              { key: "m", label: "mute", press: "m" },
            ]
          : []),
        ...(stage.episodes === "in"
          ? [{ key: arrows, label: "move" }]
          : stage.choices > 1
            ? [{ key: leftRight, label: "choose" }]
            : []),
        ...(stage.episodes === "below"
          ? [{ key: down, label: "episodes", press: PRESS.down }]
          : []),
        esc(stage.trailer ? "stop" : "back"),
        COMMANDS,
        { key: "Ctrl+G", label: "home", press: PRESS.home },
      ];
  }
}
