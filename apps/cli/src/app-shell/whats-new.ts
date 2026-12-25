import { GUIDE_SECTIONS, type GuideSection } from "./guide-model";

/**
 * `/new`: what the newest version added, each one Enter away. Shown once by
 * itself after an update, so it holds only what someone would want to try.
 *
 * Rewrite it for every minor release. `whats-new.test.ts` fails when the version
 * here falls behind the one in package.json.
 */
export const WHATS_NEW: { readonly version: string; readonly sections: readonly GuideSection[] } = {
  version: "0.6.0",
  sections: [
    {
      title: "On your phone",
      entries: [
        { command: "docs", says: "Read how to watch on an iPhone or Android phone" },
        { command: "continue", says: "Go on here where you stopped on the phone" },
      ],
    },
    {
      title: "In your player",
      entries: [
        { command: "settings", says: "VLC works on a Mac now, and ? in it opens Kunai's menu" },
        { command: "next", says: "Stays in the same window with older mpv versions too" },
      ],
    },
    {
      title: "Looking after it",
      entries: [{ command: "update", says: "The next one downloads only what changed" }],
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
