// The pictures Kitty or Ghostty is holding for us
//
// An upload is the expensive part, and the terminal keeps it for as long as we
// like. So a picture goes up once and stays: a page that closes, a list that
// scrolls and a window that changes size only stop showing it. It is freed when
// newer pictures need the room, and when Kunai closes.
//
// Everything is deleted by id. Kitty's "delete all" skips pictures shown through
// placeholder cells, which is every poster.

import { ByteBudgetLruCache } from "./poster-byte-cache";
import { deleteKittyImage } from "./poster-renderer";
import type { PosterResult } from "./poster-types";

/** Decoded size, which is what the terminal has to keep. About ten screens of artwork. */
export const MAX_HELD_BYTES = 24 * 1024 * 1024;
const MAX_HELD_PICTURES = 96;

export type HeldPicture = {
  readonly imageId: number;
  readonly bytes: number;
  /** The cells that show it. The backdrop is placed instead. */
  readonly poster?: Extract<PosterResult, { kind: "kitty" }>;
};

/** How many places on screen show each picture. */
const onScreen = new Map<number, number>();

const held = new ByteBudgetLruCache<string, HeldPicture>({
  maxEntries: MAX_HELD_PICTURES,
  maxBytes: MAX_HELD_BYTES,
  // One larger than the budget takes all of it. Refused, it would stay in the
  // terminal with nobody left to free it.
  weight: (picture) => Math.min(picture.bytes, MAX_HELD_BYTES),
  inUse: (picture) => onScreen.has(picture.imageId),
  onEvict: (_key, picture) => deleteKittyImage(picture.imageId),
});

export function heldPicture(key: string): HeldPicture | undefined {
  return held.get(key);
}

export function isPictureHeld(key: string): boolean {
  return held.has(key);
}

let exitHooked = false;

/** Two pages can upload the same picture at once. The first one stays. */
export function holdPicture(key: string, picture: HeldPicture): HeldPicture {
  const first = held.get(key);
  if (first) {
    deleteKittyImage(picture.imageId);
    return first;
  }
  if (!exitHooked) {
    exitHooked = true;
    // A crash skips the shutdown path. `exit` always runs, and a write to a
    // terminal is done before it returns.
    process.once("exit", freePictures);
  }
  held.set(key, picture);
  return picture;
}

/** While it is on screen a picture is never the one to go. */
export function showPicture(imageId: number): () => void {
  onScreen.set(imageId, (onScreen.get(imageId) ?? 0) + 1);
  let shown = true;
  return () => {
    if (!shown) return;
    shown = false;
    const left = (onScreen.get(imageId) ?? 1) - 1;
    if (left > 0) onScreen.set(imageId, left);
    else onScreen.delete(imageId);
  };
}

export function freePictures(): void {
  held.clear();
}

const lostListeners = new Set<() => void>();

/** Hear that every picture is gone and has to be sent again. */
export function onPicturesLost(listener: () => void): () => void {
  lostListeners.add(listener);
  return () => {
    lostListeners.delete(listener);
  };
}

/** Ctrl+L: something else drew over the terminal, so trust nothing it holds. */
export function resendPictures(): void {
  freePictures();
  for (const listener of lostListeners) listener();
}

export const __testing = {
  count: () => held.size,
  bytes: () => held.byteLength,
};
