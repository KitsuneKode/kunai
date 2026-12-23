import { isLocalPlaybackStream } from "@/domain/playback/local-playback-stream";
import { getModeSwitchTarget } from "@/domain/session/mode-target";
import { applyOfflineCommandAvailability } from "@/domain/session/offline-command-availability";

import { rankFuzzyMatches } from "./fuzzy-match";
import { isPlaybackSessionActive, type SessionState } from "./SessionState";

export type AppCommandId =
  | "setup"
  | "search"
  | "filters"
  | "trending"
  | "recommendation"
  | "calendar"
  | "anime-calendar"
  | "series-calendar"
  | "random"
  | "surprise"
  | "settings"
  | "theme"
  | "providers"
  | "presence"
  | "analytics"
  | "analytics-show"
  | "notifications"
  | "toggle-mode"
  | "series-mode"
  | "anime-mode"
  | "youtube-mode"
  | "quit"
  | "provider"
  | "history"
  | "details"
  | "diagnostics"
  | "docs"
  | "help"
  | "guide"
  | "about"
  | "update"
  | "image-pane"
  | "pet"
  | "call-kanna"
  | "toggle-autoplay"
  | "toggle-autoskip"
  | "stop-after-current"
  | "replay"
  | "recover"
  | "recompute"
  | "fallback"
  | "source"
  | "quality"
  | "audio"
  | "subtitle"
  | "memory"
  | "mark-anime"
  | "mark-series"
  | "share"
  | "share-qr"
  | "watch"
  | "bookmark"
  | "favorite"
  | "follow"
  | "unfollow"
  | "mute"
  | "mark-watched"
  | "mark-unwatched"
  | "mark-season-watched"
  | "mark-up-to-episode"
  | "pick-episode"
  | "next"
  | "previous"
  | "next-season"
  | "clear-cache"
  | "reset-provider-health"
  | "clear-history"
  | "export-diagnostics"
  | "report-issue"
  | "download"
  | "downloads"
  | "library"
  | "watchlist"
  | "favorites"
  | "playlists"
  | "up-next"
  | "playlist-add"
  | "queue-season"
  | "stats"
  | "sync"
  | "sync-connect-anilist"
  | "sync-connect-tmdb"
  | "sync-disconnect"
  | "continue"
  | "play-local"
  | "watch-online"
  | "menu";

export type AppCommand = {
  readonly id: AppCommandId;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly description: string;
};

export type ResolvedAppCommand = AppCommand & {
  readonly enabled: boolean;
  readonly reason?: string;
};

