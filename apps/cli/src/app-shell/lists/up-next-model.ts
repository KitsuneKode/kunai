// Up Next in the order it will really play
//
// What you started keeps going, then Up Next. The one exception is a row put
// in front on purpose. The series on screen gets a row of its own, so the rule
// is something you see and can move things around, not something you read.

import { INTERRUPTING_QUEUE_PRIORITY } from "@/domain/queue/QueuePlanner";
import type { QueueEntry } from "@/services/storage/storage-read-models";

/** The series on screen, standing where its next episode plays. */
export type RunningSeries = {
  readonly titleId: string;
  readonly title: string;
  /** "S1 E6". */
  readonly part: string | undefined;
  /** What Next goes past, or that the next episode is filler itself. */
  readonly note?: string;
  readonly mediaKind: string;
};

export type UpNextItem =
  | { readonly kind: "row"; readonly id: string; readonly entry: QueueEntry }
  | { readonly kind: "series"; readonly id: string; readonly series: RunningSeries };

export const SERIES_ROW = "series-on-screen";

function isAhead(entry: QueueEntry): boolean {
  return entry.priority >= INTERRUPTING_QUEUE_PRIORITY;
}

export function upNextItems(
  waiting: readonly QueueEntry[],
  series: RunningSeries | null,
): readonly UpNextItem[] {
  const rows = waiting.map((entry): UpNextItem => ({ kind: "row", id: entry.id, entry }));
  if (!series) return rows;
  const ahead = waiting.filter(isAhead).length;
  return [
    ...rows.slice(0, ahead),
    { kind: "series", id: SERIES_ROW, series },
    ...rows.slice(ahead),
  ];
}

/** The headings that say why the order is what it is. */
export function upNextGroups(items: readonly UpNextItem[]): ReadonlyMap<string, string> {
  const at = items.findIndex((item) => item.kind === "series");
  const series = items[at];
  const after = series?.kind === "series" ? `After ${series.series.title}` : "Then";
  return new Map(
    items.map((item, index) => [
      item.id,
      index === 0 ? "Next" : at >= 0 && index > at ? after : "Then",
    ]),
  );
}

/** What a move means for the queue: its order, and how many play before the series. */
export function upNextArrangement(
  items: readonly UpNextItem[],
  ids: readonly string[],
  moved: string,
): { readonly ids: readonly string[]; readonly ahead: number } {
  const rows = ids.filter((id) => id !== SERIES_ROW);
  const seriesAt = ids.indexOf(SERIES_ROW);
  if (seriesAt >= 0) return { ids: rows, ahead: seriesAt };
  // Nothing is playing. A row moved in among the ones put in front joins them,
  // and one moved out leaves them, so their order holds once a series starts.
  const entries = items.flatMap((item) => (item.kind === "row" ? [item.entry] : []));
  const ahead = entries.filter(isAhead).length;
  const wasAhead = entries.some((entry) => entry.id === moved && isAhead(entry));
  const to = rows.indexOf(moved);
  if (!wasAhead && to < ahead) return { ids: rows, ahead: ahead + 1 };
  if (wasAhead && to >= ahead) return { ids: rows, ahead: ahead - 1 };
  return { ids: rows, ahead };
}

export function shuffled<T>(items: readonly T[], random: () => number = Math.random): readonly T[] {
  const next = [...items];
  for (let last = next.length - 1; last > 0; last -= 1) {
    const pick = Math.floor(random() * (last + 1));
    const a = next[last];
    const b = next[pick];
    if (a === undefined || b === undefined) continue;
    next[last] = b;
    next[pick] = a;
  }
  return next;
}
