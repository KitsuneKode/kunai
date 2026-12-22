import { expect, test } from "bun:test";

import {
  buildCalendarDaysFromOptions,
  buildCalendarErrorState,
  buildCalendarPreviewRailModel,
  buildCalendarRenderRows,
  calendarDayKeyFromGroup,
  calendarReleaseRowPresentation,
  calendarRowLineCost,
  windowCalendarRowsByLines,
  calendarPriorityBand,
  compactCalendarStatusLabel,
  computeCalendarRowLayout,
  deriveCalendarReleaseState,
  filterCalendarOptionsByType,
  formatCalendarRowTimeLabel,
  formatReleaseCountdown,
  hasProviderConfirmedAvailability,
  parsePreviewTimeTodayMs,
  resolveCalendarSelectedDayKey,
  buildCalendarEmptyState,
  calendarNotice,
  windowCalendarDayStrip,
} from "@/app-shell/calendar-ui.model";
import type { BrowseShellOption } from "@/app-shell/types";
import {
  buildCalendarItem,
  type CalendarContentKind,
  type CalendarReleasePrecision,
  type CalendarReleaseStatus,
} from "@/domain/calendar/calendar-item";
import type { SearchResult } from "@/domain/types";

/** Lightweight option for the day-strip/render-row tests (no structured item needed). */
function dayStripOption(partial: {
  label: string;
  previewGroup?: string;
  previewDayKey?: string;
  previewTime?: string;
  previewBadge?: string;
}): BrowseShellOption<SearchResult> {
  return {
    value: {
      id: partial.label,
      type: "series",
      title: partial.label,
      year: "2026",
      overview: "",
      posterPath: null,
    },
    label: partial.label,
    previewGroup: partial.previewGroup,
    previewDayKey: partial.previewDayKey,
    previewTime: partial.previewTime,
    previewBadge: partial.previewBadge,
  };
}

/** Builds a real structured calendar option via the production builder. */
function calOption(partial: {
  label: string;
  kind?: CalendarContentKind;
  releaseAt?: string | null;
  precision?: CalendarReleasePrecision;
  status?: CalendarReleaseStatus;
  inWatchlist?: boolean;
  providerConfirmed?: boolean;
  inHistory?: boolean;
  continuation?: ReturnType<typeof buildCalendarItem>["continuation"];
  episode?: number;
  season?: number;
  overview?: string;
  nowMs?: number;
}): BrowseShellOption<SearchResult> {
  const kind = partial.kind ?? "anime";
  const item = buildCalendarItem(
    {
      source: kind === "anime" ? "anilist" : "tmdb",
      titleId: partial.label,
      titleName: partial.label,
      type: kind,
      season: partial.season,
      episode: partial.episode,
      releaseAt: partial.releaseAt ?? null,
      releasePrecision: partial.precision ?? "timestamp",
      status: partial.status ?? "upcoming",
    },
    {
      nowMs: partial.nowMs ?? Date.now(),
      inWatchlist: partial.inWatchlist,
      inHistory: partial.inHistory,
      providerConfirmed: partial.providerConfirmed,
      continuation: partial.continuation,
    },
  );
  return {
    value: {
      id: partial.label,
      type: kind === "movie" ? "movie" : "series",
      title: partial.label,
      year: "2026",
      overview: partial.overview ?? "",
      posterPath: null,
      calendar: item,
    },
    label: partial.label,
    calendar: item,
    previewBody: partial.overview,
    previewBadge: item.display.badge,
  };
}

