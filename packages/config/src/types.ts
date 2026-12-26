import { isJsonString } from "@kunai/types";
import type { ProviderRelayConfig, StartupPriority } from "@kunai/types";

export type ContinueSourcePreference = "auto" | "local" | "stream" | "ask";

/**
 * Whether playback pauses on the Tracks sheet before mpv launches.
 * `"off"` auto-plays the resolved pick; `"when-choices"` prompts only when the
 * inventory has a real source/quality/track choice; `"always"` prompts on
 * every inventory. Applies to user-launched plays — autoplay advances and
 * restarts never re-prompt.
 */
export type PrePlayConfirmMode = "off" | "when-choices" | "always";

export type QuitNearEndBehavior = "continue" | "pause";

export type QuitNearEndThresholdMode = "credits-or-90-percent" | "percent-only" | "seconds-only";

/** What Kunai brings along to a room when people watch together. */
export type WatchTogetherConfig = {
  /** The name others see. */
  name: string;
  /** `host:port` for rooms made here. Empty uses Syncplay's public servers. */
  server: string;
  /** New rooms stop for someone whose video is loading. */
  wait: boolean;
  /** Send a code in place of the title. */
  hideTitle: boolean;
};

export type PresenceProvider = "off" | "discord";

export type PresencePrivacy = "full" | "private";

/** Opt-in usage ping. Fresh installs stay `unset` and never send network traffic. */
export type AnalyticsPreference = "unset" | "enabled" | "disabled";
export type DiscoverMode = "auto" | "unified" | "anime-only" | "series-only";
export type RecoveryMode = "guided" | "fallback-first" | "manual";
/** Single source of truth for HDR modes: config, settings, `--hdr`, completion, capabilities. */
export const HDR_MODES = ["auto", "passthrough", "tone-map", "sdr-only"] as const;
export type HdrMode = (typeof HDR_MODES)[number];

export function isHdrMode<T>(value: T): value is T & HdrMode {
  return isJsonString(value) && HDR_MODES.some((mode) => mode === value);
}

/**
 * Hardware decoding policy for managed mpv playback. `mpv-default` emits no
 * Kunai override so mpv.conf and mpv's own default win; `auto` is Kunai's
 * probe-guided opt-in; `auto-safe` and `auto-copy` are mpv's own automatic
 * policies; the backend names are explicit mpv decoders.
 */
export const MPV_HWDEC_MODES = [
  "mpv-default",
  "auto",
  "auto-safe",
  "auto-copy",
  "off",
  "vaapi",
  "nvdec",
  "vdpau",
  "vulkan",
  "qsv",
  "videotoolbox",
  "d3d11va",
  "dxva2",
] as const;
export type MpvHwdecMode = (typeof MPV_HWDEC_MODES)[number];

export function isMpvHwdecMode<T>(value: T): value is T & MpvHwdecMode {
  return isJsonString(value) && MPV_HWDEC_MODES.some((mode) => mode === value);
}

/** Saved player when `--player` is not given; VLC is an Android handoff target. */
export const PLAYER_PREFERENCES = ["auto", "mpv", "vlc"] as const;
export type PlayerPreference = (typeof PLAYER_PREFERENCES)[number];

export function isPlayerPreference<T>(value: T): value is T & PlayerPreference {
  return PLAYER_PREFERENCES.some((preference) => preference === value);
}

/** Runtime tuning override bag; CLI tuning module resolves typed values. */
export type ConfigTuningOverrides = Partial<Record<string, number>>;

export interface MediaLanguageProfile {
  audio: string;
  subtitle: string;
  quality?: string;
}

