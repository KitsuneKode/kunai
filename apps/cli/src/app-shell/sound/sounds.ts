// The few moments that make a sound, and the one switch that stops them
//
// The opening, petting Kanna, and a download that finished while someone was
// doing something else. Moving about in Kunai is silent: a sound heard a hundred
// times a day is a noise.

import { join } from "node:path";

import { createSoundPlayer, type SoundPlayer } from "@/infra/sound/player";
import { getKunaiPaths } from "@kunai/storage";

import { plainModeEnabled } from "../plain-mode";
import { openingScore, smallSound, type SmallSound } from "./score";

let preferenceSource: () => boolean = () => true;
let makePlayer: () => SoundPlayer | null = () =>
  createSoundPlayer(join(getKunaiPaths().cacheDir, "sounds"));
/** Undefined until the first sound: finding a player costs a few lookups. */
let player: SoundPlayer | null | undefined;

/** Bootstrap points this at the config, so the setting works on the next sound. */
export function setSoundPreferenceSource(source: () => boolean): void {
  preferenceSource = source;
}

function currentPlayer(): SoundPlayer | null {
  if (!preferenceSource() || plainModeEnabled() || !process.stdout.isTTY) return null;
  if (player === undefined) player = makePlayer();
  return player;
}

/** Whether a sound would be heard, so nothing offers to mute silence. */
export const soundsPossible = (): boolean => currentPlayer() !== null;

export const soundReady = (): Promise<void> => currentPlayer()?.ready() ?? Promise.resolve();

export const playOpeningScore = (): Promise<void> =>
  currentPlayer()?.play("opening-1", openingScore) ?? Promise.resolve();

export function playSound(kind: SmallSound, step = 0): void {
  void currentPlayer()?.play(`${kind}-${step}-1`, () => smallSound(kind, step));
}

export const quietSounds = (): void => player?.quiet();

export function closeSounds(): void {
  player?.close();
  player = undefined;
}

export const __testing = {
  use(next: () => SoundPlayer | null): () => void {
    const before = makePlayer;
    makePlayer = next;
    player = undefined;
    return () => {
      makePlayer = before;
      player = undefined;
    };
  },
};
