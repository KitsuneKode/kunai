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
  // Series automatic lane: VidLink leads. Videasy is retired from the
  // production roster after its operator shutdown and repeated zero-evidence
  // live audits; the module remains only for fixtures and historical ids.
  provider: "vidlink",
  // HiAnime leads the anime lane. AniDB was removed from the production roster
  // when anidb.app began redirecting to an unrelated site (HTTP 302 to
  // anilab.so, 2026-10-24); ani-cli had already moved to HiAnime (c99221d).
  // The package remains for fixtures and historic ids — not live resolve.
  animeProvider: "hianime",
  youtubeProvider: "youtube",
  // `createProviderPrioritySnapshot` prepends `provider` to this array, so it
  // holds the *rest* of the order — not the lane default. Movy and Rivestream
  // remain the first fallbacks until repeated latency evidence says otherwise;
  // both have real mpv decode evidence. VidBolt follows them because it also
  // decoded successfully and exposes richer server/subtitle inventory.
  // Videasy no longer appears here: revision 13 retired it rather than keeping
  // a dead upstream in automatic fallback.
  // Revision 8 (2026-11-26 live runs, two each): Movy resolved and streamed;
  // Rivestream timed out and VidRock's streams answered 502 every time, so Movy
  // now follows VidLink and the failing pair sits behind it. Revision 9 appends
  // VidBolt at the end until future live sweeps earn promotion.
  // Revision 10 appends FileSuN (verified on the 2026-11-27 intake: direct
  // *.vmpx.online HLS behind Atlantic's public lookup) as another tail
  // fallback until future live sweeps earn promotion. Revision 13 retires
  // Videasy from production. Revision 14 promotes playback-proven VidBolt
  // ahead of the evidence-free tail and moves VidRock last: its API resolves,
  // but its CDN streams answered refused/502 and mpv exited before decoding on
  // 2026-11-30. Movy/Rivestream/VidBolt are all playback-proven, so their
  // relative order should be revisited only after repeated latency evidence.
  providerPriority: ["movy", "rivestream", "vidbolt", "filesun", "vidrock"],
  // Ordering, not an allowlist: every registered anime module stays reachable.
  // `createProviderPrioritySnapshot` prepends `animeProvider`, so this array
  // holds the *rest* of the order and must not repeat the lane default.
  // On 2026-11-23 HiAnime fit the default attempt budget. AnimeGG was the
  // only fallback to resolve, in 21.9s. KickAssAnime and Miruro refused the
  // runner's requests, and AllManga's stream bootstrap was stale.
  // Revision 8: KickAssAnime resolved and streamed on every 2026-11-26 run and
  // AnimeGG on one of two; Miruro (404) and AllManga (#724) stay behind them.
  // Revision 9 appends AniLight and Anidap at the end until future live sweeps
  // earn promotion.
  // Revision 11 appends AnimeParadise (verified on the 2026-11-27 intake:
  // direct stream.animeparadise.moe HLS behind its own AniList-mapped catalog)
  // as another tail fallback until future live sweeps earn promotion.
  // Revision 12 moves AllManga last. On 2026-11-28 the pinned build-193
  // profile still bootstrapped, and the catalog still loaded, but stream
  // resolution stopped at a CAPTCHA before any probed stream. Revision 14
  // promotes the three fallbacks that passed the 2026-11-30 full-matrix
  // reachability sweep ahead of AnimeGG and Miruro. AnimeGG later passed mpv
  // decode too, so its placement is about capability depth rather than absence
  // of evidence; Miruro still has no positive playback evidence.
  animeProviderPriority: [
    "kickassanime",
    "anilight",
    "anidap",
    "animeparadise",
    "animegg",
    "miruro",
    "allanime",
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
  // Revision 13 retires Videasy from production; the anime lane is unchanged.
  // Revision 14 promotes the three playback-proven AniLight/Anidap/AnimeParadise
  // fallbacks ahead of AnimeGG and Miruro. AnimeGG later passed mpv decode too;
  // it stays behind those richer subtitle/multi-source lanes rather than because
  // it is evidence-free.
  providerDefaultsRevision: 14,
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
  skipIntro: true,
  skipPreview: false,
  skipCredits: true,
  footerHints: "detailed",
  companionPet: "auto",
  // `DEFAULT_THEME_NAME` in `@kunai/design`, duplicated as a literal: config
  // cannot import design (boundary allowlist). Ember Dusk stays the default.
  theme: "ember-dusk",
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
  videasySessionToken: "",
  providerRelay: {
    enabled: true,
    baseUrl: "",
    token: "",
    fallbackToDirect: true,
    providers: {},
  },
  videasySessionExpiresAt: 0,
  videasyAppId: "bc-frontend",
  downloadsEnabled: false,
  offlineMode: false,
  maxConcurrentDownloads: 3,
  defaultDownloadQuality: "best",
  autoCleanupWatched: false,
  recoveryMode: "guided",
  startupPriority: DEFAULT_STARTUP_PRIORITY,
  providerDns: "doh",
  hdrMode: "auto",
  mpvHwdec: "mpv-default",
  mpvAvsyncRecovery: true,
  player: "auto",
  offlineArtworkCacheEnabled: true,
  offlineFreeSpaceReserveBytes: DEFAULT_OFFLINE_FREE_SPACE_RESERVE_BYTES,
  offlineUnknownEpisodeEstimateBytes: DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
  offlineDefaultRunwayTarget: DEFAULT_OFFLINE_RUNWAY_TARGET,
  autoCleanupGraceDays: 7,
  protectedDownloadJobIds: [],
  onboardingVersion: 0,
  downloadPath: "",
  downloadOnboardingDismissed: false,
  playbackKeysSessionsSeen: 0,
  tipsEnabled: true,
  seenTips: [],
  analytics: "unset",
  analyticsNoticeShown: false,
  installId: "",
  analyticsCohort: "",
  lastAnalyticsPingAt: 0,
  analyticsRetryAfter: 0,
  analyticsEndpoint: "",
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