export const COMMAND_CONTEXTS = {
  rootOverlay: [
    "continue",
    "watch",
    "watchlist",
    "playlists",
    "up-next",
    "stats",
    "library",
    "downloads",
    "notifications",
    "calendar",
    "history",
    "clear-history",
    // Title-scoped queue mutations belong beside the queue view: they show
    // their "select a title/episode first" reason when nothing is selected,
    // which is better discovery than not listing them at all.
    "playlist-add",
    "queue-season",
    "setup",
    "settings",
    "theme",
    "image-pane",
    "pet",
    "call-kanna",
    "sync",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "docs",
    "help",
    "guide",
    "about",
    "update",
  ],
  activePlayback: [
    "recover",
    "recompute",
    "fallback",
    "play-local",
    "watch-online",
    "source",
    "quality",
    "audio",
    "subtitle",
    "memory",
    "mark-anime",
    "mark-series",
    "share",
    "share-qr",
    "bookmark",
    "follow",
    "unfollow",
    "mute",
    "mark-watched",
    "mark-unwatched",
    "mark-season-watched",
    "mark-up-to-episode",
    "pick-episode",
    "download",
    // Reachable from browse, rootOverlay, and postPlayback but not here, so the
    // queue could not be seen or edited during the one activity that consumes
    // it. `openRootQueueSelection` already handles being opened over playback.
    "up-next",
    "playlist-add",
    "queue-season",
    "next",
    "previous",
    "toggle-autoplay",
    "toggle-autoskip",
    "stop-after-current",
    "downloads",
    "library",
    "notifications",
    "calendar",
    "history",
    "stats",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "clear-cache",
    "reset-provider-health",
    "docs",
    "settings",
    "theme",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "setup",
    "help",
    "guide",
    "menu",
    "about",
    "update",
    "quit",
  ],
  postPlayback: [
    "next",
    "replay",
    "mark-anime",
    "mark-series",
    "share",
    "share-qr",
    "bookmark",
    "follow",
    "unfollow",
    "mute",
    "mark-watched",
    "mark-unwatched",
    "mark-season-watched",
    "mark-up-to-episode",
    "pick-episode",
    "download",
    "library",
    "downloads",
    "notifications",
    "watchlist",
    "playlists",
    "up-next",
    "playlist-add",
    "queue-season",
    "stats",
    "recommendation",
    "calendar",
    "anime-calendar",
    "series-calendar",
    "search",
    "history",
    "recover",
    "recompute",
    "fallback",
    "source",
    "quality",
    "audio",
    "subtitle",
    "toggle-autoplay",
    "toggle-autoskip",
    "stop-after-current",
    "previous",
    "next-season",
    "provider",
    "toggle-mode",
    "series-mode",
    "anime-mode",
    "youtube-mode",
    "sync",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "clear-cache",
    "reset-provider-health",
    "docs",
    "settings",
    "theme",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "setup",
    "help",
    "guide",
    "menu",
    "about",
    "update",
    "quit",
  ],
  /**
   * Commands offered while a modal picker owns the screen.
   *
   * A picker is a question the shell is waiting on, so the set is limited to
   * overlays that open, inform, and return. Anything that starts playback or
   * moves to another catalog surface would strand that question with no way
   * back to it.
   *
   * Kept here rather than inline at the call sites: the two picker surfaces
   * previously carried their own hand-written arrays, which drifted apart and
   * left `/analytics` and `/presence` answering "no matching commands" on a
   * screen where the footer still advertised `[/] commands`.
   */
  modalPicker: [
    "settings",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "notifications",
    "history",
    "stats",
    "library",
    "downloads",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "docs",
    "help",
    "guide",
    "about",
    "quit",
  ],
} as const satisfies Record<string, readonly AppCommandId[]>;

export type CommandContextId = keyof typeof COMMAND_CONTEXTS;

export type AppCommandGroup = "Core" | "Playback" | "Attention" | "Advanced" | "Experimental";

