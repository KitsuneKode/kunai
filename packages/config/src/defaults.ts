import { DEFAULT_STARTUP_PRIORITY } from "@kunai/types";

import type { KitsuneConfig } from "./types";

export const DEFAULT_OFFLINE_FREE_SPACE_RESERVE_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES = 768 * 1024 * 1024;
export const DEFAULT_OFFLINE_RUNWAY_TARGET = 2;

/**
 * Ceiling on same-url mpv reloads per playback cycle — and, at 1, also the
 * shipped default.
 *
 * A dead stream answers a reload exactly as fast as a live one, so a budget
 * above 1 buys a retry loop against a URL that is not coming back rather than
 * recovery. One attempt covers the case worth covering: a transient network
 * read that a single reload resolves.
 *
 * This is the only place the number lives. `ConfigServiceImpl` clamps persisted
 * values to it, `PersistentMpvSession.create` clamps a raw config to it, and
 * `.docs/mpv-in-process-reconnect.md` documents it — those three disagreed
 * (1 / 3 / 12) until they were made to read from here.
 */
export const MPV_IN_PROCESS_RECONNECT_MAX_ATTEMPTS = 1;

/**
 * yt-dlp player clients Kunai asks for by default.
 *
 * This mirrors yt-dlp's own unauthenticated default (`_DEFAULT_CLIENTS` in
 * `yt_dlp/extractor/youtube/_video.py`), and the order is the whole point.
 * `visionos` is the only client with no GVS PO-token policy, so its formats are
 * always usable; `web` declares `required=True` for HTTPS and DASH, and yt-dlp
 * *skips* formats whose PO token is missing rather than trying them. Kunai turns
 * each client into its own failover lane, so leading with a token-gated client
 * spends a whole lane on formats that were never going to be offered.
 *
 * This is a default, not a pin — Settings › Sources › YouTube › extractor args overrides it,
 * and it should be revisited whenever yt-dlp's own client order changes.
 */
export const DEFAULT_YOUTUBE_EXTRACTOR_ARGS = "youtube:player_client=visionos,web";

