import type { AppCommandId } from "./command-registry";

/** Left off a surface's list to keep it short, but still there for whoever types the name. */
export const TYPED_ONLY: ReadonlySet<AppCommandId> = new Set([
  "sync",
  "sync-connect-anilist",
  "sync-connect-tmdb",
  "sync-disconnect",
  "anime-calendar",
  "series-calendar",
  "analytics-show",
]);
