import type { AppCommandId, ResolvedAppCommand } from "@/app-shell/commands";
import type {
  DetailsSheetAvailability,
  DetailsSheetHistory,
} from "@/app-shell/details-sheet.model";
import type { BrowseLaneSwitcher } from "@/app-shell/hooks/use-browse-lane-switch";
import type { OpenInlineTrailer } from "@/app-shell/stage/stage-trailer";
import type {
  BrowseIdleContextLoader,
  BrowseLaneCarry,
  BrowseNotice,
  BrowseShellOption,
  BrowseShellSearchResponse,
  HiddenTitlesControl,
  ShellAction,
} from "@/app-shell/types";
import type { EpisodeAt, SeenEpisode } from "@/domain/media/episode-map";
import type { LocalTitleEntry } from "@/domain/palette/local-title-index";
import type { SearchSuggestion } from "@/domain/search/suggestion-engine";
import type { ContextualTipMoment } from "@/domain/session/contextual-tips";
import type { ShellMode } from "@/domain/types";
import type {
  EpisodeMarksSource,
  TitlePageEpisodes,
} from "@/services/catalog/episode-marks-source";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";

export type BrowseQueryDraft = { value: string; mode: ShellMode };
export type { BrowseNotice };

export type DetailsSheetLocalContext = {
  readonly history: DetailsSheetHistory | null;
  readonly availability: DetailsSheetAvailability | null;
  /** Every episode you started, oldest first. */
  readonly seen?: readonly SeenEpisode[];
  /** The filler and recap marks for the episodes the page shows. */
  readonly marksFor?: (shown: TitlePageEpisodes) => EpisodeMarksSource | null;
};

export type BrowseShellProps<T> = {
  mode: ShellMode;
  provider: string;
  initialQuery?: string;
  queryDraft?: BrowseQueryDraft;
  initialSearchComplete?: boolean;
  initialResults?: readonly BrowseShellOption<T>[];
  initialResultSubtitle?: string;
  initialErrorMessage?: string;
  /** The cause-named empty copy from a bootstrap search that found nothing. */
  initialEmptyMessage?: string;
  initialWarnings?: readonly string[];
  initialSelectedIndex?: number;
  startupPicks?: boolean;
  /** Search the draft as soon as the shell opens: it came along from another lane. */
  searchOnOpen?: boolean;
  /** Open the filter panel as soon as the shell mounts (e.g. from /guide). */
  initialFiltersOpen?: boolean;
  /** One-line note shown on open (e.g. saved filter confirmation or dropped lane filters). */
  initialNotice?: BrowseNotice;
  /** Reports when the filter panel closes so the phase can record diagnostics. */
  onFiltersEvent?: (event: { readonly applied: boolean; readonly query: string }) => void;
  placeholder: string;
  commands: readonly ResolvedAppCommand[];
  onSearch: (query: string, signal?: AbortSignal) => Promise<BrowseShellSearchResponse<T>>;
  onLoadDiscovery?: (signal: AbortSignal) => Promise<BrowseShellSearchResponse<T>>;
  onLoadRecommendations?: (isCurrent: () => boolean) => Promise<BrowseShellSearchResponse<T>>;
  settings?: KitsuneConfig;
  /** May answer with what to say instead of "Added". */
  isQueued?: (value: T) => boolean;
  youtubeTarget?: (
    value: T,
  ) => { kind: "channel" | "playlist" | "author"; open: () => void } | undefined;
  onQueueSelected?: (value: T, entryId?: string) => Promise<string | void> | string | void;
  /** Saves the title, or takes it off again; resolves to the line to show. */
  onWatchlistSelected?: (value: T) => Promise<string | void> | string | void;
  /** Live lookup, like `isFavorite`. */
  isSaved?: (value: T) => boolean;
  /** Resolves to the message to flash, so add and remove can read differently. */
  onFavoriteSelected?: (value: T) => Promise<string | void> | string | void;
  /** Live lookup, re-read on every render so a toggle shows immediately. */
  isFavorite?: (value: T) => boolean;
  onFollowSelected?: (value: T) => Promise<void> | void;
  /** Titles kept out of suggestions, and the way to change that. */
  hiddenTitles?: HiddenTitlesControl<T>;
  onPlayTrailer?: (url: string) => void;
  /** Absent when the setting keeps trailers in the player window. */
  openInlineTrailer?: OpenInlineTrailer;
  onOpenLink?: (url: string) => void;
  onResolve: (action: ShellAction, value?: T, carry?: BrowseLaneCarry) => void;
  /** Switches lanes without unmounting Browse so rapid Tab presses never drop. */
  onSwitchLane?: BrowseLaneSwitcher;
  /** Enter landed on a JUMP TO title row. */
  onTitlePick?: (entry: LocalTitleEntry) => void;
  /** Start this Up Next row. */
  onQueuedPick?: (entryId: string) => void;
  /** With an episode when one was picked, and otherwise wherever you left off. */
  onSubmit: (value: T, at?: EpisodeAt) => void;
  onCancel: () => void;
  /**
   * Dwell prefetch: fired ~500ms after a result row stops moving, warming what
   * Enter would pay (identity, detail, episode catalogs). Abortable via the
   * passed signal; silent by contract.
   */
  onPrefetchOption?: (value: T, signal: AbortSignal) => void;
  /**
   * `z` while a session-undo entry is live. Routed here (not the keybinding
   * registry) so overlays, command mode, and text focus each decide first —
   * the callback itself no-ops when nothing is journaled.
   */
  onUndo?: () => void;
  /** Fires when a command is picked from this shell's `/` palette. */
  onPaletteCommand?: (commandId: AppCommandId) => void;
  /** Something happened here for the first time that is worth one line about. */
  onTipMoment?: (moment: ContextualTipMoment) => void;
  idleContext?: import("./types").BrowseIdleContext;
  loadIdleContext?: BrowseIdleContextLoader;
  /**
   * Fast catalog suggest for the type-ahead band — one registry-service call,
   * abortable; never the provider-lane search. Absent → local-only band.
   */
  onSuggest?: (query: string, signal: AbortSignal) => Promise<readonly SearchSuggestion<T>[]>;
  /** Sync local corpus read (watched / followed / lists / playlists). */
  loadLocalSuggestions?: () => readonly SearchSuggestion<T>[];
  /** Your progress and offline state for a title, for the details sheet. */
  detailsContextFor?: (value: T) => DetailsSheetLocalContext;
  /** Test seam: keystroke → catalog-fetch debounce. Defaults to the standard delay. */
  suggestionDebounceMs?: number;
  /** Local title source — consulted once per palette open for the JUMP TO section. */
  localTitles?: () => readonly LocalTitleEntry[];
};
