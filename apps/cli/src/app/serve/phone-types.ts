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
  /** Landscape art for Continue watching, the featured hero, and instant title open. */
  readonly backdrop?: string;
  /** Whether this title is already on My list (used on the featured hero). */
  readonly saved?: boolean;
  /** Such as `S2 E3, 24 min left`. */
  readonly detail?: string;
  /** 0 to 1. */
  readonly progress?: number;
  /** Where Play goes, for a title already started. */
  readonly episode?: PhoneEpisodeRef;
  /** Still to come, or a film so new that sources seldom have it. */
  readonly tooNew?: true;
};

export type PhoneEpisodeRef = { readonly season: number; readonly episode: number };

export type PhoneRow = { readonly label: string; readonly cards: readonly PhoneCard[] };
export type PhoneHomeMore = { readonly id: string; readonly label: string };
export type PhoneHome = {
  readonly featured?: PhoneCard;
  readonly rows: readonly PhoneRow[];
  /** Rows fetched lazily as the user scrolls near them. */
  readonly more?: readonly PhoneHomeMore[];
  /** A list of popular titles that did not load, so the page can offer to try again. */
  readonly failed?: true;
};
export type PhoneFilterChoiceState = "on" | "not" | "off";

export type PhoneFilterChoice = {
  readonly id: string;
  readonly label: string;
  readonly state: PhoneFilterChoiceState;
  /** Serialized filter string if this choice is tapped next. */
  readonly next: string;
  /** Plain notice if tapping this choice drops incompatible filters. */
  readonly drop?: string;
};

export type PhoneFilterGroup = {
  readonly key: string;
  readonly label: string;
  readonly pick: "one" | "many";
  readonly canExclude: boolean;
  readonly summary?: string;
  /** Serialized filter string with this group cleared, when anything in it is chosen. */
  readonly clear?: string;
  readonly choices: readonly PhoneFilterChoice[];
};

export type PhoneFilterChip = {
  readonly key: string;
  readonly label: string;
  /** Serialized filter string with this single chip removed. */
  readonly without: string;
  /** True when this chip rules out a genre ("not Horror"). */
  readonly excluded?: true;
  /** Set when the source could not honor this filter: "ignored" or "partly ignored". */
  readonly caveat?: string;
};

export type PhoneLaneOption = {
  readonly id: PhoneLane;
  readonly label: string;
  /** Serialized filter string adapted to this lane. */
  readonly f: string;
  /** Plain notice if switching to this lane drops incompatible filters. */
  readonly drop?: string;
};

export type PhoneFilters = {
  readonly lane: PhoneLane;
  readonly lanes: readonly PhoneLaneOption[];
  /** Canonical normalized filter string (no typed search words). */
  readonly f: string;
  readonly groups: readonly PhoneFilterGroup[];
  readonly chips: readonly PhoneFilterChip[];
  readonly canSave: boolean;
  readonly defaultName: string;
  readonly notice?: string;
};

export type PhoneCategory = {
  readonly id: string;
  readonly name: string;
  readonly f: string;
  readonly lane: PhoneLane;
  readonly detail?: string;
  readonly savedId?: string;
};

export type PhoneCategorySection = {
  readonly id: "start" | "yours" | "genre" | "decade";
  readonly label: string;
  readonly items: readonly PhoneCategory[];
};

export type PhoneCategories = {
  readonly lane: PhoneLane;
  readonly lanes: readonly { readonly id: PhoneLane; readonly label: string }[];
  readonly sections: readonly PhoneCategorySection[];
};

export type PhoneSavedFilter = {
  readonly id: string;
  readonly name: string;
  readonly query: string;
  readonly lane: PhoneLane;
};

