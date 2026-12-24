import { playbackSkipKindLabel, type ActivePlaybackSkip } from "../playback-skip";
import type { VlcKey, VlcMessagePlace } from "./vlc-page";

const SKIP_PROMPT_MS = 8_000;
const RESUME_PROMPT_MS = 10_000;
const NOTICE_MS = 2_500;

/**
 * What Kunai writes on VLC's picture, and what its keys do there. The same
 * offers as mpv's window: skip this part, start over instead of resuming, and
 * the next or previous episode.
 */
export type VlcPrompts = {
  /** The part under the playhead that will not skip by itself, or null. */
  readonly offerSkip: (part: ActivePlaybackSkip | null) => void;
  readonly skipped: (kind: ActivePlaybackSkip["kind"]) => void;
  readonly offerStartOver: (positionLabel: string, now: number) => void;
  readonly press: (key: VlcKey, now: number) => void;
};

export function createVlcPrompts(window: {
  readonly say: (text: string, ms: number, at: VlcMessagePlace) => void;
  readonly skip: () => void;
  readonly startOver: () => void;
  readonly episode: (direction: "next" | "previous") => void;
}): VlcPrompts {
  let offered: string | null = null;
  let startOverUntil = 0;

  return {
    offerSkip: (part) => {
      if (!part || part.key === offered) {
        // Leaving a part lets it be offered again after a seek back into it.
        if (!part) offered = null;
        return;
      }
      offered = part.key;
      window.say(
        `${playbackSkipKindLabel(part.kind)}? Press Enter`,
        SKIP_PROMPT_MS,
        "bottom-right",
      );
    },
    skipped: (kind) => window.say(`Skipped ${kind}`, NOTICE_MS, "bottom-right"),
    offerStartOver: (positionLabel, now) => {
      startOverUntil = now + RESUME_PROMPT_MS;
      window.say(`Resumed at ${positionLabel}. Backspace starts over`, RESUME_PROMPT_MS, "top");
    },
    press: (key, now) => {
      switch (key) {
        case "enter":
          window.skip();
          return;
        case "backspace":
          if (now >= startOverUntil) return;
          startOverUntil = 0;
          window.startOver();
          window.say("Starting over", NOTICE_MS, "top");
          return;
        case "n":
          window.episode("next");
          return;
        case "p":
          window.episode("previous");
      }
    },
  };
}
