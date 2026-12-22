/**
 * Places kept for painted scenes with Kanna in them.
 *
 * Give a slot a picture from `public/brand/kanna/scenes/` and it takes over from
 * the art that stands there now. `null` keeps the art the page already has, so
 * no page ever shows an empty frame.
 */
export type SceneSlot = {
  /** At least 1920 px wide, with the quiet part on the left for the words. */
  readonly wide: string;
  /** Portrait, about 800 px wide, for phones. Leave out to crop the wide one. */
  readonly tall?: string;
  /** What the picture shows, when it says something the words do not. */
  readonly alt?: string;
};

type SceneSlots = {
  readonly homeEnd: SceneSlot | null;
  readonly help: SceneSlot | null;
  readonly support: SceneSlot | null;
  readonly lost: SceneSlot | null;
};

export const sceneSlots: SceneSlots = {
  homeEnd: {
    wide: "/brand/kanna/scenes/hero-wide.webp",
    tall: "/brand/kanna/scenes/hero-tall.webp",
  },
  help: null,
  support: null,
  lost: { wide: "/brand/kanna/scenes/not-found.webp" },
};