function todayAt(hour: number): string {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function daysAgoAt(days: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

test("calendarDayKeyFromGroup strips relative suffix", () => {
  expect(calendarDayKeyFromGroup("MON 19 · Today")).toBe("MON 19");
});

test("buildCalendarDaysFromOptions keeps ISO-dated days, deduped + chronological", () => {
  const options = [
    // Out of order on purpose + an undated (label-only) item that must be dropped.
    dayStripOption({ label: "C", previewGroup: "WED 3", previewDayKey: "2026-06-03" }),
    dayStripOption({ label: "A", previewGroup: "MON 1", previewDayKey: "2026-06-01" }),
    dayStripOption({ label: "A2", previewGroup: "MON 1", previewDayKey: "2026-06-01" }),
    dayStripOption({ label: "undated", previewGroup: "TBD" }),
    dayStripOption({ label: "B", previewGroup: "TUE 2 · Today", previewDayKey: "2026-06-02" }),
  ];
  const days = buildCalendarDaysFromOptions(options, true);
  expect(days.map((day) => day.key)).toEqual(["2026-06-01", "2026-06-02", "2026-06-03"]);
});

test("buildCalendarDaysFromOptions derives today from the ISO day key, not display copy", () => {
  const nowMs = Date.parse("2026-06-02T12:00:00.000Z");
  const days = buildCalendarDaysFromOptions(
    [
      dayStripOption({ label: "Yesterday", previewGroup: "MON 1", previewDayKey: "2026-06-01" }),
      // The persisted display label can be stale after midnight; the date key is authoritative.
      dayStripOption({ label: "Today", previewGroup: "TUE 2", previewDayKey: "2026-06-02" }),
    ],
    false,
    nowMs,
  );

  expect(days.find((day) => day.isToday)?.key).toBe("2026-06-02");
});

test("resolveCalendarSelectedDayKey keeps the requested date or defaults to today", () => {
  const days = [
    { key: "2026-06-01", label: "MON 1", isToday: false },
    { key: "2026-06-02", label: "TUE 2", isToday: true },
    { key: "2026-06-03", label: "WED 3", isToday: false },
  ];

  expect(resolveCalendarSelectedDayKey(days, "2026-06-03")).toBe("2026-06-03");
  expect(resolveCalendarSelectedDayKey(days, "2026-07-01")).toBe("2026-06-02");
  expect(resolveCalendarSelectedDayKey(days, null)).toBe("2026-06-02");
  expect(resolveCalendarSelectedDayKey([], null)).toBeNull();
});

test("windowCalendarDayStrip narrows to three days around today", () => {
  const options = [
    dayStripOption({ label: "A", previewGroup: "MON 1", previewDayKey: "2026-06-01" }),
    dayStripOption({ label: "B", previewGroup: "TUE 2 · Today", previewDayKey: "2026-06-02" }),
    dayStripOption({ label: "C", previewGroup: "WED 3", previewDayKey: "2026-06-03" }),
    dayStripOption({ label: "D", previewGroup: "THU 4", previewDayKey: "2026-06-04" }),
  ];
  const days = buildCalendarDaysFromOptions(options);
  const windowed = windowCalendarDayStrip(days, null, true);
  expect(windowed.windowDays.map((day) => day.key)).toEqual([
    "2026-06-01",
    "2026-06-02",
    "2026-06-03",
  ]);
});

test("filterCalendarOptionsByType keeps anime rows on Anime tab", () => {
  const options = [
    calOption({ label: "Anime", kind: "anime", releaseAt: todayAt(20) }),
    calOption({ label: "TV", kind: "series", releaseAt: todayAt(20), precision: "date" }),
  ];
  const filtered = filterCalendarOptionsByType(options, "Anime");
  expect(filtered.map((row) => row.label)).toEqual(["Anime"]);
});

test("filterCalendarOptionsByType keeps watchlist rows on Tracked tab", () => {
  const options = [
    calOption({ label: "Tracked", releaseAt: todayAt(20), inWatchlist: true }),
    calOption({ label: "Other", releaseAt: todayAt(20) }),
  ];
  const filtered = filterCalendarOptionsByType(options, "Tracked");
  expect(filtered.map((row) => row.label)).toEqual(["Tracked"]);
});

test("filterCalendarOptionsByType keeps watched rows on Tracked tab", () => {
  const options = [
    calOption({ label: "Watched", releaseAt: todayAt(20), inHistory: true }),
    calOption({ label: "Other", releaseAt: todayAt(20) }),
  ];
  const filtered = filterCalendarOptionsByType(options, "Tracked");
  expect(filtered.map((row) => row.label)).toEqual(["Watched"]);
});

test("Tracked tab dedupes a title to one row — its next upcoming airing", () => {
  const now = Date.now();
  const aired = new Date(now - 86_400_000).toISOString();
  const upcoming = new Date(now + 86_400_000).toISOString();
  const options = [
    calOption({ label: "Warrior", inWatchlist: true, releaseAt: aired, episode: 10, nowMs: now }),
    calOption({
      label: "Warrior",
      inWatchlist: true,
      releaseAt: upcoming,
      episode: 11,
      nowMs: now,
    }),
    calOption({ label: "Other", inWatchlist: true, releaseAt: upcoming, episode: 1, nowMs: now }),
  ];
  const tracked = filterCalendarOptionsByType(options, "Tracked", now);
  expect(tracked.filter((o) => o.value.id === "Warrior")).toHaveLength(1);
  expect(tracked).toHaveLength(2);
  const warrior = tracked.find((o) => o.value.id === "Warrior");
  expect(warrior?.value.calendar?.releaseAt).toBe(upcoming);
});

test("Tracked tab falls back to the latest aired when nothing is upcoming", () => {
  const now = Date.now();
  const older = new Date(now - 2 * 86_400_000).toISOString();
  const newer = new Date(now - 86_400_000).toISOString();
  const options = [
    calOption({ label: "Done", inWatchlist: true, releaseAt: older, episode: 1, nowMs: now }),
    calOption({ label: "Done", inWatchlist: true, releaseAt: newer, episode: 2, nowMs: now }),
  ];
  const tracked = filterCalendarOptionsByType(options, "Tracked", now);
  expect(tracked).toHaveLength(1);
  expect(tracked[0]?.value.calendar?.releaseAt).toBe(newer);
});

test("deriveCalendarReleaseState treats today's catalog released as resolving", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: todayAt(9),
    precision: "date",
    status: "released",
  });
  expect(deriveCalendarReleaseState(option)).toBe("resolving");
});

