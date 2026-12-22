// The few phrases every list shares

import type { ListTint } from "./list-model";

const DAY_MS = 86_400_000;

export type KindLabel = { readonly label: string; readonly tint: ListTint };

const KINDS: Readonly<Record<string, KindLabel>> = {
  anime: { label: "Anime", tint: "anime" },
  movie: { label: "Film", tint: "movie" },
  series: { label: "Series", tint: "series" },
  video: { label: "Video", tint: "video" },
};

export function kindLabel(mediaKind: string): KindLabel {
  return KINDS[mediaKind] ?? { label: "Series", tint: "series" };
}

/** "S1 E5", "E13" when the source counts straight through, nothing for a film. */
export function episodeLabel(item: {
  readonly contentType?: "movie" | "series";
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
}): string | undefined {
  if (item.contentType === "movie") return undefined;
  const episode = item.episode ?? item.absoluteEpisode;
  if (episode === undefined) return item.season === undefined ? undefined : `S${item.season}`;
  return item.season === undefined ? `E${episode}` : `S${item.season} E${episode}`;
}

function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whole calendar days between two moments, on this machine's clock. */
export function daysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / DAY_MS);
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DATE_YEAR = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const MONTH = new Intl.DateTimeFormat(undefined, { month: "long" });
const MONTH_YEAR = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/** When something in the past happened, as short as it can be said. */
export function whenLabel(iso: string | undefined, now: number): string {
  const at = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(at)) return "";
  const days = daysBetween(at, now);
  if (days <= 0) return TIME.format(at);
  if (days === 1) return "yesterday";
  if (days < 7) return WEEKDAY.format(at);
  return new Date(at).getFullYear() === new Date(now).getFullYear()
    ? DATE.format(at)
    : DATE_YEAR.format(at);
}

/** The same under a day's own heading, which has already said which day. */
export function dayLabel(iso: string, now: number): string {
  const at = Date.parse(iso);
  return Number.isFinite(at) && daysBetween(at, now) === 1 ? TIME.format(at) : whenLabel(iso, now);
}

/** The heading a past date falls under. */
export function dayGroup(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "Earlier";
  const days = daysBetween(at, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  const date = new Date(at);
  const today = new Date(now);
  if (date.getFullYear() !== today.getFullYear()) return MONTH_YEAR.format(at);
  return date.getMonth() === today.getMonth() ? "Earlier this month" : MONTH.format(at);
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** "4.1 GB", "620 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 100 * GB ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
