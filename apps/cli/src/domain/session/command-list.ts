// Every command: its name, the words that find it, and one line about it

export type AppCommandId =
  | "setup"
  | "search"
  | "filters"
  | "categories"
  | "save-filter"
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
  | "add-source"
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
  | "whats-new"
  | "about"
  | "update"
  | "image-pane"
  | "pet"
  | "call-kanna"
  | "welcome"
  | "toggle-autoplay"
  | "toggle-autoskip"
  | "stop-after-current"
  | "sleep"
  | "together"
  | "leave-room"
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
  | "not-interested"
  | "follow"
  | "unfollow"
  | "mute"
  | "mark-watched"
  | "mark-unwatched"
  | "mark-season-watched"
  | "mark-up-to-episode"
  | "pick-episode"
  | "next"
  | "play-skipped"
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

export const COMMANDS: readonly AppCommand[] = [
  {
    id: "setup",
    label: "This Computer",
    aliases: ["setup", "wizard"],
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
    label: "Home",
    aliases: ["home", "search", "find"],
    description: "Go back to the first screen and search",
  },
  {
    id: "filters",
    label: "Filters",
    aliases: ["filters", "advanced-search", "filter"],
    description: "Narrow a search by year, genre, rating and more",
  },
  {
    id: "categories",
    label: "Categories",
    aliases: ["categories", "browse", "genres", "genre", "category"],
    description: "Browse by mood, genre, decade or saved filters",
  },
  {
    id: "save-filter",
    label: "Save Filter",
    aliases: ["save-filter", "save-filters"],
    description: "Save the current filters to Categories",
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
    id: "add-source",
    label: "Add a source",
    aliases: ["add-source", "add source", "addons", "stremio", "add-addon"],
    description: "Paste a Stremio addon address",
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
    description: "New episodes and updates",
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
    // Browse/overlay: the Sources page. Playback palette: tracks provider section.
    id: "provider",
    label: "Sources",
    aliases: ["sources", "provider", "switch-provider"],
    description: "See which sources play today, and switch",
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
    id: "whats-new",
    label: "What's New",
    aliases: ["new", "whats-new", "changes"],
    description: "What the newest version added",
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
    id: "welcome",
    label: "Watch the Intro",
    aliases: ["welcome", "intro", "opening", "onboarding"],
    description: "Watch it again, and pick your colors",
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
    id: "sleep",
    label: "Sleep Timer",
    aliases: ["sleep", "sleep-timer", "timer", "bedtime"],
    description: "Fade the sound and stop after a while",
  },
  {
    id: "together",
    label: "Watch Together",
    aliases: ["together", "watch-together", "party", "watch-party", "room", "syncplay", "join"],
    description: "Play, pause and jump along with friends",
  },
  {
    id: "leave-room",
    label: "Leave the Room",
    aliases: ["leave", "leave-room", "stay"],
    description: "Go on watching alone",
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
    aliases: ["source", "mirror", "server", "servers", "tracks"],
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
    aliases: ["favorite", "favourite", "unfavorite", "unfavourite", "love"],
    description: "Add this title to favorites, or remove it",
  },
  {
    id: "not-interested",
    label: "Not Interested",
    aliases: ["not-interested", "hide", "hide-title", "unhide"],
    description: "Stop suggesting this title, or suggest it again",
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
    id: "play-skipped",
    label: "Play Skipped Episode",
    aliases: ["play-skipped", "filler", "skipped"],
    description: "Play the filler or recap that Next goes past",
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
    aliases: ["favorites", "favourites", "fav", "favs"],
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
    label: "Up Next",
    aliases: ["up-next", "upnext", "queue", "queue-playlist"],
    description: "What plays next",
  },
  {
    id: "playlist-add",
    label: "Add to Up Next",
    aliases: ["add-to-up-next", "playlist-add", "pl-add", "queue-add", "add-to-queue"],
    description: "Play this title after the ones already there",
  },
  {
    id: "queue-season",
    label: "Queue Rest of Season",
    aliases: ["queue-season", "season-queue", "queue-rest-season"],
    description: "Add the rest of this season to Up Next",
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
