import type { Container } from "@/container";
import {
  buildCalendarItem,
  type CalendarContinuationState,
  type CalendarItem,
} from "@/domain/calendar/calendar-item";
import type { SearchResult } from "@/domain/types";
import {
  normalizeScheduleItem,
  type CatalogScheduleItem,
  type CatalogScheduleMode,
} from "@/services/catalog/CatalogScheduleService";
import { formatTmdbDateKey } from "@/services/catalog/tmdb-release";
import type {
  ContinuationSignals,
  ContinueWatchingService,
} from "@/services/continuation/ContinueWatchingService";
import {
  historyContentType,
  readLatestHistoryByTitle,
} from "@/services/continuation/history-progress";
import { collectReleaseReconciliationRows } from "@/services/release-reconciliation/enqueue-release-reconciliation";
import { activeNewEpisodeCount } from "@/services/release-reconciliation/release-notification-policy";
import type { ReleaseProgressWriter } from "@/services/release-reconciliation/ReleaseProgressWriter";
import { getCatalogIdentity } from "@/services/release-reconciliation/ReleaseReconciliationPlanner";
import { releaseInstant } from "@/services/release-reconciliation/ReleaseReconciliationService";
import type {
  CalendarArchiveRepository,
  FollowedTitleRepository,
  HistoryProgress,
  HistoryRepository,
  ReleaseProgressCacheRepository,
  ReleaseProgressProjection,
} from "@kunai/storage";

/** How many days of past schedule to retain + surface alongside the upcoming window. */
const CALENDAR_PAST_WINDOW_DAYS = 7;
const CALENDAR_AHEAD_DAYS = 7;

/** One part of the schedule. Each comes from its own place and can fail alone. */
export type CalendarLane = "anime" | "series" | "movie";

export type CalendarResultBundle = {
  readonly results: readonly SearchResult[];
  /** Parts that did not load, so a partial week never passes for a full one. */
  readonly missing: readonly CalendarLane[];
  /** Set when this is the copy kept on this machine, with the time it was saved. */
  readonly savedAtMs?: number;
};

type CalendarContainer = Pick<Container, "stateManager" | "timelineService" | "listService"> & {
  readonly continueWatchingService?: Pick<ContinueWatchingService, "titleDecision">;
  readonly historyRepository?: Pick<HistoryRepository, "listLatestByTitle">;
  readonly followedTitleRepository?: Pick<FollowedTitleRepository, "listByPreference">;
  readonly releaseProgressCache?: Pick<ReleaseProgressCacheRepository, "getByTitleIds" | "upsert">;
  readonly releaseProgressWriter?: Pick<ReleaseProgressWriter, "upsertOptimistic">;
  readonly calendarArchive?: Pick<
    CalendarArchiveRepository,
    "archive" | "listInWindow" | "listEntriesInWindow" | "pruneBefore"
  >;
};

/** The schedule for the coming week. Throws when none of it could be loaded. */
export async function loadCalendarResults(
  container: CalendarContainer,
  signal?: AbortSignal,
): Promise<CalendarResultBundle> {
  const { items, unavailable } = await loadUnifiedCalendarWindow(
    container.timelineService,
    CALENDAR_AHEAD_DAYS,
    signal,
  );
  return { results: buildCalendarResults(container, items, Date.now()), missing: unavailable };
}

/** The last schedule seen, straight from disk. Null when there is none. */
export function readSavedCalendar(container: CalendarContainer): CalendarResultBundle | null {
  const nowMs = Date.now();
  const saved = readArchivedScheduleWindow(container, nowMs);
  if (!saved) return null;
  return {
    results: buildCalendarResults(container, saved.items, nowMs),
    missing: [],
    savedAtMs: saved.cachedAtMs,
  };
}