export type PhoneSearch = {
  readonly cards: readonly PhoneCard[];
  readonly failed: boolean;
  /** Next page number when the catalog has more results, omitted at the end. */
  readonly nextPage?: number;
  readonly mixed?: boolean;
  /** Plain lane label supplied by the server. */
  readonly laneLabel?: string;
  /** Active filter chips from the shared model, with any source caveats. */
  readonly chips?: readonly PhoneFilterChip[];
  /** Plain-word notice when the source could not honor one or more filters. */
  readonly note?: string;
  /** Canonical filter string echoed by the server. */
  readonly f?: string;
  readonly canSave?: boolean;
  readonly defaultName?: string;
};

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
  /** Whether it is on My list. */
  readonly saved: boolean;
  /** Whether it is marked as a favorite. */
  readonly favorite?: boolean;
  /** In-app alert preference for this title. */
  readonly following?: "following" | "muted";
  /** Whether this title is hidden from picks. */
  readonly hidden?: boolean;
  /** Public catalog link for sharing this title out. */
  readonly shareUrl?: string;
  /** Whether the whole film was watched. */
  readonly finished?: true;
  readonly cast: readonly PhonePerson[];
  readonly trailer?: string;
  /** What the Play button starts. */
  readonly next: PhoneEpisodeRef & { readonly resumeSeconds: number };
};

export type PhonePerson = {
  readonly name: string;
  readonly role?: string;
  readonly photo?: string;
};

/** An item in Up Next that can be reordered or removed. */
export type PhoneQueueItem = {
  readonly id: string;
  readonly card: PhoneCard;
};

/** What someone kept, and what they watched, newest first. */
export type PhoneShelf = {
  readonly saved: readonly PhoneCard[];
  readonly favorites?: readonly PhoneCard[];
  readonly queue?: readonly PhoneQueueItem[];
  readonly watched: readonly PhoneCard[];
};

export type PhoneQuality = "best" | "2160p" | "1440p" | "1080p" | "720p" | "480p";
export type PhoneAnimeTitle = "english" | "romaji" | "native" | "provider";

export type PhoneSettings = {
  /** A language such as `en`, or `none`. */
  readonly movieSubtitles: string;
  readonly seriesSubtitles: string;
  readonly animeSubtitles: string;
  /** `original`, `dub`, or a two-letter language code. */
  readonly movieAudio: string;
  readonly seriesAudio: string;
  readonly animeAudio: PhoneAudio;
  readonly movieQuality: PhoneQuality;
  readonly seriesQuality: PhoneQuality;
  readonly animeQuality: PhoneQuality;
  readonly animeTitlePreference: PhoneAnimeTitle;
  readonly subtitleAddon: boolean;
  readonly autoNext: boolean;
  readonly skipIntro: boolean;
  readonly skipRecap: boolean;
  readonly skipCredits: boolean;
  readonly skipFillerEpisodes: boolean;
  readonly skipRecapEpisodes: boolean;
};
export type PhoneAudio = "original" | "dub";

export type PhoneEpisode = PhoneEpisodeRef & {
  readonly name: string;
  readonly overview?: string;
  readonly still?: string;
  readonly airDate?: string;
  readonly minutes?: number;
  readonly progress?: number;
  readonly finished?: true;
};

export type PhoneMark = "filler" | "recap";

/** Which episodes of a series are filler or a recap. Empty when nobody can say for sure. */
export type PhoneMarks = {
  readonly marks: readonly (PhoneEpisodeRef & { readonly mark: PhoneMark })[];
  /** "24 of 220 are filler". */
  readonly count?: string;
  /** Why the skip settings can't be followed here. */
  readonly missing?: string;
};

/** Where Previous and Next lead from one episode. */
export type PhoneAround = {
  readonly before?: PhoneEpisodeRef;
  readonly after?: PhoneEpisodeRef;
  /** Set when `after` is filler or a recap itself. */
  readonly mark?: PhoneMark;
  /** "Skips 3 filler episodes", or that only those are left. */
  readonly note?: string;
  /** The first episode Next goes past. */
  readonly skipped?: PhoneEpisodeRef;
};

export type PhoneSubtitleSearch = {
  readonly subtitles: readonly PhoneSubtitle[];
  readonly message?: string;
  readonly needsLanguage?: boolean;
  readonly offerAutomatic?: boolean;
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
  readonly heights?: readonly number[];
  readonly kind: "hls" | "file";
  readonly title: string;
  readonly detail?: string;
  readonly poster?: string;
  readonly start: number;
  readonly source: string;
  readonly sourceId: string;
  /** Every source that may have this title, for someone who wants another one. */
  readonly sources: readonly { readonly id: string; readonly name: string }[];
  /** Only for anime: what this stream speaks. */
  readonly audio?: PhoneAudio;
  /** Whether the settings ask for subtitles on this title. */
  readonly showSubtitles: boolean;
  readonly autoNext: boolean;
  readonly subtitles: readonly PhoneSubtitle[];
};