export const COMMANDS: readonly AppCommand[] = [
  {
    id: "setup",
    label: "This Computer",
    aliases: ["setup", "onboarding", "wizard"],
    description: "Check for mpv, yt-dlp and the rest",
  },
  {
    id: "download",
    label: "Download",
    aliases: ["download", "save"],
    description: "Save this title to watch offline",
  },
  {
    id: "downloads",
    label: "Downloads",
    aliases: ["downloads", "download-jobs", "jobs"],
    description: "See what is downloading, waiting or failed",
  },
  {
    id: "library",
    label: "Library",
    aliases: ["library", "offline", "offline-library", "my-downloads"],
    description: "What you have downloaded",
  },
  {
    id: "search",
    label: "Search",
    aliases: ["search", "find"],
    description: "Start a new search",
  },
  {
    id: "filters",
    label: "Filters",
    aliases: ["filters", "advanced-search", "filter"],
    description: "Narrow a search by year, genre, rating and more",
  },
  {
    id: "trending",
    label: "Trending",
    aliases: ["trending", "popular"],
    description: "What is popular now",
  },
  {
    id: "recommendation",
    label: "Recommendations",
    aliases: ["recommendation", "recommendations", "recs", "suggest", "discover"],
    description: "Suggestions based on what you watch",
  },
  {
    id: "calendar",
    label: "Calendar",
    aliases: ["calendar", "schedule", "airing", "today", "releases"],
    description: "New episodes, day by day",
  },
  {
    id: "anime-calendar",
    label: "Anime Calendar",
    aliases: ["anime-calendar", "anime-schedule", "anime-airing"],
    description: "New anime episodes, day by day",
  },
  {
    id: "series-calendar",
    label: "Series Calendar",
    aliases: ["series-calendar", "tv-calendar", "series-schedule"],
    description: "New series episodes, day by day",
  },
  {
    id: "random",
    label: "Random Picks",
    aliases: ["random", "roulette", "spin", "pick-for-me"],
    description: "A handful of random titles",
  },
  {
    id: "surprise",
    label: "Surprise Me",
    aliases: ["surprise", "surprise-me", "recommend-me"],
    description: "One random title",
  },
  {
    id: "settings",
    label: "Settings",
    aliases: ["settings", "config", "prefs"],
    description: "Change how Kunai works",
  },
  {
    id: "theme",
    label: "Theme",
    aliases: ["theme", "appearance", "colors", "colour"],
    description: "Change the colors",
  },
  {
    id: "providers",
    label: "Source Settings",
    aliases: ["providers", "provider-settings", "default-provider"],
    description: "Choose which sources Kunai tries, and in what order",
  },
  {
    id: "presence",
    label: "Discord Presence",
    aliases: ["presence", "discord", "rpc", "rich-presence"],
    description: "Show what you watch on Discord",
  },
  {
    id: "analytics",
    label: "Analytics",
    aliases: ["analytics", "telemetry"],
    description: "See or change the anonymous daily message",
  },
  {
    id: "analytics-show",
    label: "Analytics Message",
    aliases: ["analytics show", "analytics-show", "telemetry show", "telemetry-show"],
    description: "See exactly what would be sent",
  },
  {
    id: "notifications",
    label: "Notifications",
    aliases: ["notifications", "inbox", "alerts"],
    description: "New episodes, updates and unfinished queues",
  },
  {
    id: "toggle-mode",
    label: "Next Tab",
    aliases: ["mode", "toggle-mode"],
    description: "Go to the next tab: series & films, anime, YouTube",
  },
  {
    id: "series-mode",
    label: "Series & Films",
    aliases: ["series-mode", "series", "tv-mode"],
    description: "Search series and films",
  },
  {
    id: "anime-mode",
    label: "Anime",
    aliases: ["anime-mode", "anime"],
    description: "Search anime",
  },
  {
    id: "youtube-mode",
    label: "YouTube",
    aliases: ["youtube-mode", "youtube", "yt"],
    description: "Search YouTube",
  },
  {
    id: "quit",
    label: "Quit",
    aliases: ["quit", "exit", "q"],
    description: "Exit Kunai",
  },
  {
    // Browse/overlay: Providers hub. Playback palette: tracks provider section.
    id: "provider",
    label: "Switch Source",
    aliases: ["provider", "switch-provider"],
    description: "Use another source for now",
  },
  {
    id: "continue",
    label: "Continue Watching",
    aliases: ["continue", "c"],
    description: "Pick up something you started",
  },
  {
    id: "history",
    label: "History",
    aliases: ["history", "resume", "recent"],
    description: "What you have watched",
  },
  {
    id: "details",
    label: "Details",
    aliases: ["details", "detail", "overview", "info"],
    description: "Read about this title",
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    aliases: ["diagnostics", "logs", "debug"],
    description: "See what went wrong",
  },
  {
    id: "docs",
    label: "Docs",
    aliases: ["docs", "documentation", "manual"],
    description: "Read the guides on the website",
  },
  {
    id: "help",
    label: "Help",
    aliases: ["help", "shortcuts", "?"],
    description: "Show shortcuts and command help",
  },
  {
    id: "guide",
    label: "Guide",
    aliases: ["guide", "tour", "learn", "start-here", "features"],
    description: "Everything Kunai can do, by task",
  },
  {
    id: "menu",
    label: "Title Menu",
    aliases: ["menu", "title-control", "title-menu"],
    description: "Everything you can do with this title",
  },
  {
    id: "about",
    label: "About",
    aliases: ["about", "version"],
    description: "Version, and what this computer supports",
  },
  {
    id: "update",
    label: "Update",
    aliases: ["update", "upgrade", "check-update", "version-check"],
    description: "Check for a new version",
  },
  {
    id: "image-pane",
    label: "Image Pane",
    aliases: ["image", "preview", "poster"],
    description: "Show or hide the poster and details",
  },
  {
    id: "pet",
    label: "Companion",
    aliases: ["pet", "companion", "mascot", "fox"],
    description: "Show or hide Kanna, the fox who lives in Kunai",
  },
  {
    id: "call-kanna",
    label: "Call Kanna",
    aliases: ["kanna", "call", "here", "call-kanna"],
    description: "Bring Kanna over, or back if she is hidden",
  },
  {
    id: "toggle-autoplay",
    label: "Pause Autoplay",
    aliases: ["autoplay", "pause-autoplay", "resume-autoplay"],
    description: "Stop or restart playing episodes one after another",
  },
  {
    id: "toggle-autoskip",
    label: "Pause Autoskip",
    aliases: ["autoskip", "skip", "pause-autoskip", "resume-autoskip"],
    description: "Stop or restart skipping intros and credits",
  },
  {
    id: "stop-after-current",
    label: "Stop After Current",
    aliases: ["stop-after", "stop-after-current", "one-more", "finish-episode"],
    description: "Finish this episode, then stop",
  },
  {
    id: "replay",
    label: "Replay",
    aliases: ["replay", "restart"],
    description: "Start again from the beginning",
  },
  {
    id: "recover",
    label: "Recover Playback",
    aliases: ["recover", "fix", "repair", "retry-playback"],
    description: "Reload the stream and carry on",
  },
  {
    id: "recompute",
    label: "Refresh Streams",
    aliases: [
      "recompute",
      "refresh-sources",
      "force-refresh",
      "bypass-cache",
      "ignore-cache",
      "all-sources",
      "all-servers",
      "probe-sources",
    ],
    description: "Look for this episode’s streams again",
  },
  {
    id: "fallback",
    label: "Try Next Source",
    aliases: ["fallback", "try-next-provider", "next-provider", "f"],
    description: "Play this from another source",
  },
  {
    id: "play-local",
    label: "Play Downloaded Copy",
    aliases: ["play-local", "local", "offline-play", "play-offline"],
    description: "Play it from this computer",
  },
  {
    id: "watch-online",
    label: "Watch Online",
    aliases: ["watch-online", "online", "stream-online"],
    description: "Stream it instead of playing the download",
  },
  {
    id: "source",
    label: "Streams",
    aliases: ["source", "sources", "mirror", "server", "servers", "tracks"],
    description: "Pick another stream for this",
  },
  {
    id: "quality",
    label: "Quality",
    aliases: ["quality", "qualities", "variant"],
    description: "Change the quality",
  },
  {
    id: "audio",
    label: "Audio",
    aliases: ["audio", "dub", "language"],
    description: "Change the audio language",
  },
  {
    id: "subtitle",
    label: "Subtitles",
    aliases: ["subtitle", "subtitles", "subs", "captions", "cc"],
    description: "Change or turn off subtitles",
  },
  {
    id: "memory",
    label: "Memory",
    aliases: ["memory", "mem"],
    description: "Show how much memory Kunai uses",
  },
  {
    id: "mark-anime",
    label: "Mark as Anime",
    aliases: ["mark-anime", "set-anime", "is-anime"],
    description: "File this title under anime",
  },
  {
    id: "mark-series",
    label: "Mark as Series",
    aliases: ["mark-series", "set-series", "not-anime"],
    description: "File this title under series",
  },
  {
    id: "share",
    label: "Share This",
    aliases: ["share", "share-link", "share-code"],
    description: "Copy a link to this title",
  },
  {
    id: "share-qr",
    label: "Share This as QR",
    aliases: ["share --qr", "share-qr", "qr"],
    description: "Show a code to scan with a phone",
  },
  {
    id: "bookmark",
    label: "Save to Watchlist",
    aliases: ["bookmark", "bookmarks-add", "save-current", "watchlist-add"],
    description: "Save this title for later, or remove it",
  },
  {
    id: "favorite",
    label: "Favorite",
    aliases: ["favourite", "favorite", "unfavourite", "love"],
    description: "Add this title to favorites, or remove it",
  },
  {
    id: "follow",
    label: "Follow Releases",
    aliases: ["follow", "track", "track-releases"],
    description: "Hear about new episodes",
  },
  {
    id: "unfollow",
    label: "Unfollow Releases",
    aliases: ["unfollow", "untrack", "stop-following"],
    description: "Stop hearing about new episodes",
  },
  {
    id: "mute",
    label: "Mute Releases",
    aliases: ["mute", "mute-title", "mute-releases", "hide-releases"],
    description: "Hide this title’s notifications",
  },
  {
    id: "mark-watched",
    label: "Mark Watched",
    aliases: ["mark-watched", "watched", "complete", "finish"],
    description: "Count this as watched",
  },
  {
    id: "mark-unwatched",
    label: "Mark Unwatched",
    aliases: ["mark-unwatched", "unwatched", "unwatch"],
    description: "Count this as not watched. Your place is kept",
  },
  {
    id: "mark-season-watched",
    label: "Mark Season Watched",
    aliases: ["mark-season-watched", "season-watched", "mark-season"],
    description: "Count this season as watched up to here",
  },
  {
    id: "mark-up-to-episode",
    label: "Mark Up To Episode",
    aliases: ["mark-up-to-episode", "mark-through", "mark-through-episode"],
    description: "Count this season as watched up to an episode you pick",
  },
  {
    id: "watch",
    label: "Watch a Shared Code",
    aliases: ["watch", "open-share", "open-link"],
    description: "Open a Kunai link you copied",
  },
  {
    id: "pick-episode",
    label: "Pick Episode",
    aliases: ["episode", "pick-episode", "episodes"],
    description: "Choose an episode",
  },
  {
    id: "next",
    label: "Next Episode",
    aliases: ["next", "n"],
    description: "Play the next episode",
  },
  {
    id: "previous",
    label: "Previous Episode",
    aliases: ["previous", "prev", "p"],
    description: "Play the previous episode",
  },
  {
    id: "next-season",
    label: "Next Season",
    aliases: ["season", "next-season"],
    description: "Play the next season",
  },
  {
    id: "clear-cache",
    label: "Clear Cache",
    aliases: ["clear-cache", "purge-cache", "flush-cache"],
    description: "Forget saved stream links",
  },
  {
    id: "reset-provider-health",
    label: "Forget Source Failures",
    aliases: ["reset-provider-health", "clear-provider-memory", "forget-provider-failures"],
    description: "Try sources again that failed before",
  },
  {
    id: "clear-history",
    label: "Clear History",
    aliases: ["clear-history", "reset-history", "wipe-history"],
    description: "Delete what you watched and where you stopped",
  },
  {
    id: "export-diagnostics",
    label: "Export Diagnostics",
    aliases: ["export-diagnostics", "export-logs", "diag-export"],
    description: "Save a report with private details removed",
  },
  {
    id: "report-issue",
    label: "Report Issue",
    aliases: ["report-issue", "issue", "bug-report"],
    description: "Tell us about a problem",
  },
  {
    id: "watchlist",
    label: "Watchlist",
    aliases: ["watchlist", "wl", "watch-list", "watch-later", "bookmarks"],
    description: "Titles you saved for later",
  },
  {
    id: "favorites",
    label: "Favorites",
    aliases: ["fav", "favs", "favorites"],
    description: "Titles you marked as favorites",
  },
  {
    id: "playlists",
    label: "Playlists",
    aliases: ["playlists", "playlist", "pl", "lists"],
    description: "Your lists of titles",
  },
  {
    id: "up-next",
    label: "Queue",
    aliases: ["up-next", "upnext", "queue", "queue-playlist"],
    description: "What plays next",
  },
  {
    id: "playlist-add",
    label: "Add to Queue",
    aliases: ["playlist-add", "pl-add", "add-to-up-next", "queue-add", "add-to-queue"],
    description: "Play this after what is on now",
  },
  {
    id: "queue-season",
    label: "Queue Rest of Season",
    aliases: ["queue-season", "season-queue", "queue-rest-season"],
    description: "Add the rest of this season to the queue",
  },
  {
    id: "stats",
    label: "Stats",
    aliases: ["stats", "statistics", "watch-stats"],
    description: "Hours, streaks and what you watch most",
  },
  {
    id: "sync",
    label: "Sync",
    aliases: ["sync", "sync-settings", "integrations"],
    description: "Experimental: send what you watch to AniList or TMDB",
  },
  {
    id: "sync-connect-anilist",
    label: "Connect AniList",
    aliases: ["connect-anilist", "anilist-connect", "anilist"],
    description: "Send anime progress to AniList",
  },
  {
    id: "sync-connect-tmdb",
    label: "Connect TMDB",
    aliases: ["connect-tmdb", "tmdb-connect", "tmdb"],
    description: "Send your watchlist and favorites to TMDB",
  },
  {
    id: "sync-disconnect",
    label: "Disconnect Sync",
    aliases: ["sync-disconnect", "disconnect-sync", "unlink-sync"],
    description: "Sign out of AniList and TMDB",
  },
] as const;