/** Every fact here is read against one `nowMs`, so a load over midnight cannot disagree. */
function buildCalendarResults(
  container: CalendarContainer,
  forwardItems: readonly CatalogScheduleItem[],
  nowMs: number,
): readonly SearchResult[] {
  const items = withOwnReleases(
    mergeArchivedPastWindow(container, forwardItems, nowMs),
    ownReleases(container, nowMs),
  );
  const sorted = [...items].sort(compareCalendarItems);
  const isInWatchlist = (titleId: string) => container.listService.isInWatchlist(titleId);
  let historyMatches = new Map<
    string,
    { readonly titleId: string; readonly entry: HistoryProgress }
  >();
  if (container.historyRepository) {
    historyMatches = matchCalendarHistory(
      sorted,
      readLatestHistoryByTitle(container.historyRepository),
    );
  }
  const projectionIds = [
    ...new Set([
      ...sorted.map((item) => item.titleId),
      ...[...historyMatches.values()].map((match) => match.titleId),
    ]),
  ];
  const storedProgress = container.releaseProgressCache?.getByTitleIds(projectionIds) ?? new Map();
  let releaseProgress = projectProgressForCalendarItems(sorted, historyMatches, storedProgress);
  if (container.releaseProgressWriter && container.historyRepository) {
    for (const item of sorted) {
      const match = historyMatches.get(item.titleId);
      const entry = match?.entry;
      if (!entry || item.status !== "released" || typeof item.episode !== "number") continue;
      const entrySeason = entry.season ?? 1;
      const entryEpisode = entry.episode ?? entry.absoluteEpisode ?? 1;
      if (historyContentType(entry) !== "series" || item.episode <= entryEpisode) continue;
      if (
        item.source === "tmdb" &&
        typeof item.season === "number" &&
        item.season !== entrySeason
      ) {
        continue;
      }
      const existing = releaseProgress.get(item.titleId);
      if (existing && existing.latestAiredEpisode && existing.latestAiredEpisode >= item.episode) {
        continue;
      }
      const now = new Date(nowMs).toISOString();
      const projection: ReleaseProgressProjection = {
        titleId: match.titleId,
        mediaKind: entry.mediaKind ?? (item.type === "anime" ? "anime" : "series"),
        source: item.source,
        title: entry.title,
        anchorSeason: entrySeason,
        anchorEpisode: entryEpisode,
        latestAiredSeason: item.season ?? entrySeason,
        latestAiredEpisode: item.episode,
        newEpisodeCount: Math.max(0, item.episode - entryEpisode),
        status: "new-episodes",
        checkedAt: now,
        // The calendar provides a fast optimistic "+N new" badge, but must NOT force
        // immediate re-reconciliation (nextCheckAt=now defeats the planner's not-due
        // skip and re-fetches this title every cycle — the calendar/reconciliation
        // writer race). Schedule the next check on a normal cadence instead.
        nextCheckAt: new Date(nowMs + 2 * 60 * 60 * 1000).toISOString(),
        staleAfterAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        latestKnownReleaseAt: releaseInstant(item.releaseAt ?? undefined),
        sourceFingerprint: `calendar:${item.source}:${item.titleId}:${item.episode}:${item.releaseAt ?? "-"}`,
        errorCount: 0,
      };
      container.releaseProgressWriter.upsertOptimistic(projection, now);
      releaseProgress = new Map(releaseProgress).set(item.titleId, projection);
    }
  }
  return sorted.map((item) => {
    const progress = releaseProgress.get(item.titleId);
    const calendar = buildCalendarItem(item, {
      nowMs,
      inWatchlist: isInWatchlist(item.titleId),
      inHistory: historyMatches.has(item.titleId),
      newEpisodeCount: activeNewEpisodeCount(progress),
      providerConfirmed: false,
      continuation: calendarContinuationForItem({
        item,
        match: historyMatches.get(item.titleId),
        progress,
        continueWatchingService: container.continueWatchingService,
      }),
    });
    return toCalendarSearchResult(item, calendar);
  });
}

/**
 * The next and the latest episode of each show the user watches or follows. The
 * catalogs' own lists hold what is popular, which leaves most of these out.
 */