/** A player from another site, in place of a stream. */
export type PhoneElsewhere = {
  readonly session: string;
  readonly address: string;
  readonly title: string;
  readonly detail?: string;
  readonly start: number;
  readonly autoNext: boolean;
};

/** A part people often jump over. Times are in seconds. */
export type PhoneSkip = {
  readonly kind: "intro" | "recap" | "credits" | "preview";
  readonly from: number;
  readonly to: number;
  /** Whether the settings say to jump over it without asking. */
  readonly alone: boolean;
};

/** One source of the search that is going on. */
export type PhoneAsked = {
  readonly source: string;
  /** `unreachable`: the site did not answer. `unplayable`: it had a stream, which did not open. */
  readonly state:
    | "asking"
    | "nothing"
    | "unreachable"
    | "blocked"
    | "busy"
    | "audio"
    | "timeout"
    | "unplayable"
    | "found";
};

export type PhoneProgress = {
  readonly session: string;
  readonly position: number;
  readonly duration: number;
  readonly state: "playing" | "paused" | "seeked" | "ended" | "stopped";
  /** Rises with every report, because the network may deliver them out of order. */
  readonly order: number;
};

/** An audio selector for players that assemble the video in the page. */
export type PhoneTracks = {
  readonly tracks: readonly { readonly label: string; readonly language: string }[];
  readonly selected: number;
  choose(index: number): boolean | Promise<boolean>;
};

/** A quality selector for adaptive streams played by hls.js. */
export type PhoneQualityMenu = {
  readonly levels: readonly { readonly index: number; readonly label: string }[];
  /** `-1` means automatic selection. */
  readonly selected: number;
  choose(index: number): boolean;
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
    signal: AbortSignal,
    register: (menu: PhoneTracks) => void,
    preference?: PhoneAudio,
  ) => Promise<() => void>;
  /** Opens a trailer outside Kunai. */
  readonly openOutside: (address: string) => void | Promise<void>;
  /** Saves a backup JSON file through Scriptable's share sheet. */
  readonly exportFile?: (filename: string, content: string) => Promise<boolean>;
  /** Picks a backup JSON file through Scriptable's document picker. */
  readonly pickFile?: () => Promise<string | null>;
};

export type PhoneSourceItem = {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly default: boolean;
  readonly failing: boolean;
  readonly status?: string;
};

export type PhoneSourcesLane = {
  readonly lane: PhoneLane;
  readonly label: string;
  readonly items: readonly PhoneSourceItem[];
};

export type PhoneSources = {
  readonly lanes: readonly PhoneSourcesLane[];
};

export type PhoneCalendarTab = "all" | "yours" | "anime" | "series" | "films";

export type PhoneCalendarItem = {
  readonly id: string;
  readonly card: PhoneCard;
  readonly part?: string;
  readonly when: string;
  readonly tie?: "following" | "saved" | "watching";
  readonly out: boolean;
  readonly watched: boolean;
};

export type PhoneCalendarGroup = {
  readonly label: string;
  readonly items: readonly PhoneCalendarItem[];
};

export type PhoneCalendar = {
  readonly tab: PhoneCalendarTab;
  readonly summary?: string;
  readonly groups: readonly PhoneCalendarGroup[];
  readonly missing?: readonly ("anime" | "series" | "movie")[];
  readonly savedAt?: string;
  readonly stale?: true;
};

export type PhoneFollowState = "following" | "muted" | "implicit";

export type PhoneNotification = {
  readonly dedupKey: string;
  readonly title: string;
  readonly body: string;
  readonly key?: string;
  readonly read: boolean;
  readonly createdAt: string;
};

export type PhoneNotifications = {
  readonly unreadCount: number;
  readonly items: readonly PhoneNotification[];
};

export type PhoneBackupSummary = {
  readonly watchlist: number;
  readonly favorites: number;
  readonly history: number;
  readonly upNext: number;
  readonly savedFilters: number;
  readonly settings: number;
  readonly ignoredFields?: readonly string[];
  readonly skippedSettings?: readonly string[];
  readonly skippedFilters?: number;
  readonly skippedYoutube?: number;
};

