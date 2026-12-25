/** What the phone page and its server say to each other. Types only: the page is built from this file too. */

export type PhoneLane = "screen" | "anime";
export type PhoneKind = "film" | "series" | "anime";

export type PhoneCard = {
  /** The server's name for a title it has shown. The page never sends a title of its own. */
  readonly key: string;
  readonly title: string;
  readonly kind: PhoneKind;
  readonly year?: string;
  readonly poster?: string;
  /** Such as `S2 E3, 24 min left`. */
  readonly detail?: string;
  /** 0 to 1. */
  readonly progress?: number;
  /** Where Play goes, for a title already started. */
  readonly episode?: PhoneEpisodeRef;
  /** A film so new that sources seldom have it. */
  readonly tooNew?: true;
};

export type PhoneEpisodeRef = { readonly season: number; readonly episode: number };

export type PhoneRow = { readonly label: string; readonly cards: readonly PhoneCard[] };
export type PhoneHome = {
  readonly rows: readonly PhoneRow[];
  /** A list of popular titles that did not load, so the page can offer to try again. */
  readonly failed?: true;
};
export type PhoneSearch = { readonly cards: readonly PhoneCard[]; readonly failed: boolean };

export type PhoneTitle = {
  readonly card: PhoneCard;
  readonly overview?: string;
  readonly backdrop?: string;
  /** Short facts in reading order: year, length, rating. */
  readonly facts: readonly string[];
  readonly genres: readonly string[];
  /** Why this one may not play yet. */
  readonly note?: string;
  /** Empty for a film. */
  readonly seasons: readonly number[];
  /** What the Play button starts. */
  readonly next: PhoneEpisodeRef & { readonly resumeSeconds: number };
};

export type PhoneEpisode = PhoneEpisodeRef & {
  readonly name: string;
  readonly overview?: string;
  readonly still?: string;
  readonly minutes?: number;
  readonly progress?: number;
  readonly finished?: true;
};

export type PhoneSubtitle = {
  readonly src: string;
  readonly label: string;
  readonly language: string;
};

export type PhonePlay = {
  readonly session: string;
  readonly media: string;
  /** The stream's own address, when this page may open it without Kunai in between. */
  readonly direct?: string;
  readonly kind: "hls" | "file";
  readonly title: string;
  readonly detail?: string;
  readonly poster?: string;
  readonly start: number;
  readonly source: string;
  /** Whether the settings ask for subtitles on this title. */
  readonly showSubtitles: boolean;
  readonly autoNext: boolean;
  readonly subtitles: readonly PhoneSubtitle[];
};

/** One source of the search that is going on. */
export type PhoneAsked = {
  readonly source: string;
  readonly state: "asking" | "nothing" | "found";
};

export type PhoneProgress = {
  readonly session: string;
  readonly position: number;
  readonly duration: number;
  readonly state: "playing" | "paused" | "seeked" | "ended" | "stopped";
  /** Rises with every report, because the network may deliver them out of order. */
  readonly order: number;
};

/**
 * On an iPhone all of Kunai runs inside the page (`apps/iphone`), under this
 * name on `window`. A `<video>` or `<track>` cannot reach it there, `fetch` can.
 */
export type PhoneInside = {
  /** hls.js, which came with the page. */
  readonly player: () => Promise<typeof import("hls.js")>;
  /** Plays a plain file whose site only answers Kunai. Resolves to what lets go of it. */
  readonly playFile: (
    video: HTMLVideoElement,
    address: string,
    start: number,
    onTrouble: () => void,
  ) => Promise<() => void>;
};

export type PhoneError = { readonly error: string; readonly pair?: true; readonly locked?: true };

/** What the Android app shows on the lock screen. `Playing.java` reads it. Times are in seconds. */
export type PhoneNowPlaying = {
  readonly title: string;
  readonly detail: string | undefined;
  readonly poster: string | undefined;
  readonly paused: boolean;
  readonly position: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
};

/** What the Android app (`apps/android`) adds to the page as `window.KunaiApp`. */
export type PhoneApp = {
  /** Takes `PhoneNowPlaying` as JSON: Android's bridge carries plain text only. */
  readonly playing: (json: string) => void;
  readonly closed: () => void;
  /** The page is drawn, so the app can put the cursor in the search box. */
  readonly ready: () => void;
};