test("deriveCalendarReleaseState treats past released rows as missed until provider confirms", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: daysAgoAt(3, 9),
    precision: "date",
    status: "released",
  });
  expect(deriveCalendarReleaseState(option)).toBe("missed");
});

test("deriveCalendarReleaseState reserves available for provider-confirmed rows", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: daysAgoAt(1, 9),
    precision: "date",
    status: "released",
    providerConfirmed: true,
  });
  expect(hasProviderConfirmedAvailability(option)).toBe(true);
  expect(deriveCalendarReleaseState(option)).toBe("available");
});

test("deriveCalendarReleaseState separates continuation-ready from provider availability", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: daysAgoAt(1, 9),
    precision: "date",
    status: "released",
    continuation: {
      state: "new-episodes",
      badge: "1 new",
      playable: true,
      targetTitleId: "show",
      season: 1,
      episode: 2,
    },
  });
  expect(hasProviderConfirmedAvailability(option)).toBe(false);
  expect(deriveCalendarReleaseState(option)).toBe("continue-ready");
  expect(calendarReleaseRowPresentation(option).label).toBe("continue · 1 new");
});

test("deriveCalendarReleaseState uses countdown for future airing-today timestamps", () => {
  const d = new Date();
  d.setHours(8, 0, 0, 0);
  const now = d.getTime();
  const option = calOption({
    label: "Show",
    releaseAt: todayAt(21),
    precision: "timestamp",
    status: "upcoming",
    nowMs: now,
  });
  expect(deriveCalendarReleaseState(option, now)).toBe("countdown");
});

