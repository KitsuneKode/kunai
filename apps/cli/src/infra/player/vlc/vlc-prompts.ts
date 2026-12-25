import { playbackSkipKindLabel, type ActivePlaybackSkip } from "../playback-skip";
import { VLC_MENU_MS, vlcMenuText, type VlcMenuAction, type vlcMenuItems } from "./vlc-menu";
import type { VlcKey, VlcMessagePlace } from "./vlc-page";

const SKIP_PROMPT_MS = 8_000;
const RESUME_PROMPT_MS = 10_000;
const NOTICE_MS = 2_500;
/** A count is rewritten every second, so it leaves soon after the last one. */
const COUNT_MS = 1_500;

/**
 * What Kunai writes on VLC's picture, and what its keys do there. The same
 * offers as mpv's window: skip this part, start over instead of resuming, the
 * next or previous episode, and a menu for the rest.
 */
export type VlcPrompts = {
  /** The part under the playhead that will not skip by itself, or null. */
  readonly offerSkip: (part: ActivePlaybackSkip | null) => void;
  readonly countDown: (part: ActivePlaybackSkip, seconds: number) => void;
  readonly skipped: (kind: ActivePlaybackSkip["kind"]) => void;
  readonly offerStartOver: (positionLabel: string, now: number) => void;
  readonly notice: (text: string, ms?: number) => void;
  readonly press: (key: VlcKey, now: number) => void;
};

export function createVlcPrompts(window: {
  readonly say: (text: string, ms: number, at: VlcMessagePlace) => void;
  readonly skip: () => void;
  readonly startOver: () => void;
  readonly episode: (direction: "next" | "previous") => void;
  readonly menu: () => ReturnType<typeof vlcMenuItems>;
  readonly choose: (action: VlcMenuAction) => void;
}): VlcPrompts {
  let offered: string | null = null;
  let counted: string | null = null;
  let startOverUntil = 0;
  let menu: { readonly items: ReturnType<typeof vlcMenuItems>; readonly until: number } | null =
    null;

  /** One message shows at a time, so writing another one closes the menu. */
  const write = (text: string, ms: number, at: VlcMessagePlace): void => {
    menu = null;
    window.say(text, ms, at);
  };

  return {
    offerSkip: (part) => {
      if (!part || part.key === offered) {
        // Leaving a part lets it be offered again after a seek back into it.
        if (!part) offered = null;
        return;
      }
      offered = part.key;
      write(`${playbackSkipKindLabel(part.kind)}? Press Enter`, SKIP_PROMPT_MS, "bottom-right");
    },
    countDown: (part, seconds) => {
      const text = `${playbackSkipKindLabel(part.kind)} in ${seconds} s`;
      if (text === counted) return;
      counted = text;
      write(text, COUNT_MS, "bottom-right");
    },
    skipped: (kind) => {
      counted = null;
      write(`Skipped ${kind}`, NOTICE_MS, "bottom-right");
    },
    offerStartOver: (positionLabel, now) => {
      startOverUntil = now + RESUME_PROMPT_MS;
      write(`Resumed at ${positionLabel}. Backspace starts over`, RESUME_PROMPT_MS, "top");
    },
    notice: (text, ms = NOTICE_MS) => write(text, ms, "top"),
    press: (key, now) => {
      const open = menu && now < menu.until ? menu : null;
      switch (key.kind) {
        case "enter":
          window.skip();
          return;
        case "backspace":
          if (now >= startOverUntil) return;
          startOverUntil = 0;
          window.startOver();
          write("Starting over", NOTICE_MS, "top");
          return;
        case "n":
          window.episode("next");
          return;
        case "p":
          window.episode("previous");
          return;
        case "menu": {
          if (open) {
            write(" ", 1, "left");
            return;
          }
          const items = window.menu();
          window.say(vlcMenuText(items), VLC_MENU_MS, "left");
          menu = { items, until: now + VLC_MENU_MS };
          return;
        }
        case "number": {
          const item = open?.items[key.number - 1];
          if (!item) return;
          menu = null;
          window.choose(item.action);
        }
      }
    },
  };
}
