// Every source Kunai ships, once
//
// The app, the daily status sweep, the hotfix generator and the docs all read
// this list. Adding a source means one entry in `source-roster.ts`, a front door in
// `scripts/front-doors.ts`, one live fixture, and one `test:live:<id>` script; the roster tests name whatever is still missing.
//
// Order here is not the order sources are tried in. That is the shipped
// priority in `@kunai/config`, which a signed hotfix manifest can change.

import { SOURCE_ROSTER, type ProviderRosterEntry } from "./source-roster";

export type { ProviderLane, ProviderRosterEntry } from "./source-roster";

export const PROVIDER_ROSTER = [
  ...SOURCE_ROSTER,
  // The app itself calls the YouTube package for search, comments and downloads,
  // so it updates with the app.
  {
    id: "youtube",
    lane: "youtube",
    load: async () => (await import("./youtube/index")).youtubeProviderModule,
  },
] as const satisfies readonly ProviderRosterEntry[];

export type ProductionProviderId = (typeof PROVIDER_ROSTER)[number]["id"];