test("formatReleaseCountdown prefers hours and minutes under one day", () => {
  expect(formatReleaseCountdown(3 * 60 * 60_000 + 20 * 60_000)).toBe("in 3h 20m");
});

test("formatReleaseCountdown uses days and hours at or above one day", () => {
  expect(formatReleaseCountdown(32 * 60 * 60_000 + 16 * 60_000)).toBe("in 1d 8h");
  expect(formatReleaseCountdown(49 * 60 * 60_000 + 40 * 60_000)).toBe("in 2d 1h");
  expect(formatReleaseCountdown(48 * 60 * 60_000)).toBe("in 2d");
});

test("parsePreviewTimeTodayMs parses 12-hour clock labels", () => {
  const noon = parsePreviewTimeTodayMs("12:30 PM", Date.parse("2026-05-23T08:00:00"));
  expect(noon).not.toBeNull();
  expect(new Date(noon ?? 0).getHours()).toBe(12);
});

test("parsePreviewTimeTodayMs rejects invalid clock labels", () => {
  expect(parsePreviewTimeTodayMs("25:99", Date.parse("2026-05-23T08:00:00"))).toBeNull();
});

test("buildCalendarRenderRows emits unified timestamp rows without band headers", () => {
  const options = [
    dayStripOption({ label: "Late", previewGroup: "MON 1", previewTime: "9:00 PM" }),
    dayStripOption({ label: "Also Late", previewGroup: "MON 1", previewTime: "9:00 PM" }),
    dayStripOption({ label: "Unknown", previewGroup: "MON 1" }),
  ];
  const rows = buildCalendarRenderRows(options, 0, options.length);
  expect(rows[0]?.timeLabel).toBe("9 PM");
  expect(rows[1]?.timeLabel).toBe("9 PM");
  expect(rows[2]?.timeLabel).toBe("TBD");
});

test("emits a weekTag (not a separate week header) when the week changes", () => {
  const nowMs = Date.parse("2026-06-11T00:00:00");
  const options = [
    dayStripOption({ label: "A", previewGroup: "2026-06-11", previewDayKey: "2026-06-11" }),
    dayStripOption({ label: "B", previewGroup: "2026-06-18", previewDayKey: "2026-06-18" }),
  ];
  const rows = buildCalendarRenderRows(options, 0, options.length, nowMs, null, false);

  // Week field is now a tag string on the day-header row, not a separate band.
  expect(rows[0]).not.toHaveProperty("showWeekHeader");
  expect(rows[0]!.showDayHeader).toBe(true);
  // Second row crosses into a new week → carries a non-null weekTag with its day header.
  expect(rows[1]!.showDayHeader).toBe(true);
  expect(rows[1]!.weekTag).toBe("next week");
  // First row's week tag may be present ("this week") or null; it must never duplicate the day band.
  expect(typeof rows[0]!.weekTag === "string" || rows[0]!.weekTag === null).toBe(true);
});

test("weekTag derives from the ISO day key, never echoing the display day label", () => {
  const nowMs = Date.parse("2026-06-11T00:00:00");
  // groupLabel is a DISPLAY label ("THU 11"); the ISO key lives in previewDayKey.
  const options = [
    dayStripOption({ label: "A", previewGroup: "THU 11", previewDayKey: "2026-06-11" }),
    dayStripOption({ label: "B", previewGroup: "THU 18", previewDayKey: "2026-06-18" }),
  ];
  const rows = buildCalendarRenderRows(options, 0, options.length, nowMs, null, false);

  expect(rows[0]!.dayHeaderLabel).toBe("THU 11");
  // Current week stays untagged (no "this week" noise next to today).
  expect(rows[0]!.weekTag).toBeNull();
  // Next week is tagged with a real week label — NOT a lowercased day label.
  expect(rows[1]!.dayHeaderLabel).toBe("THU 18");
  expect(rows[1]!.weekTag).toBe("next week");
  expect(rows[1]!.weekTag).not.toBe("thu 18");
});