function ownReleases(container: CalendarContainer, nowMs: number): readonly CatalogScheduleItem[] {
  const { historyRepository, followedTitleRepository, releaseProgressCache } = container;
  if (!historyRepository || !followedTitleRepository || !releaseProgressCache) return [];
  const rows = collectReleaseReconciliationRows({ historyRepository, followedTitleRepository });
  const progress = releaseProgressCache.getByTitleIds(rows.map((row) => row.titleId));
  return rows.flatMap((row) => {
    const release = progress.get(row.titleId);
    const identity = getCatalogIdentity(row);
    if (!release || !identity) return [];
    const base = {
      source: identity.source,
      titleId: identity.catalogId,
      titleName: row.title,
      type: identity.source === "anilist" ? "anime" : "series",
      releasePrecision: identity.source === "anilist" ? "timestamp" : "date",
    } as const;
    const episodes = [
      [release.latestAiredSeason, release.latestAiredEpisode, release.latestKnownReleaseAt],
      [release.nextAiringSeason, release.nextAiringEpisode, release.nextAiringAt],
    ] as const;
    return episodes.flatMap(([season, episode, airsAt]) => {
      const airsAtMs = Date.parse(airsAt ?? "");
      if (!airsAt || !episode || !isInCalendarWindow(airsAtMs, nowMs)) return [];
      const releaseAt =
        base.releasePrecision === "date" ? formatTmdbDateKey(new Date(airsAtMs)) : airsAt;
      return [
        normalizeScheduleItem({ ...base, season, episode, releaseAt, status: "unknown" }, nowMs),
      ];
    });
  });
}

/**
 * One entry for each airing: sources now and then list one twice. The user's
 * own entry knows the episode; the catalog's copy of it has the picture.
 */
function withOwnReleases(
  items: readonly CatalogScheduleItem[],
  own: readonly CatalogScheduleItem[],
): readonly CatalogScheduleItem[] {
  const slotOf = (item: CatalogScheduleItem) => `${item.source}|${item.titleId}|${item.releaseAt}`;
  const merged = new Map<string, CatalogScheduleItem>();
  for (const item of items) {
    if (!merged.has(slotOf(item))) merged.set(slotOf(item), item);
  }
  for (const item of own) merged.set(slotOf(item), { ...merged.get(slotOf(item)), ...item });
  return [...merged.values()];
}

function matchCalendarHistory(
  items: readonly CatalogScheduleItem[],
  entries: Record<string, HistoryProgress>,
): Map<string, { readonly titleId: string; readonly entry: HistoryProgress }> {
  const matches = new Map<string, { readonly titleId: string; readonly entry: HistoryProgress }>();
  const indexedEntries = Object.entries(entries);
  for (const item of items) {
    const direct = entries[item.titleId];
    if (direct) {
      matches.set(item.titleId, { titleId: item.titleId, entry: direct });
      continue;
    }
    const rawId = item.titleId.startsWith(`${item.source}:`)
      ? item.titleId.slice(item.source.length + 1)
      : item.titleId;
    const match = indexedEntries.find(([, entry]) =>
      item.source === "anilist"
        ? entry.externalIds?.anilistId === rawId
        : entry.externalIds?.tmdbId === rawId,
    );
    if (match) matches.set(item.titleId, { titleId: match[0], entry: match[1] });
  }
  return matches;
}

function projectProgressForCalendarItems(
  items: readonly CatalogScheduleItem[],
  matches: ReadonlyMap<string, { readonly titleId: string }>,
  storedProgress: ReadonlyMap<string, ReleaseProgressProjection>,
): Map<string, ReleaseProgressProjection> {
  const projected = new Map<string, ReleaseProgressProjection>();
  for (const item of items) {
    const progress = storedProgress.get(matches.get(item.titleId)?.titleId ?? item.titleId);
    if (progress) projected.set(item.titleId, progress);
  }
  return projected;
}

function calendarContinuationForItem(input: {
  readonly item: CatalogScheduleItem;
  readonly match?: { readonly titleId: string; readonly entry: HistoryProgress };
  readonly progress?: ReleaseProgressProjection;
  readonly continueWatchingService?: Pick<ContinueWatchingService, "titleDecision">;
}): CalendarItem["continuation"] | undefined {
  const { continueWatchingService, item, match, progress } = input;
  if (!continueWatchingService || !match) return undefined;
  const signals: ContinuationSignals = {
    nextRelease:
      typeof item.episode === "number"
        ? {
            season: item.season ?? match.entry.season ?? 1,
            episode: item.episode,
            released: item.status === "released",
            availableAt: item.releaseAt ?? undefined,
          }
        : null,
    releaseProgress:
      activeNewEpisodeCount(progress) > 0
        ? { newEpisodeCount: activeNewEpisodeCount(progress) }
        : null,
  };
  const decision = continueWatchingService.titleDecision(match.titleId, signals);
  if (!decision.target) return undefined;
  return {
    state: decision.state as CalendarContinuationState,
    badge: decision.badge,
    playable: Boolean(decision.primaryAction),
    targetTitleId: decision.target.titleId,
    season: decision.target.season,
    episode: decision.target.episode,
  };
}

