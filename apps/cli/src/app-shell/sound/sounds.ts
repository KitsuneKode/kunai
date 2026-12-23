// The few moments that make a sound, and the one switch that stops them
//
// The opening, petting Kanna, and a download that finished while someone was
// doing something else. Moving about in Kunai is silent: a sound heard a hundred
// times a day is a noise.

import { createSoundPlayer, type SoundPlayer } from "@/infra/sound/player";
import { openingScore, smallSound, type SmallSound } from "@kunai/design/opening";

import { plainModeEnabled } from "../plain-mode";

/** Silent until bootstrap says where sounds are kept and whether they are wanted. */
let wanted: () => boolean = () => false;
let makePlayer: () => SoundPlayer | null = () => null;
/** Undefined until the first sound: finding a player costs a few lookups. */
let player: SoundPlayer | null | undefined;

/** `on` reads the config, so the setting works on the very next sound. */
export function configureSounds(options: {
  readonly on: () => boolean;
  readonly directory: string;
}): void {
  wanted = options.on;
  makePlayer = () => createSoundPlayer(options.directory);
}

function currentPlayer(): SoundPlayer | null {
  return wanted() ? thisComputer() : null;
}

function thisComputer(): SoundPlayer | null {
  if (plainModeEnabled() || !process.stdout.isTTY) return null;
  if (player === undefined) player = makePlayer();
  return player;
}

/** Whether this computer can be heard at all, so nothing offers to mute silence. */
export const soundsPossible = (): boolean => thisComputer() !== null;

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
