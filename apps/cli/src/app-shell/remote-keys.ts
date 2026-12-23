// The keys that drive the player from the terminal
//
// Not in the mpv bridge: mpv's own window already has keys for all of these,
// and people know them.

import type { PlayerMove } from "@/domain/playback/player-move";

import type { KeyBinding } from "./keybinding-types";

export const VOLUME_STEP = 5;

const REMOTE: readonly (Pick<KeyBinding, "id" | "chord" | "label" | "display" | "hintLabel"> & {
  readonly move: PlayerMove;
})[] = [
  {
    id: "remote-pause",
    chord: { input: " " },
    display: "Space",
    label: "Pause, or carry on",
    hintLabel: "pause",
    move: { kind: "pause" },
  },
  // Ahead of the plain arrows, which would match a shifted one too.
  {
    id: "remote-back-minute",
    chord: { named: "leftArrow", shift: true },
    label: "Back one minute",
    move: { kind: "jump", by: -60 },
  },
  {
    id: "remote-on-minute",
    chord: { named: "rightArrow", shift: true },
    label: "Forward one minute",
    move: { kind: "jump", by: 60 },
  },
  {
    id: "remote-back",
    chord: { named: "leftArrow" },
    label: "Back 10 seconds",
    move: { kind: "jump", by: -10 },
  },
  {
    id: "remote-on",
    chord: { named: "rightArrow" },
    label: "Forward 10 seconds",
    move: { kind: "jump", by: 10 },
  },
  {
    id: "remote-louder",
    chord: { named: "upArrow" },
    label: "Louder",
    move: { kind: "volume", by: VOLUME_STEP },
  },
  {
    id: "remote-quieter",
    chord: { named: "downArrow" },
    label: "Quieter",
    move: { kind: "volume", by: -VOLUME_STEP },
  },
  {
    id: "remote-faster",
    chord: { input: "]" },
    label: "Play faster",
    move: { kind: "speed", step: 1 },
  },
  {
    id: "remote-slower",
    chord: { input: "[" },
    label: "Play slower",
    move: { kind: "speed", step: -1 },
  },
  {
    id: "remote-normal",
    chord: { input: "=" },
    label: "Normal speed",
    move: { kind: "speed", step: 0 },
  },
];

const MOVES: ReadonlyMap<string, PlayerMove> = new Map(REMOTE.map(({ id, move }) => [id, move]));

export const remoteMoveFor = (bindingId: string): PlayerMove | undefined => MOVES.get(bindingId);

export const REMOTE_KEYBINDINGS: readonly KeyBinding[] = [
  ...REMOTE.map(({ move: _move, ...binding }) => binding),
  // Read as a digit in `playback-shell-input.ts`, which knows how long the video is.
  {
    id: "remote-part",
    chord: { input: "0" },
    display: "0 to 9",
    label: "Jump to that tenth",
    helpOnly: true,
  },
].map((binding) => ({ ...binding, scope: "player", group: "While it plays, from here" }));