export function commandGroupFor(id: AppCommandId): AppCommandGroup {
  switch (id) {
    case "search":
    case "continue":
    case "watchlist":
    case "playlists":
    case "up-next":
    case "download":
    case "downloads":
    case "library":
    case "share":
    case "share-qr":
    case "settings":
    case "theme":
    case "providers":
    case "help":
      return "Core";
    case "next":
    case "previous":
    case "pick-episode":
    case "replay":
    case "source":
    case "quality":
    case "audio":
    case "subtitle":
    case "recover":
    case "fallback":
    case "toggle-autoplay":
    case "toggle-autoskip":
    case "stop-after-current":
    case "playlist-add":
    case "queue-season":
    case "play-local":
    case "watch-online":
    case "memory":
      return "Playback";
    case "follow":
    case "unfollow":
    case "mute":
    case "notifications":
    case "calendar":
    case "anime-calendar":
    case "series-calendar":
      return "Attention";
    case "sync":
    case "sync-connect-anilist":
    case "sync-connect-tmdb":
    case "sync-disconnect":
    case "favorites":
      return "Experimental";
    // Discovery surfaces, not experiments: they sit alongside /trending and
    // /recommendation. ADR 0001 kept them out of the palettes until they had a
    // stable product role; the tray now honours discoverItemLimit and preserves
    // its stratified quota, so that condition is met.
    case "random":
    case "surprise":
      return "Attention";
    default:
      return "Advanced";
  }
}

