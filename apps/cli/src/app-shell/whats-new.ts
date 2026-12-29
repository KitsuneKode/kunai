import { GUIDE_SECTIONS, type GuideSection } from "./guide-model";

/**
 * `/new` opens from a one-line update hint. Each entry leads to the feature.
 *
 * Rewrite it for every minor release. `whats-new.test.ts` fails when the version
 * here falls behind the one in package.json.
 */
export const WHATS_NEW: { readonly version: string; readonly sections: readonly GuideSection[] } = {
  version: "0.7.2",
  sections: [
    {
      title: "YouTube",
      entries: [
        { command: "youtube-mode", says: "Press Ctrl+Y on a video to browse its channel" },
        {
          command: "up-next",
          says: "Press Ctrl+N to add or remove a video without leaving the list",
        },
      ],
    },
    {
      title: "Updates and playback",
      entries: [
        { command: "notifications", says: "See when an update is ready to restart" },
        {
          command: "providers",
          says: "Check for source fixes now or let Kunai check every six hours",
        },
        { command: "diagnostics", says: "See when playback ran out of time waiting for sources" },
      ],
    },
    {
      title: "Phone",
      entries: [
        {
          command: "docs",
          says: "Choose Series, Movies or Anime in Search and switch quality while watching",
        },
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