export interface YouTubeMetadataConfig {
  readonly instanceUrl?: string;
  readonly pipedApiUrl?: string;
  readonly cookiesFromBrowser?: string;
  readonly cookiesFile?: string;
  readonly extractorArgs?: string;
  /** Proof of Origin (PO) token passed to yt-dlp to unlock DASH streams. */
  readonly poToken?: string;
  /** Comma-separated SponsorBlock categories passed to yt-dlp on download and used for native streaming skips (e.g. sponsor,intro). */
  readonly sponsorblockRemove?: string;
  /** Play YouTube audio without opening video decode (music, podcasts). */
  readonly audioOnly?: boolean;
  /** Opt-in DeArrow crowdsourced titles on YouTube search results. */
  readonly dearrow?: boolean;
}

/** One Stremio addon the user added. */
export interface StremioAddonConfigEntry {
  /**
   * The addon's `https://…/manifest.json` address. Treat it as a secret: a
   * configured addon carries the user's own settings, and sometimes an account
   * token, in the path. Show the host; never log or export the whole value.
   */
  readonly url: string;
  /** The addon's own name, recorded from its manifest. Display only. */
  readonly name?: string;
}

export interface KitsuneConfig {
  defaultMode: "series" | "anime" | "youtube";
  provider: string;
  animeProvider: string;
  youtubeProvider: string;
  providerPriority: readonly string[];
  animeProviderPriority: readonly string[];
  youtubeProviderPriority: readonly string[];
  /**
   * Provider ids the user switched off. Order-only everywhere else: priority
   * lists sort, this list filters. Empty by default. Disabling an entire lane
   * leaves it empty until the user explicitly re-enables a provider.
   */
  disabledProviders: readonly string[];
  /**
   * Stremio addons the user added, as movie and series sources. Empty by
   * default and never shipped with an entry: Kunai bundles no addon. Each one
   * becomes a provider whose id is derived from its URL, so it is ordered and
   * switched off through `providerPriority` and `disabledProviders` like any
   * other. Read once at startup; a removal is honoured immediately.
   */
  stremioAddons: readonly StremioAddonConfigEntry[];
  /**
   * Experimental Stremio addons opt-in. Strict `true` is the only on value —
   * anything else is off. Alone it changes nothing: addon provider modules are
   * installed only while this is `true` AND `stremioAddonsRiskAcknowledgedAt`
   * holds a valid ISO timestamp. Disabling stops addon requests at the next
   * resolve; the installed list and the acknowledgement are kept so a
   * re-enable does not re-ask consent.
   */
  experimentalStremioAddons: boolean;
  /**
   * ISO-8601 instant (the `new Date().toISOString()` shape) at which the user
   * acknowledged the Stremio addon risk warning. Empty means never
   * acknowledged; a non-ISO or otherwise invalid value normalizes to empty,
   * which is also off.
   */
  stremioAddonsRiskAcknowledgedAt: string;
  /**
   * Which revision of the shipped provider defaults this config has been
   * reconciled against. The whole merged config is written on every save, so an
   * old default sits on disk looking exactly like a choice; bumping this when a
   * lane default changes lets load migrate that inherited value once, and then
   * never again — so a user who picks the old provider back keeps it.
   *
   * Absent means "saved before revisions existed". 1 = anime lane moved from
   * AniDB to Miruro (2026-09-11). 2 = unused intermediate revision.
   * 3 = anime lane moved to HiAnime, Miruro second, KickAssAnime and AnimeGG
   * behind it (2026-09-30). 6 = AniDB retired from production and dropped from
   * shipped anime defaults (2026-10-24). A bump needs the previous default added
   * to `INHERITED_ANIME_DEFAULTS` in ConfigServiceImpl, or it migrates nobody.
   */
  providerDefaultsRevision?: number;
  youtubeLanguageProfile: MediaLanguageProfile;
  youtubeMetadata: YouTubeMetadataConfig;
  /**
   * User-owned Wyzie API key for the external subtitle search
   * (https://store.wyzie.io/redeem). Empty by default and never shipped with a
   * value: the free tier is per-key rate limited, so a shared credential would
   * throttle everyone at once, and the key belongs to whoever redeemed it. With
   * no key the external lookup is skipped and only provider subtitles are used.
   */
  wyzieApiKey: string;
  /**
   * The user's own TMDB credential: a v3 API key or a v4 read access token.
   * Empty uses Kunai's release key, then keyless mirrors.
   */
  tmdbApiKey: string;
  animeLanguageProfile: MediaLanguageProfile;
  seriesLanguageProfile: MediaLanguageProfile;
  movieLanguageProfile: MediaLanguageProfile;
  animeTitlePreference: "english" | "romaji" | "native" | "provider";
  showMemory: boolean;
  autoNext: boolean;
  autoplayRecommendations: boolean;
  favoriteSources: readonly string[];
  resumeStartChoicePrompt: boolean;
  discoverShowOnStartup: boolean;
  discoverMode: DiscoverMode;
  discoverItemLimit: number;
  recommendationRailEnabled: boolean;
  showWatchTimeStats: boolean;
  lastCalendarVisitAt: number;
  minimalMode: boolean;
  zenMode: boolean;
  /**
   * Plain / screen-reader mode: disables animations, decorative glyphs, box
   * borders, and image art, renders linear single-column output, and announces
   * state and selection in explicit words. Overridable per run with `--plain`
   * or `KUNAI_PLAIN=1`.
   */
  plainMode: boolean;
  powerSaverMode: boolean;
  skipRecap: boolean;
  /** Next goes past episodes MyAnimeList lists as filler. */
  skipFillerEpisodes: boolean;
  /** The same for whole recap episodes; `skipRecap` is the part inside an episode. */
  skipRecapEpisodes: boolean;
  skipIntro: boolean;
  skipPreview: boolean;
  skipCredits: boolean;
  footerHints: "detailed" | "minimal";
  /**
   * Kanna, the companion fox, on empty/error surfaces and the exit screen.
   * "auto" resolves from env and terminal capability; "off" hides her until
   * `/pet` or this setting brings her back. `KUNAI_PET=off` still wins — an
   * automation off cannot be overridden from inside the app.
   */
  companionPet: "auto" | "off";
  /**
   * Shell theme id from `@kunai/design`'s `THEMES` registry (e.g.
   * `"ember-dusk"`, `"nord"`). A string, not a union: `@kunai/config` may not
   * depend on `@kunai/design` (boundary allowlist), so the registry validates
   * at apply time and an unrecognized value falls back to the brand default.
   */
  theme: string;
  quitNearEndBehavior: QuitNearEndBehavior;
  continueSourcePreference: ContinueSourcePreference;
  prePlayConfirm: PrePlayConfirmMode;
  quitNearEndThresholdMode: QuitNearEndThresholdMode;
  mpvKunaiScriptPath: string;
  mpvKunaiScriptOpts: Record<string, string>;
  mpvInProcessStreamReconnect: boolean;
  mpvInProcessStreamReconnectMaxAttempts: number;
  presenceProvider: PresenceProvider;
  presencePrivacy: PresencePrivacy;
  presenceDiscordClientId: string;
  presenceDiscordOpenUrl: string;
  watchTogether: WatchTogetherConfig;
  videasySessionToken: string;
  providerRelay: ProviderRelayConfig;
  videasySessionExpiresAt: number;
  downloadsEnabled: boolean;
  offlineMode: boolean;
  maxConcurrentDownloads: number;
  defaultDownloadQuality: string;
  autoCleanupWatched: boolean;
  recoveryMode: RecoveryMode;
  startupPriority: StartupPriority;
  /**
   * How provider metadata hostnames resolve. `doh` asks DNS-over-HTTPS
   * (Cloudflare, falling back to system DNS when unreachable); `system` uses
   * the OS resolver only. Media hosts always use system DNS, like the player.
   */
  providerDns: "doh" | "system";
  /** Fetch signed source fixes between releases. Off: only when asked. */
  sourceUpdates: boolean;
  hdrMode: HdrMode;
  /** Trailers play inside the details page where the terminal can draw them. */
  inlineTrailers: boolean;
  /**
   * Managed mpv hardware decoding. `mpv-default` emits no Kunai `--hwdec`
   * override, so mpv.conf and mpv's own default remain authoritative. `auto` is
   * an explicit opt-in that uses the cached probe as a yes/no gate and then
   * asks mpv for `auto-safe`; `off` force-disables hardware decoding.
   */
  mpvHwdec: MpvHwdecMode;
  /** Correct sustained mpv A/V drift with a bounded same-position resync seek. */
  mpvAvsyncRecovery: boolean;
  /** `--player` wins; this is the choice when the flag is absent. */
  player: PlayerPreference;
  offlineArtworkCacheEnabled: boolean;
  offlineFreeSpaceReserveBytes: number;
  offlineUnknownEpisodeEstimateBytes: number;
  offlineDefaultRunwayTarget: number;
  autoCleanupGraceDays: number;
  protectedDownloadJobIds: readonly string[];
  downloadPath: string;
  /**
   * Whether the one-line contextual shortcut hints may appear at all. Disabling
   * is the way out of the feature entirely — the seen set is kept so turning
   * tips back on does not re-teach what was already shown.
   */
  tipsEnabled: boolean;
  /** The opening, petting Kanna, and a finished download. Nothing else makes a sound. */
  sounds: boolean;
  /** What is playing as the name of the tab, and its progress in the tab or taskbar. */
  terminalStatus: boolean;
  /** The opening plays by itself once. `/welcome` plays it again. */
  openingSeen: boolean;
  /**
   * Ids of every contextual tip that has already rendered. A tip is once-ever:
   * once its id lands here it never displays again, including across restarts.
   */
  seenTips: readonly string[];
  /** Optional usage ping. Fresh installs are off until explicitly enabled. */
  analytics: AnalyticsPreference;
  /** Whether the one-time recommendation notice for an existing install was shown. */
  analyticsNoticeShown: boolean;
  /** Random UUID install id. Present if and only if `analytics === "enabled"`. */
  installId: string;
  /**
   * `YYYY-MM` analytics was enabled in, sent so the ingest can count new
   * installs per month. Like `installId`, present only while enabled: the
   * enable keystroke writes it, disable and rotation clear it.
   */
  analyticsCohort: string;
  /** Last successful cadence mark for the daily analytics ping (epoch ms). */
  lastAnalyticsPingAt: number;
  /**
   * Earliest epoch ms at which a failed analytics send may be retried.
   * `0` means no retry is pending. Set instead of `lastAnalyticsPingAt` when a
   * send fails, so the next CLI launch retries rather than losing the day.
   */
  analyticsRetryAfter: number;
  /** Optional operator-configured analytics ingest URL. Empty disables sending. */
  analyticsEndpoint: string;
  /** Also show notices on the desktop. Off until someone turns it on. */
  desktopNotifications: boolean;
  updateChecksEnabled: boolean;
  autoApplyBinaryUpdates: boolean;
  updateCheckIntervalDays: number;
  updateSnoozedUntil: number;
  lastUpdateCheckAt: number;
  lastUpdateCheckFailedAt: number;
  lastKnownLatestVersion: string;
  sync: {
    /**
     * A timed pause across every tracker, distinct from turning one off.
     *
     * `enabled: false` means "never"; this means "not right now". Work keeps
     * queueing while paused and is delivered on resume, so pausing never costs
     * the user an episode. ISO-8601, or null/absent when not paused.
     */
    pausedUntil?: string | null;
    anilist: { enabled: boolean; trackWatched: boolean; syncList: boolean };
    tmdb: { enabled: boolean; trackWatched: boolean; syncList: boolean };
  };
  lastWeeklyDigestShownAt?: string | null;
  lastStreakMilestoneDays?: number;
  tuningOverrides?: ConfigTuningOverrides;
  titleProviderPreferences: Record<string, string>;
}