export type PhoneBackupResult = {
  readonly added: PhoneBackupSummary;
};

export type PhoneSyncTrackerState =
  | "connected"
  | "paused"
  | "needs-reauth"
  | "disconnected"
  | "unavailable";

export type PhoneSyncTracker = {
  readonly id: "anilist" | "tmdb";
  readonly name: string;
  readonly state: PhoneSyncTrackerState;
  readonly username?: string;
  readonly enabled: boolean;
};

export type PhoneSync = {
  readonly canSignIn: boolean;
  readonly canDisconnect?: boolean;
  readonly note?: string;
  readonly trackers: readonly PhoneSyncTracker[];
  readonly pending?: number;
  readonly message?: string;
  /** Authorization link waiting to be opened in the device browser. */
  readonly authUrl?: string;
};

export type PhoneStatsRange = "7d" | "30d" | "all";

export type PhoneStatShow = {
  readonly titleId: string;
  readonly title: string;
  readonly kind: "anime" | "series" | "movie" | "video";
  readonly episodeCount: number;
  readonly totalSeconds: number;
};

export type PhoneStats = {
  readonly range: PhoneStatsRange;
  readonly totalSeconds: number;
  readonly completedEpisodes: number;
  readonly seriesCompleted: number;
  readonly activeDays: number;
  readonly streakDays: number;
  readonly longestStreak: number;
  readonly mostActiveDay: string | null;
  readonly typeBreakdown: {
    readonly animeSeconds: number;
    readonly seriesSeconds: number;
    readonly movieSeconds: number;
  };
  readonly topShows: readonly PhoneStatShow[];
};

export type PhoneDownloadState = "queued" | "running" | "paused" | "completed" | "failed";

export type PhoneDownloadItem = {
  readonly id: string;
  readonly titleId: string;
  readonly title: string;
  readonly kind: PhoneKind;
  readonly detail?: string;
  readonly state: PhoneDownloadState;
  readonly progress: number;
  readonly bytes: number;
  readonly error?: string;
  readonly hasSubtitles?: boolean;
};

export type PhoneDownloads = {
  readonly supported: boolean;
  readonly wifiOnly: boolean;
  readonly usedBytes: number;
  readonly freeBytes: number;
  readonly items: readonly PhoneDownloadItem[];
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

export type PhoneUpdateMode = "auto" | "ask" | "off";

export type PhoneUpdateState = {
  readonly version: string;
  readonly mode: PhoneUpdateMode;
  readonly state:
    | "idle"
    | "checking"
    | "up-to-date"
    | "available"
    | "waiting-wifi"
    | "downloading"
    | "ready"
    | "installing"
    | "needs-permission"
    | "offline"
    | "failed";
  readonly availableVersion?: string;
  readonly detail?: string;
  readonly progress?: number;
  readonly updatedTo?: string;
  readonly needsPermission?: boolean;
  readonly action?: "check" | "update" | "install" | "allow" | "retry";
};

/** What the Android app (`apps/android`) adds to the page as `window.KunaiApp`. */
export type PhoneApp = {
  /** Takes `PhoneNowPlaying` as JSON: Android's bridge carries plain text only. */
  readonly playing: (json: string) => void;
  readonly closed: () => void;
  /** The page is drawn, so the app can put the cursor in the search box. */
  readonly ready: () => void;
  /** Returns `PhoneUpdateState` as JSON. */
  readonly updateState?: () => string;
  readonly beginPlayback?: () => boolean;
  /** Saves a backup file via Android's Storage Access Framework. */
  readonly saveFile?: (filename: string, mimeType: string, content: string) => void;
  /** Opens an https:// link (such as AniList sign-in) in the device browser. */
  readonly openUrl?: (url: string) => void;
  /** True only in the Android app where offline downloads are supported. */
  readonly supportsDownloads?: () => boolean;
  /** True when the current connection is metered (mobile data). */
  readonly isMetered?: () => boolean;
  /** Updates the foreground download notification while active. */
  readonly downloading?: (json: string) => void;
};
