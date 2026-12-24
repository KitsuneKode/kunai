import { GUIDE_SECTIONS, type GuideSection } from "./guide-model";

/**
 * `/new`: what the newest version added, each one Enter away. Shown once by
 * itself after an update, so it holds only what someone would want to try.
 *
 * Rewrite it for every minor release. `whats-new.test.ts` fails when the version
 * here falls behind the one in package.json.
 */
export const WHATS_NEW: { readonly version: string; readonly sections: readonly GuideSection[] } = {
  version: "0.5.0",
  sections: [
    {
      title: "Try these",
      entries: [
        { command: "provider", says: "See which sources play today, and switch to one" },
        { command: "up-next", says: "Keeps its titles after a restart, and is on the home screen" },
        { command: "playlists", says: "Play a list, shuffle it, or carry on where you were" },
        { command: "calendar", says: "Opens on today, with the titles you follow first" },
        { command: "search", says: "Go to the first screen from anywhere. Ctrl+G does it too" },
        { command: "call-kanna", says: "Kanna walks about in Kitty and Ghostty. Click to pet her" },
        { command: "welcome", says: "Watch the new opening, and pick your colors" },
      ],
    },
    {
      title: "While it's playing",
      entries: [
        { command: "help", says: "Space, the arrows and the timeline now control the player" },
        { command: "sleep", says: "Fades the sound, stops, and keeps your place" },
        { command: "source", says: "Sources, quality, audio and subtitles are one list" },
      ],
    },
    {
      title: "Looking after it",
      entries: [
        { command: "setup", says: "Checks that this computer can play, and says how to fix it" },
        { command: "update", says: "Shows the new version as it downloads" },
      ],
    },
  ],
};

function minorOf(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

/** The page describes one minor release; a patch of it still has the same news. */
export function hasNewsFor(version: string): boolean {
  return minorOf(version) === minorOf(WHATS_NEW.version);
}

/** `/guide` lists everything, `/new` only what is new. They are the same page. */
export function guidePage(view: "new" | undefined) {
  return view === "new"
    ? {
        directory: WHATS_NEW.sections,
        name: `New in ${WHATS_NEW.version}`,
        aside: "Enter tries it",
        unveil: true,
      }
    : {
        directory: GUIDE_SECTIONS,
        name: "Guide",
        aside: "Everything Kunai can do",
        unveil: false,
      };
}
