import { GUIDE_SECTIONS, type GuideSection } from "./guide-model";

/**
 * `/new`: what the newest version added, each one Enter away. Shown once by
 * itself after an update, so it holds only what someone would want to try.
 *
 * Rewrite it for every minor release. `whats-new.test.ts` fails when the version
 * here falls behind the one in package.json.
 */
export const WHATS_NEW: { readonly version: string; readonly sections: readonly GuideSection[] } = {
  version: "0.7.0",
  sections: [
    {
      title: "Watch together",
      entries: [
        { command: "together", says: "Share a room link to keep playback in sync with friends" },
      ],
    },
    {
      title: "Anime episodes",
      entries: [
        { command: "settings", says: "Skip filler episodes, recaps or both when you continue" },
        { command: "play-skipped", says: "Play a skipped episode without changing your settings" },
      ],
    },
    {
      title: "More ways to watch",
      entries: [
        { command: "providers", says: "Try iMovies for films and series or KOIanime for anime" },
        { command: "docs", says: "Learn how to watch on Android without installing an APK" },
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