export const DEFAULT_CONFIG: KitsuneConfig = {
  defaultMode: "series",
  // Revision 23 orders both lanes by whether a source's video server sends faster
  // than the picture plays, measured on 2026-12-26 from one line in India. Opening is
  // not enough: a server slower than the film plays as a picture that keeps stopping.
  // VidRock kept up on 6 of 6 titles. Movy, the default before it, sent 114 to 396 kB/s.
  provider: "vidrock",
  // HiAnime leads the anime lane. AniDB was removed from the production roster
  // when anidb.app began redirecting to an unrelated site (HTTP 302 to
  // anilab.so, 2026-10-24); ani-cli had already moved to HiAnime (c99221d).
  // The package remains for fixtures and historic ids — not live resolve.
  // Revision 16 moves the lane default to AniLight. HiAnime is the richer
  // residential provider but now Cloudflare-blocks datacenter egress
  // structurally (the 2026-12-17 release signoff failed its anime lane from
  // GitHub runners twice while passing every lane residentially), and users
  // behind filtered networks — VPNs, corporate egress, some ISPs — share that
  // vantage shape. AniLight resolved and probed from every vantage in the
  // same sweeps with full sub+dub coverage. HiAnime stays first fallback, so
  // networks that reach it keep its depth.
  // Revision 23 moves the lane to AniZone, which kept up on 4 of 5 titles with sound
  // and subtitles in several languages. AniLight still answers from every network,
  // but its server sent 38 to 127 kB/s on 4 of 5 titles.
  animeProvider: "anizone",
  youtubeProvider: "youtube",
  // `createProviderPrioritySnapshot` prepends `provider` to this array, so it
  // holds the *rest* of the order, not the lane default. Titles whose server kept
  // up on 2026-12-26: Cineruv 6 of 6, Kaizoku Films 3 of 4, iMovies 2 of 2, PunkFlix
  // 2 of 6. VidLink's key service refused half of the requests.
  providerPriority: [
    "cineruv",
    "kaizoku-films",
    "imovies",
    "punkflix",
    "movy",
    "vidlink",
    "rivestream",
    "modiplay",
  ],
  // Ordering, not an allowlist: every registered anime module stays reachable.
  // `createProviderPrioritySnapshot` prepends `animeProvider`, so this array
  // holds the *rest* of the order and must not repeat the lane default.
  // Titles whose server kept up on 2026-12-26: AnimeGG 5 of 5 (found in 5 to 6 s, some
  // titles only in 360p), Anidap 4 of 4 (found in 8 to 20 s), HiAnime 4 of 5, Kaizoku
  // 2 of 4, KOIanime 3 of 5, KickAssAnime 2 of 3 (found in 10 to 22 s). The last two played
  // nothing (CAPTCHA, unreachable) and stay because they can answer from other networks.
  animeProviderPriority: [
    "animegg",
    "anidap",
    "hianime",
    "kaizoku",
    "koianime",
    "kickassanime",
    "anilight",
    "piratexplay",
    "allanime",
    "miruro",
  ],
  // Bump alongside any lane-default change above; see `providerDefaultsRevision`.
  // Revision 3 leads with VidLink + HiAnime and covers both lanes.
  // Revision 4 reorders dead/degraded tails: Movy is named before Videasy in
  // the series lane and AllAnime precedes AniDB in the anime lane.
  // Revision 5 demoted Miruro and AniDB behind AllAnime while both stayed live.
  // Revision 6 retires AniDB from production and drops it from shipped defaults.
  // Revision 7 moves AnimeGG ahead of blocked fallbacks and puts AllManga last.
  // Revision 8 puts the fallbacks that work first: Movy, then KickAssAnime.
  // Revision 9 appends VidBolt, AniLight, and Anidap as tail fallbacks.
  // Revision 10 appends FileSuN to the series tail; the anime lane is unchanged.
  // Revision 11 appends AnimeParadise to the anime tail; the series lane is unchanged.
  // Revision 12 moves AllManga to the end of the anime fallback order.
  // Revision 15 retires Videasy from production and drops it from shipped defaults.
  // Revision 16 moves the anime lane default to AniLight (see above), leads
  // the fallback tail with HiAnime, re-promotes KickAssAnime behind it after
  // the redirect-rotation fix, and demotes captcha-gated AllAnime and
  // blackholed Miruro to the tail.
  // Revision 17 registers AniZone as the first anime fallback behind AniLight
  // and orders the remaining anime lane from live segment-probe results.
  // Revision 18 retires MoanaTV, which sends other apps a notice instead of
  // the film, and puts Rivestream and Movy first behind VidLink.
  // Revision 19 leads with Movy, adds Cineruv and ModiPlay, and retires FileSuN
  // (its operator asks apps to stay away), VidBolt, AnimeOnsen and AnimeParadise.
  // Revision 20 adds PunkFlix, Kaizoku Films and Kaizoku.
  // Revision 21 adds PirateXPlay to the anime lane.
  // Revision 22 adds iMovies and KOIanime behind the sources that start sooner or play more.
  // Revision 23 puts the sources first whose servers keep up with the picture.
  providerDefaultsRevision: 23,
  disabledProviders: [],
  stremioAddons: [],
  experimentalStremioAddons: false,
  stremioAddonsRiskAcknowledgedAt: "",
  youtubeProviderPriority: ["youtube"],
  youtubeLanguageProfile: { audio: "original", subtitle: "en", quality: "1080p" },
  youtubeMetadata: { extractorArgs: DEFAULT_YOUTUBE_EXTRACTOR_ARGS },
  wyzieApiKey: "",
  tmdbApiKey: "",
  animeLanguageProfile: { audio: "original", subtitle: "en", quality: "best" },
  seriesLanguageProfile: { audio: "original", subtitle: "none", quality: "best" },
  movieLanguageProfile: { audio: "original", subtitle: "en", quality: "best" },
  animeTitlePreference: "english",
  showMemory: false,
  autoNext: true,
  autoplayRecommendations: true,
  favoriteSources: [],
  resumeStartChoicePrompt: true,
  skipRecap: false,
  skipFillerEpisodes: false,
  skipRecapEpisodes: false,
  skipIntro: true,
  skipPreview: false,
  skipCredits: true,
  footerHints: "detailed",
  companionPet: "auto",
  // `DEFAULT_THEME_NAME` in `@kunai/design`, duplicated as a literal: config
  // cannot import design (boundary allowlist).
  theme: "sumi-sakura",
  quitNearEndBehavior: "continue",
  continueSourcePreference: "auto",
  prePlayConfirm: "off",
  quitNearEndThresholdMode: "credits-or-90-percent",
  mpvKunaiScriptPath: "",
  mpvKunaiScriptOpts: {},
  mpvInProcessStreamReconnect: true,
  mpvInProcessStreamReconnectMaxAttempts: MPV_IN_PROCESS_RECONNECT_MAX_ATTEMPTS,
  discoverShowOnStartup: false,
  discoverMode: "auto",
  discoverItemLimit: 24,
  recommendationRailEnabled: true,
  showWatchTimeStats: true,
  lastCalendarVisitAt: 0,
  minimalMode: false,
  zenMode: false,
  plainMode: false,
  powerSaverMode: false,
  presenceProvider: "off",
  presencePrivacy: "full",
  presenceDiscordClientId: "",
  presenceDiscordOpenUrl: "",
  watchTogether: { name: "Guest", server: "", wait: true, hideTitle: false },
  videasySessionToken: "",
  providerRelay: {
    enabled: true,
    baseUrl: "",
    token: "",
    fallbackToDirect: true,
    providers: {},
  },
  videasySessionExpiresAt: 0,
  downloadsEnabled: false,
  offlineMode: false,
  maxConcurrentDownloads: 3,
  defaultDownloadQuality: "best",
  autoCleanupWatched: false,
  recoveryMode: "guided",
  startupPriority: DEFAULT_STARTUP_PRIORITY,
  providerDns: "doh",
  sourceUpdates: true,
  hdrMode: "auto",
  inlineTrailers: true,
  mpvHwdec: "mpv-default",
  mpvAvsyncRecovery: true,
  player: "auto",
  offlineArtworkCacheEnabled: true,
  offlineFreeSpaceReserveBytes: DEFAULT_OFFLINE_FREE_SPACE_RESERVE_BYTES,
  offlineUnknownEpisodeEstimateBytes: DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
  offlineDefaultRunwayTarget: DEFAULT_OFFLINE_RUNWAY_TARGET,
  autoCleanupGraceDays: 7,
  protectedDownloadJobIds: [],
  downloadPath: "",
  tipsEnabled: true,
  sounds: true,
  terminalStatus: true,
  openingSeen: false,
  seenTips: [],
  analytics: "unset",
  analyticsNoticeShown: false,
  installId: "",
  analyticsCohort: "",
  lastAnalyticsPingAt: 0,
  analyticsRetryAfter: 0,
  analyticsEndpoint: "",
  desktopNotifications: false,
  updateChecksEnabled: true,
  autoApplyBinaryUpdates: true,
  updateCheckIntervalDays: 7,
  updateSnoozedUntil: 0,
  lastUpdateCheckAt: 0,
  lastUpdateCheckFailedAt: 0,
  lastKnownLatestVersion: "",
  sync: {
    pausedUntil: null,
    anilist: { enabled: false, trackWatched: false, syncList: false },
    tmdb: { enabled: false, trackWatched: false, syncList: false },
  },
  lastWeeklyDigestShownAt: null,
  tuningOverrides: {},
  titleProviderPreferences: {},
};
