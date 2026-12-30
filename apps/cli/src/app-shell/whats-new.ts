import { GUIDE_SECTIONS, type GuideSection } from "./guide-model";

/**
 * `/new` opens from a one-line update hint. Each entry leads to the feature.
 *
 * Rewrite it for every minor release. `whats-new.test.ts` fails when the version
 * here falls behind the one in package.json.
 */
export const WHATS_NEW: { readonly version: string; readonly sections: readonly GuideSection[] } = {
  version: "0.8.0",
  sections: [
    {
      title: "While watching",
      entries: [
        { command: "subtitle", says: "Find subtitles without an API key" },
        { command: "settings", says: "Turn on automatic subtitle search" },
        { command: "audio", says: "Kunai remembers your audio choice" },
      ],
    },
    {
      title: "Sources and episodes",
      entries: [
        { command: "providers", says: "Try Aniclover for anime or change the fallback order" },
        { command: "pick-episode", says: "See episodes even when your first source has no list" },
        { command: "report-issue", says: "Report a playback problem from the failure screen" },
      ],
    },
    {
      title: "Downloads and phone",
      entries: [
        { command: "downloads", says: "Retry a download after freeing up space" },
        { command: "docs", says: "On your phone, tap the picture for playback controls" },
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
export function guidePage(view: "new" | undefined, running = WHATS_NEW.version) {
  return view === "new"
    ? {
        directory: WHATS_NEW.sections,
        name: `Kunai ${running}`,
        aside: "What’s new · Enter to try",
        unveil: true,
      }
    : {
        directory: GUIDE_SECTIONS,
        name: "Guide",
        aside: "Everything Kunai can do",
        unveil: false,
      };
}