export function parseCommand(input: string): AppCommand | null {
  const normalized = input.trim().replace(/^\//, "").toLowerCase();
  if (!normalized) return null;
  return COMMANDS.find((command) => command.aliases.includes(normalized)) ?? null;
}

export function suggestCommands(
  input: string,
  allowed: readonly AppCommandId[],
): readonly AppCommand[] {
  const normalized = input.trim().replace(/^\//, "").toLowerCase();
  const pool = COMMANDS.filter((command) => allowed.includes(command.id));
  if (!normalized) return pool;
  return rankFuzzyMatches(pool, normalized, (command) => [
    ...command.aliases.map((alias, index) => ({
      value: alias,
      weight: index === 0 ? -8 : 6,
    })),
    { value: command.label, weight: 0 },
    { value: command.description, weight: 14 },
  ]);
}

export function resolveCommands(
  state: SessionState,
  allowed: readonly AppCommandId[] = COMMANDS.map((command) => command.id),
  options?: {
    readonly excludeGroups?: readonly AppCommandGroup[];
    readonly offline?: boolean;
  },
): readonly ResolvedAppCommand[] {
  const excluded = new Set(options?.excludeGroups ?? []);
  const filtered = excluded.size
    ? allowed.filter((id) => !excluded.has(commandGroupFor(id)))
    : allowed;
  return filtered.flatMap((id) => {
    const command = COMMANDS.find((candidate) => candidate.id === id);
    if (!command) return [];
    const resolved = {
      ...resolveCommandPresentation(command, state),
      ...resolveCommandState(command.id, state),
    };
    return [applyOfflineCommandAvailability(resolved, options?.offline ?? false)];
  });
}

export function resolveCommandContext(
  state: SessionState,
  context: CommandContextId,
  options?: { readonly offline?: boolean },
): readonly ResolvedAppCommand[] {
  return resolveCommands(state, COMMAND_CONTEXTS[context], options);
}

function resolveCommandPresentation(command: AppCommand, state: SessionState): AppCommand {
  if (command.id === "toggle-mode") {
    const target = getModeSwitchTarget(state);
    const labelByMode = {
      series: "Series & Films",
      anime: "Anime",
      youtube: "YouTube",
    } as const;
    const descriptionByMode = {
      series: "Search series and films",
      anime: "Search anime",
      youtube: "Search YouTube",
    } as const;
    return {
      ...command,
      label: labelByMode[target.mode],
      description: descriptionByMode[target.mode],
    };
  }

  if (command.id === "next" && state.episodeNavigation.nextLabel) {
    return {
      ...command,
      label: `Next ${state.episodeNavigation.nextLabel}`,
      description: "Play the next episode",
    };
  }

  if (command.id === "previous" && state.episodeNavigation.previousLabel) {
    return {
      ...command,
      label: `Previous ${state.episodeNavigation.previousLabel}`,
      description: "Play the previous episode",
    };
  }

  if (command.id === "next-season" && state.episodeNavigation.nextSeasonLabel) {
    return {
      ...command,
      label: `Next Season ${state.episodeNavigation.nextSeasonLabel}`,
      description: "Play the next season",
    };
  }

  if (command.id === "toggle-autoplay") {
    return {
      ...command,
      label: state.autoplaySessionPaused ? "Resume Autoplay" : "Pause Autoplay",
      description: state.autoplaySessionPaused
        ? "Play episodes one after another again"
        : "Stop after each episode",
    };
  }

  if (command.id === "toggle-autoskip") {
    return {
      ...command,
      label: state.autoskipSessionPaused ? "Resume Autoskip" : "Pause Autoskip",
      description: state.autoskipSessionPaused
        ? "Skip intros and credits again"
        : "Stop skipping intros and credits",
    };
  }

  if (command.id === "stop-after-current") {
    return {
      ...command,
      label: state.stopAfterCurrent ? "Keep Playing" : "Stop After Current Episode",
      description: state.stopAfterCurrent
        ? "Carry on after this episode"
        : "Finish this episode, then stop",
    };
  }

  return command;
}

type ResolvedCommandState = {
  readonly enabled: boolean;
  readonly reason?: string;
};

function resolveCommandState(id: AppCommandId, state: SessionState): ResolvedCommandState {
  const hasEpisode = state.currentEpisode !== null;
  const inSeriesContext = state.currentTitle?.type === "series" && hasEpisode;
  const resolving =
    state.playbackStatus === "loading" ||
    state.playbackStatus === "ready" ||
    state.playbackStatus === "buffering" ||
    state.playbackStatus === "seeking" ||
    state.playbackStatus === "stalled";
  const hasOverlay = state.activeModals.length > 0;
  const hasStreamCandidates = Boolean(state.stream?.providerResolveResult?.streams.length);
  const hasMediaTrackChoices = Boolean(
    hasStreamCandidates ||
    state.stream?.subtitleList?.length ||
    state.stream?.providerResolveResult?.subtitles.length,
  );
  const hasResolvedStream = Boolean(state.stream?.url);
  const playbackCanRecover =
    isPlaybackSessionActive(state.playbackStatus) || state.playbackStatus === "error";

  switch (id) {
    case "setup":
    case "search":
    case "filters":
    case "trending":
    case "recommendation":
    case "calendar":
    case "anime-calendar":
    case "series-calendar":
    case "random":
    case "surprise":
    case "settings":
    case "theme":
    case "presence":
    case "analytics":
    case "analytics-show":
    case "notifications":
    case "history":
    case "diagnostics":
    case "docs":
    case "help":
    case "guide":
    case "about":
    case "update":
    case "clear-cache":
    case "reset-provider-health":
    case "clear-history":
    case "export-diagnostics":
    case "report-issue":
    // /pet stays available even when an env pin makes it a no-op — the handler
    // says why, which teaches more than a disabled row.
    case "pet":
    case "call-kanna":
      return { enabled: true };

    case "details":
      if (state.searchResults.length === 0 && !state.currentTitle) {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      return { enabled: true };

    case "menu":
      if (!state.currentTitle && state.searchResults.length === 0) {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      return { enabled: true };

    case "toggle-mode":
    case "series-mode":
    case "anime-mode":
    case "youtube-mode":
      return resolving
        ? {
            enabled: false,
            reason: "Wait until the stream is ready.",
          }
        : { enabled: true };

    case "quit":
      if (hasOverlay) {
        return {
          enabled: false,
          reason: "Close this first (Esc).",
        };
      }
      return { enabled: true };

    case "provider":
    case "providers":
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "image-pane":
      if (!state.layout.details.imageSupported) {
        return {
          enabled: false,
          reason: "Image preview is unavailable in this terminal.",
        };
      }
      if (state.layout.tooSmall) {
        return {
          enabled: false,
          reason: "Terminal too small for image preview.",
        };
      }
      return { enabled: true };

    case "toggle-autoplay":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "toggle-autoskip":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "stop-after-current":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "replay":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "recover":
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      return { enabled: true };

    case "recompute":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      return { enabled: true };

    case "fallback":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (state.stream && isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "You're playing a download. /watch-online streams it instead.",
        };
      }
      return { enabled: true };

    case "play-local":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (state.stream && isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "Already playing the downloaded copy.",
        };
      }
      return { enabled: true };

    case "watch-online":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (!state.stream || !isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "You're already streaming it.",
        };
      }
      return { enabled: true };

    case "audio":
    case "subtitle":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      return hasMediaTrackChoices
        ? { enabled: true }
        : {
            enabled: false,
            reason: "This stream has nothing to choose from.",
          };

    case "source":
    case "quality":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (resolving && !hasStreamCandidates) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return hasStreamCandidates
        ? { enabled: true }
        : {
            enabled: false,
            reason: `This stream has only one ${id === "source" ? "server" : "quality"}.`,
          };

    case "memory":
      return state.playbackStatus === "playing"
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Only while a video plays.",
          };

    case "favorite":
      // Only Browse offers it, and Browse enables it for the title in focus.
      return { enabled: false, reason: "Highlight a title first." };

    case "mark-anime":
    case "mark-series":
    case "share":
    case "share-qr":
    case "bookmark":
    case "follow":
    case "unfollow":
    case "mute":
    case "mark-watched":
    case "mark-unwatched":
    case "mark-season-watched":
    case "mark-up-to-episode":
      return state.currentTitle
        ? (id === "mark-season-watched" || id === "mark-up-to-episode") &&
          state.currentTitle.type !== "series"
          ? {
              enabled: false,
              reason: "Pick an episode first.",
            }
          : { enabled: true }
        : {
            enabled: false,
            reason:
              id === "mark-season-watched" || id === "mark-up-to-episode"
                ? "Pick an episode first."
                : "Pick a title first.",
          };

    case "watch":
      return { enabled: true };

    case "download":
      if (!hasEpisode && state.view !== "results") {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      if (!hasEpisode && state.searchResults.length > 0) {
        return { enabled: true };
      }
      return hasResolvedStream
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Wait until the stream is ready.",
          };

    case "pick-episode":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "next":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasNext
        ? { enabled: true }
        : {
            enabled: false,
            reason: state.episodeNavigation.nextUnavailableReason ?? "No later episode is out yet.",
          };

    case "downloads":
      return { enabled: true };

    case "library":
      return { enabled: true };

    case "watchlist":
    case "favorites":
    case "continue":
    case "playlists":
    case "up-next":
    case "stats":
    case "sync":
    case "sync-connect-anilist":
    case "sync-connect-tmdb":
    case "sync-disconnect":
      return { enabled: true };

    case "playlist-add":
      return state.currentTitle
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Pick a title first.",
          };

    case "queue-season":
      return state.currentTitle?.type === "series" && state.currentEpisode
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Pick an episode first.",
          };

    case "previous":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasPrevious
        ? { enabled: true }
        : {
            enabled: false,
            reason:
              state.episodeNavigation.previousUnavailableReason ?? "This is the first episode.",
          };

    case "next-season":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasNextSeason
        ? { enabled: true }
        : {
            enabled: false,
            reason:
              state.episodeNavigation.nextSeasonUnavailableReason ?? "No later season is out yet.",
          };
  }
}