test("calendarRowLineCost counts headers as extra lines", () => {
  const base = {
    option: dayStripOption({ label: "X" }),
    optionIndex: 0,
    timeLabel: "6 PM",
    episodeCode: "E1",
    statusLabel: "resolving",
    statusColor: "#fff",
    statusDim: true,
    statusGlyph: "·",
    weekTag: null as string | null,
    showDayHeader: false,
    dayHeaderLabel: null as string | null,
    showForYouHeaderOnce: false,
    isNew: false,
    tracked: false,
  };
  expect(calendarRowLineCost(base)).toBe(1);
  expect(calendarRowLineCost({ ...base, showDayHeader: true, dayHeaderLabel: "THU 11" })).toBe(3);
  expect(calendarRowLineCost({ ...base, showForYouHeaderOnce: true })).toBe(3);
});

test("windowCalendarRowsByLines keeps the selected row inside the line budget", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    option: dayStripOption({ label: `row-${i}` }),
    optionIndex: i,
    timeLabel: "6 PM",
    episodeCode: "E1",
    statusLabel: "resolving",
    statusColor: "#fff",
    statusDim: true,
    statusGlyph: "·",
    weekTag: null as string | null,
    showDayHeader: i % 5 === 0,
    dayHeaderLabel: i % 5 === 0 ? "DAY" : null,
    showForYouHeaderOnce: false,
    isNew: false,
    tracked: false,
  }));
  const { start, end } = windowCalendarRowsByLines(rows, 22, 10);
  expect(start).toBeLessThanOrEqual(22);
  expect(end).toBeGreaterThan(22);
  const lines = rows.slice(start, end).reduce((sum, r) => sum + calendarRowLineCost(r), 0);
  expect(lines).toBeLessThanOrEqual(10);
});

test("windowCalendarRowsByLines keeps a stable window while selection moves inside it", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    option: dayStripOption({ label: `row-${i}` }),
    optionIndex: i,
    timeLabel: "6 PM",
    episodeCode: "E1",
    statusLabel: "resolving",
    statusColor: "#fff",
    statusDim: true,
    statusGlyph: "·",
    weekTag: null as string | null,
    showDayHeader: false,
    dayHeaderLabel: null as string | null,
    showForYouHeaderOnce: false,
    isNew: false,
    tracked: false,
  }));

  // Walk the selection down from the top: the window must not move until the
  // selection reaches its bottom edge, and then advance by exactly one row.
  let window = windowCalendarRowsByLines(rows, 0, 8);
  expect(window.start).toBe(0);
  for (let selected = 1; selected < 12; selected += 1) {
    const next = windowCalendarRowsByLines(rows, selected, 8, window.start);
    if (selected < window.end) {
      expect(next.start).toBe(window.start);
    } else {
      expect(next.start).toBe(window.start + 1);
    }
    expect(selected).toBeGreaterThanOrEqual(next.start);
    expect(selected).toBeLessThan(next.end);
    window = next;
  }

  // Crossing the top edge puts the selection at the first visible row.
  const scrolledUp = windowCalendarRowsByLines(rows, 1, 8, 5);
  expect(scrolledUp.start).toBe(1);
});

test("windowCalendarRowsByLines back-fills the window at the end of the list", () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    option: dayStripOption({ label: `row-${i}` }),
    optionIndex: i,
    timeLabel: "6 PM",
    episodeCode: "E1",
    statusLabel: "resolving",
    statusColor: "#fff",
    statusDim: true,
    statusGlyph: "·",
    weekTag: null as string | null,
    showDayHeader: false,
    dayHeaderLabel: null as string | null,
    showForYouHeaderOnce: false,
    isNew: false,
    tracked: false,
  }));
  // Selecting the last row with a stale window start keeps the screen full
  // instead of rendering a single row at the top.
  const window = windowCalendarRowsByLines(rows, 9, 6, 0);
  expect(window.end).toBe(10);
  expect(window.end - window.start).toBe(6);
  expect(window.start).toBeLessThanOrEqual(9);
});

