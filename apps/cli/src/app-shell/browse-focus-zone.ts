// Pure focus-zone reducer for browse shell
//
// Zones: query (text) → list (arrows and Enter) → filter (narrow loaded rows).
// A printable key on the list starts a new search, so no letter is a command.

export type BrowseFocusZone = "query" | "filter" | "list";

export type BrowseFocusZoneContext = {
  readonly hasResults: boolean;
  readonly hasFilterBar: boolean;
};

export type BrowseFocusZoneEvent =
  | { readonly type: "focus-query" }
  | { readonly type: "focus-filter" }
  | { readonly type: "focus-list" }
  | { readonly type: "focus-filter-shortcut" }
  | { readonly type: "arrow-down" }
  | { readonly type: "arrow-up" }
  | { readonly type: "escape" }
  | { readonly type: "clear-results" }
  | { readonly type: "results-became-empty" };

export function browseFocusZoneReducer(
  zone: BrowseFocusZone,
  event: BrowseFocusZoneEvent,
  ctx: BrowseFocusZoneContext,
): BrowseFocusZone {
  switch (event.type) {
    case "focus-query":
      return "query";
    case "focus-filter":
      return ctx.hasFilterBar ? "filter" : zone;
    case "focus-list":
      return ctx.hasResults ? "list" : zone;
    case "focus-filter-shortcut":
      return ctx.hasFilterBar && ctx.hasResults ? "filter" : zone;
    case "arrow-down":
      return ctx.hasResults ? "list" : zone;
    case "arrow-up":
      // The list is a closed loop — both edges wrap in BrowseShell rather than
      // exiting here, so Esc stays the single list → query gesture.
      if (zone === "filter") return "query";
      if (zone === "query" && ctx.hasResults) return "list";
      return zone;
    case "escape":
      if (zone === "list" || zone === "filter") return "query";
      return zone;
    case "clear-results":
    case "results-became-empty":
      return zone === "list" || zone === "filter" ? "query" : zone;
    default:
      return zone;
  }
}

export function isBrowseListFocused(zone: BrowseFocusZone): boolean {
  return zone === "list";
}

export function isBrowseFilterFocused(zone: BrowseFocusZone): boolean {
  return zone === "filter";
}

export function isBrowseQueryFocused(zone: BrowseFocusZone): boolean {
  return zone === "query";
}

/** Text a person typed, as opposed to a chord, an arrow or a control byte. */
export function isTypedCharacter(
  input: string,
  key: { readonly ctrl?: boolean; readonly meta?: boolean },
): boolean {
  return !key.ctrl && !key.meta && input.length > 0 && !/\p{Cc}/u.test(input);
}
