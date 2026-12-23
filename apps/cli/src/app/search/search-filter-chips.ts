import type { BrowseLibraryFilterAvailability } from "@/app/search/browse-local-filter-facts";
import type { ShellMode } from "@/domain/types";

export type SearchFilterChipOption = {
  readonly value: string | null;
  readonly label: string;
  readonly detail: string;
  /** The detail names a group, so a run of rows says it once. */
  readonly grouped?: boolean;
};

const GROUPS: ReadonlySet<string> = new Set([
  "Type",
  "Genre",
  "Year",
  "Release",
  "Rating",
  "Your titles",
  "Order",
]);

/**
 * Guided-facet chips for the `/filters` sheet. Type facets are gated to the
 * current catalog mode so we never advertise a token that cannot apply — e.g.
 * `type:playlist` only surfaces in YouTube mode, and `type:movie|series` only
 * outside YouTube. This keeps the sheet honest with what the routing layer will
 * actually apply (see SearchRoutingService content-shape gating).
 */
export function buildSearchFilterChipOptions(context: {
  readonly sessionMode: ShellMode;
  readonly library: BrowseLibraryFilterAvailability;
  /** The year now: the list offers it and the four before. */
  readonly year: number;
}): SearchFilterChipOption[] {
  const { sessionMode, library, year } = context;
  const isYoutube = sessionMode === "youtube";

  const options: SearchFilterChipOption[] = [
    // ── Type (catalog-scoped) ──
    ...(isYoutube
      ? [
          { value: "type:video", label: "Videos", detail: "Type" },
          { value: "type:short", label: "Shorts", detail: "Type" },
          { value: "type:playlist", label: "Playlists", detail: "Type" },
          { value: "type:channel", label: "Channels", detail: "Type" },
        ]
      : [
          { value: "type:movie", label: "Films", detail: "Type" },
          { value: "type:series", label: "Series", detail: "Type" },
        ]),
    // ── Cross-mode switches (skip the one you are already in) ──
    ...(sessionMode !== "anime"
      ? [{ value: "mode:anime", label: "Anime", detail: "Search anime instead" }]
      : []),
    ...(sessionMode !== "youtube"
      ? [{ value: "mode:youtube", label: "YouTube", detail: "Search YouTube instead" }]
      : []),
    // ── Genre (anime catalogs honor these directly) ──
    { value: "genre:action", label: "Action", detail: "Genre" },
    { value: "genre:adventure", label: "Adventure", detail: "Genre" },
    { value: "genre:comedy", label: "Comedy", detail: "Genre" },
    { value: "genre:drama", label: "Drama", detail: "Genre" },
    { value: "genre:fantasy", label: "Fantasy", detail: "Genre" },
    { value: "genre:horror", label: "Horror", detail: "Genre" },
    { value: "genre:mystery", label: "Mystery", detail: "Genre" },
    { value: "genre:romance", label: "Romance", detail: "Genre" },
    { value: "genre:supernatural", label: "Supernatural", detail: "Genre" },
    { value: "genre:thriller", label: "Thriller", detail: "Genre" },
    { value: "genre:sports", label: "Sports", detail: "Genre" },
    { value: "genre:mecha", label: "Mecha", detail: "Genre" },
    // ── Year ──
    ...Array.from({ length: 5 }, (_, back) => ({
      value: `year:${year - back}`,
      label: String(year - back),
      detail: "Year",
    })),
    ...(library.release
      ? [
          { value: "release:today", label: "Out today", detail: "Release" },
          {
            value: "release:this-week",
            label: "Out this week",
            detail: "Release",
          },
          { value: "release:upcoming", label: "Not out yet", detail: "Release" },
        ]
      : []),
    // ── Rating ──
    { value: "rating:9", label: "9 and up", detail: "Rating" },
    { value: "rating:8", label: "8 and up", detail: "Rating" },
    { value: "rating:7", label: "7 and up", detail: "Rating" },
    ...(library.watched
      ? [
          {
            value: "watched:watching",
            label: "Started",
            detail: "Your titles",
          },
          { value: "watched:completed", label: "Finished", detail: "Your titles" },
          { value: "watched:unwatched", label: "Not started", detail: "Your titles" },
        ]
      : []),
    ...(library.downloaded
      ? [
          {
            value: "downloaded:true",
            label: "Downloaded",
            detail: "Your titles",
          },
        ]
      : []),
    // ── Sort ──
    { value: "sort:popular", label: "Most popular first", detail: "Order" },
    { value: "sort:rating", label: "Best rated first", detail: "Order" },
    { value: "sort:recent", label: "Newest first", detail: "Order" },
    // ── Advanced (edit the code after inserting) ──
    { value: "audio:ja", label: "Japanese audio", detail: "Change ja to any language code" },
    { value: "subtitles:en", label: "English subtitles", detail: "Change en to any language code" },
    { value: null, label: "Cancel", detail: "" },
  ];
  return options.map((option) =>
    GROUPS.has(option.detail) ? { ...option, grouped: true } : option,
  );
}
