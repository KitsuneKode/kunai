export type KittyOverlayImage = {
  readonly imageId: number;
  /** The upload, sent with the first placement. Empty for a picture the terminal already has. */
  readonly transmission: string;
  /** `terminal-pictures` frees it. The overlay only takes it off the screen. */
  readonly kept?: boolean;
};

/**
 * One place on screen that shows a picture. Terminals that draw over the text
 * swap the picture in a slot, so the next one replaces the last.
 */
export type PictureSlot =
  | "browse-preview"
  | "stage-art"
  | `home-poster-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | `postplay-discovery-${0 | 1 | 2}`
  | "overlay-picker"
  | "companion";

export type PosterResult =
  | { kind: "kitty"; placeholder: string; rows: number; cols: number; imageId: number }
  | {
      kind: "sixel";
      sixel: string;
      rows: number;
      cols: number;
      overlayId: string;
      kitty?: KittyOverlayImage;
    }
  | { kind: "text"; placeholder: string; rows: number; cols: number }
  | { kind: "none" };

export type PosterState = "idle" | "loading" | "ready" | "unavailable";

/**
 * These poster kinds are part of Ink's framebuffer collision surface while a
 * selection is moving. Text is expensive for Ink to rewrite, while sixel must
 * be explicitly removed by the overlay manager. Kitty has its own placement
 * lifecycle and can safely remain until the settled selection replaces it.
 */
export function suppressPosterWhileNavigating(poster: PosterResult): boolean {
  return poster.kind === "text" || poster.kind === "sixel";
}