test("calendarPriorityBand prefers tracked titles in for-you", () => {
  const tracked = calOption({ label: "Tracked", releaseAt: todayAt(20), inWatchlist: true });
  const watched = calOption({ label: "Watched", releaseAt: todayAt(20), inHistory: true });
  const other = calOption({
    label: "Other",
    releaseAt: todayAt(20),
    precision: "date",
    status: "upcoming",
  });
  expect(calendarPriorityBand(tracked)).toBe("for-you");
  expect(calendarPriorityBand(watched)).toBe("for-you");
  expect(calendarPriorityBand(other)).toBe("also-today");
});

test("buildCalendarPreviewRailModel distinguishes watch-history tracking", () => {
  const option = calOption({
    label: "Watched",
    releaseAt: todayAt(20),
    inHistory: true,
  });
  const model = buildCalendarPreviewRailModel(option, "none");
  expect(model?.facts).toContainEqual({
    label: "Tracked",
    value: "watch history",
    tone: "success",
  });
});

test("buildCalendarPreviewRailModel avoids watch-now copy for resolving rows", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: todayAt(9),
    precision: "date",
    status: "released",
    overview: "S01E02",
  });
  const model = buildCalendarPreviewRailModel(option, "none");
  expect(model?.overview).toContain("will not offer playback until a provider source is available");
  expect(model?.facts.some((fact) => fact.value.includes("Watch now"))).toBe(false);
});

test("buildCalendarPreviewRailModel explains continuation-ready rows", () => {
  const option = calOption({
    label: "Show",
    kind: "series",
    releaseAt: daysAgoAt(1, 9),
    precision: "date",
    status: "released",
    continuation: {
      state: "new-episodes",
      badge: "1 new",
      playable: true,
      targetTitleId: "show",
      season: 1,
      episode: 2,
    },
  });
  const model = buildCalendarPreviewRailModel(option, "none");
  expect(model?.overview).toContain("same continuation decision as History's Continue tab");
  expect(model?.facts).toContainEqual({
    label: "Action",
    value: "Enter to continue",
    tone: "muted",
  });
});

test("buildCalendarErrorState offers catalog refresh without provider lookup", () => {
  const model = buildCalendarErrorState("network failed");
  expect(model.actions?.[0]).toMatchObject({
    id: "retry-calendar",
    detail: "Retry catalog metadata without touching providers",
  });
});

test("formatCalendarRowTimeLabel compacts clock times for the schedule column", () => {
  expect(formatCalendarRowTimeLabel("9:00 PM")).toBe("9 PM");
  expect(formatCalendarRowTimeLabel("9:30 PM")).toBe("9:30p");
  expect(formatCalendarRowTimeLabel(null)).toBe("TBD");
});

test("compactCalendarStatusLabel shortens aired copy for narrow status cells", () => {
  expect(compactCalendarStatusLabel("aired · resolving", 12)).toBe("resolving");
  expect(compactCalendarStatusLabel("· aired · not available", 14)).toBe("not available");
});

test("computeCalendarRowLayout keeps a fixed episode slot for column alignment", () => {
  expect(computeCalendarRowLayout(80).episodeWidth).toBe(8);
  expect(computeCalendarRowLayout(80).timeWidth).toBe(7);
});

test("the schedule notice keeps its age and missing sources, not the item count", () => {
  expect(calendarNotice("12 releases · cached 3h ago · anime schedule unavailable")).toBe(
    "cached 3h ago, anime schedule unavailable",
  );
  expect(calendarNotice("12 releases this week")).toBe("");
});

test("an empty schedule repeats the loader's own reason", () => {
  const offline = "No cached schedule offline.";
  expect(buildCalendarEmptyState("today", offline).detail).toBe(offline);
  expect(buildCalendarEmptyState("today").detail).not.toBe(offline);
});