function toCalendarSearchResult(item: CatalogScheduleItem, calendar: CalendarItem): SearchResult {
  const year = item.releaseAt ? String(new Date(item.releaseAt).getFullYear()) : "";
  const rawTitleId = item.titleId.startsWith(`${item.source}:`)
    ? item.titleId.slice(item.source.length + 1)
    : item.titleId;
  return {
    id: item.titleId,
    type: item.type === "movie" ? "movie" : "series",
    ...(item.type === "anime" ? { isAnime: true } : {}),
    externalIds:
      item.source === "anilist"
        ? { anilistId: rawTitleId }
        : item.source === "tmdb"
          ? { tmdbId: rawTitleId }
          : undefined,
    title: item.titleName,
    year,
    overview: calendar.episodeTitle ?? "",
    posterPath: item.posterPath ?? null,
    metadataSource: `${item.via ?? (item.source === "anilist" ? "AniList" : "TMDB")} calendar`,
    rating: typeof item.averageScore === "number" ? item.averageScore / 10 : undefined,
    popularity: item.popularity,
    calendar,
    episodeCount: item.episode,
  };
}

function readArchivedScheduleWindow(
  container: CalendarContainer,
  nowMs: number,
): { readonly items: readonly CatalogScheduleItem[]; readonly cachedAtMs: number } | null {
  const archive = container.calendarArchive;
  if (!archive) return null;
  const start = new Date(nowMs - CALENDAR_PAST_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(nowMs + (CALENDAR_PAST_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000).toISOString();
  const entries = archive.listEntriesInWindow(start, end);
  const items = entries.flatMap((entry) => {
    const parsed = parseArchivedCalendarItem(entry.payloadJson);
    return parsed ? [parsed] : [];
  });
  if (items.length === 0) return null;
  const newest = entries.reduce((max, entry) => Math.max(max, Date.parse(entry.archivedAt)), 0);
  return { items, cachedAtMs: newest };
}

/**
 * Combine the freshly-fetched upcoming window with a rolling archive of the past
 * ~7 days. The release sources only return upcoming items, so we persist each
 * forward item keyed by (titleId, releaseAt); once its date passes it reappears
 * here as "past week" schedule. Pruned to the retention window on every load so
 * the archive cannot grow unbounded. Falls back to forward-only if no archive.
 */
function mergeArchivedPastWindow(
  container: CalendarContainer,
  forwardItems: readonly CatalogScheduleItem[],
  nowMs: number = Date.now(),
): readonly CatalogScheduleItem[] {
  const archive = container.calendarArchive;
  if (!archive) return forwardItems;

  const windowStartIso = new Date(
    nowMs - CALENDAR_PAST_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  archive.archive(
    forwardItems.flatMap((item) =>
      item.releaseAt
        ? [
            {
              titleId: item.titleId,
              releaseAt: item.releaseAt,
              mode: item.type,
              payloadJson: JSON.stringify(item),
            },
          ]
        : [],
    ),
  );

  const pastItems = archive.listInWindow(windowStartIso, nowIso).flatMap((payload) => {
    const parsed = parseArchivedCalendarItem(payload);
    return parsed ? [parsed] : [];
  });

  // Incidental cleanup — drop anything older than the retention window.
  archive.pruneBefore(windowStartIso);

  // Dedupe by title + release; the fresh forward copy wins over an archived one.
  const merged = new Map<string, CatalogScheduleItem>();
  for (const item of pastItems) merged.set(`${item.titleId}|${item.releaseAt ?? ""}`, item);
  for (const item of forwardItems) merged.set(`${item.titleId}|${item.releaseAt ?? ""}`, item);

  // Clamp the visible window to [now-7d, now+8d]. The forward sources can return
  // stray recently-aired items a little outside the upcoming window (e.g. one that
  // aired 8 days ago), which otherwise show as a lone, gappy past-day chip, and
  // the forward edge carries one extra day so an item dated "tomorrow" in the
  // provider's timezone does not fall off the far side. Items with no concrete
  // releaseAt (TBD) are always kept.
  return [...merged.values()].filter((item) => {
    if (!item.releaseAt) return true;
    const ms = Date.parse(item.releaseAt);
    return !Number.isFinite(ms) || isInCalendarWindow(ms, nowMs);
  });
}

function isInCalendarWindow(ms: number, nowMs: number): boolean {
  const dayMs = 24 * 60 * 60 * 1000;
  return (
    ms >= nowMs - CALENDAR_PAST_WINDOW_DAYS * dayMs &&
    ms <= nowMs + (CALENDAR_PAST_WINDOW_DAYS + 1) * dayMs
  );
}

function parseArchivedCalendarItem(payloadJson: string): CatalogScheduleItem | null {
  try {
    return JSON.parse(payloadJson) as CatalogScheduleItem;
  } catch {
    return null;
  }
}

interface UnifiedCalendarWindow {
  readonly items: readonly CatalogScheduleItem[];
  readonly unavailable: readonly CalendarLane[];
}

async function loadUnifiedCalendarWindow(
  timelineService: CalendarContainer["timelineService"],
  days: number,
  signal?: AbortSignal,
): Promise<UnifiedCalendarWindow> {
  // Content-kind aware: load anime + series + movie windows concurrently and merge.
  // allSettled keeps the calendar rendering even if ONE source fails — but it
  // must not turn "every source failed" or "the user cancelled" into a cheerful
  // empty week, which is what an unconditional flatMap of fulfilled values did.
  //
  // Only real source operations become tasks. A container without
  // `loadMovieReleaseWindow` contributes neither a success nor a failure, so a
  // placeholder `Promise.resolve([])` would have masked a total anime+series
  // outage as one fulfilled (empty) source.
  const lanes: CalendarLane[] = ["anime", "series"];
  const tasks: Promise<readonly CatalogScheduleItem[]>[] = [
    loadWindowForMode(timelineService, "anime", days, signal),
    loadWindowForMode(timelineService, "series", days, signal),
  ];
  if (
    "loadMovieReleaseWindow" in timelineService &&
    typeof timelineService.loadMovieReleaseWindow === "function"
  ) {
    lanes.push("movie");
    tasks.push(timelineService.loadMovieReleaseWindow(days, signal));
  }

  const settled = await Promise.allSettled(tasks);
  // Cancellation outranks every source outcome: allSettled completes normally
  // even when each source rejected because the caller aborted them.
  signal?.throwIfAborted();

  const fulfilled = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  if (fulfilled.length === 0) {
    throw new AggregateError(
      settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : [])),
      "Calendar sources unavailable",
    );
  }
  // A fulfilled empty array IS a real successful source response — an honestly
  // quiet week stays success.
  const unavailable = settled.flatMap((result, index) => {
    const lane = lanes[index];
    return result.status === "rejected" && lane ? [lane] : [];
  });
  return { items: fulfilled.flat(), unavailable };
}

async function loadWindowForMode(
  timelineService: CalendarContainer["timelineService"],
  mode: CatalogScheduleMode,
  days: number,
  signal?: AbortSignal,
): Promise<readonly CatalogScheduleItem[]> {
  if (
    "loadReleaseWindow" in timelineService &&
    typeof timelineService.loadReleaseWindow === "function"
  ) {
    return timelineService.loadReleaseWindow(mode, days, signal);
  }
  return timelineService.loadReleasingToday(mode, signal);
}

function compareCalendarItems(left: CatalogScheduleItem, right: CatalogScheduleItem): number {
  const leftTime = left.releaseAt ? Date.parse(left.releaseAt) : Number.MAX_SAFE_INTEGER;
  const rightTime = right.releaseAt ? Date.parse(right.releaseAt) : Number.MAX_SAFE_INTEGER;
  if (leftTime !== rightTime) return leftTime - rightTime;
  const popularityDelta = (right.popularity ?? 0) - (left.popularity ?? 0);
  if (popularityDelta !== 0) return popularityDelta;
  return left.titleName.localeCompare(right.titleName);
}
