// Downloads as titles you can play and jobs you can follow

import { isFinished } from "@/services/continuation/history-progress";
import type { OfflineLibraryGroup } from "@/services/offline/offline-library";
import type { DownloadJobRecord, HistoryProgress } from "@/services/storage/storage-read-models";

import { minutesLeft, watchedShare } from "../stage/home-titles";
import type { ListRow } from "./list-model";
import { episodeLabel, kindLabel, plural, sentence, sizeLabel, whenLabel } from "./list-words";

export type DownloadedEntry = OfflineLibraryGroup["entries"][number];

export type DownloadLive = {
  readonly speedLabel?: string;
  readonly etaLabel?: string;
};

export function jobPart(job: DownloadJobRecord): string | undefined {
  if (job.contentType === "movie" || job.mediaKind === "movie" || job.mediaKind === "video") {
    return undefined;
  }
  // Anime files are numbered straight through; their season is a placeholder.
  return episodeLabel({
    season: job.mediaKind === "anime" ? undefined : job.season,
    episode: job.episode,
  });
}

function jobArt(job: DownloadJobRecord): ListRow["art"] {
  return {
    titleId: job.titleId,
    titleType: job.mediaKind === "video" ? undefined : job.contentType,
    externalIds: job.externalIds,
    isAnime: job.mediaKind === "anime",
    posterUrl: job.posterUrl,
  };
}

export function historyFor(
  job: DownloadJobRecord,
  history: readonly HistoryProgress[],
): HistoryProgress | undefined {
  const rows = history.filter((row) => row.titleId === job.titleId);
  if (job.episode === undefined || job.contentType === "movie") return rows[0];
  return rows.find(
    (row) =>
      row.episode === job.episode &&
      (job.mediaKind === "anime" || (row.season ?? 1) === (job.season ?? 1)),
  );
}

export type DownloadedTitle = {
  readonly group: OfflineLibraryGroup;
  /** Oldest episode first. */
  readonly entries: readonly DownloadedEntry[];
  readonly watched: number;
  /** What Enter plays, and how far in it is. */
  readonly next: { readonly entry: DownloadedEntry; readonly resume?: HistoryProgress } | undefined;
};

export function downloadedTitle(
  group: OfflineLibraryGroup,
  history: readonly HistoryProgress[],
): DownloadedTitle {
  const entries = [...group.entries].sort(
    (left, right) =>
      (left.job.season ?? 1) - (right.job.season ?? 1) ||
      (left.job.episode ?? 0) - (right.job.episode ?? 0),
  );
  const ready = entries.filter((entry) => entry.status === "ready");
  const seen = new Map(ready.map((entry) => [entry, historyFor(entry.job, history)]));
  const finished = (entry: DownloadedEntry) => {
    const row = seen.get(entry);
    return row !== undefined && isFinished(row);
  };
  const started = ready
    .filter((entry) => seen.get(entry) !== undefined && !finished(entry))
    .sort((left, right) =>
      (seen.get(right)?.updatedAt ?? "").localeCompare(seen.get(left)?.updatedAt ?? ""),
    )[0];
  const lastFinished = ready.findLastIndex(finished);
  const next =
    started ??
    ready.slice(lastFinished + 1).find((entry) => !finished(entry)) ??
    ready.find((entry) => !finished(entry)) ??
    ready[0];
  return {
    group,
    entries,
    watched: ready.filter(finished).length,
    next: next ? { entry: next, resume: next === started ? seen.get(next) : undefined } : undefined,
  };
}

export function downloadedRow(title: DownloadedTitle, now: number): ListRow {
  const { group, entries, watched, next } = title;
  const single = entries.length === 1 ? entries[0] : undefined;
  const missing =
    group.issueCount > 0
      ? group.issueCount === entries.length && entries.length === 1
        ? "The file is missing"
        : `${plural(group.issueCount, "file")} missing`
      : "";
  const count = single
    ? watched > 0
      ? "Watched"
      : ""
    : [plural(entries.length, "episode"), watched > 0 ? `${watched} watched` : ""]
        .filter(Boolean)
        .join(", ");
  const left = next?.resume ? minutesLeft(next.resume) : undefined;
  const facts = [count, left ?? "", missing].filter(Boolean).join(", ");
  const size = group.totalSize ? sizeLabel(group.totalSize) : undefined;
  const saved = whenLabel(group.latestCompletedAt, now);
  return {
    title: group.titleName,
    part: single ? jobPart(single.job) : undefined,
    end: size,
    kind: kindLabel(group.mediaKind),
    facts,
    tone: missing ? "warn" : watched > 0 && watched === entries.length ? "done" : undefined,
    progress: next?.resume ? watchedShare(next.resume) : undefined,
    quiet: !missing && entries.length > 0 && watched === entries.length,
    art: entries[0] ? jobArt(entries[0].job) : undefined,
    about: [facts, `${size ? `${size}, ` : ""}downloaded ${saved}`].filter(Boolean),
  };
}

export function episodeRow(entry: DownloadedEntry, history: readonly HistoryProgress[]): ListRow {
  const row = historyFor(entry.job, history);
  const done = row !== undefined && isFinished(row);
  const missing = entry.status !== "ready";
  const facts = missing
    ? "The file is missing"
    : done
      ? "Watched"
      : row
        ? (minutesLeft(row) ?? "Just started")
        : "Not watched";
  return {
    title: jobPart(entry.job) ?? entry.job.titleName,
    end: entry.job.fileSize ? sizeLabel(entry.job.fileSize) : undefined,
    facts,
    tone: missing ? "warn" : done ? "done" : undefined,
    progress: row && !done && !missing ? watchedShare(row) : undefined,
    quiet: done,
    art: jobArt(entry.job),
    about: [facts],
  };
}

export type JobGroup = "Downloading" | "Waiting" | "Did not finish";

export function jobGroup(job: DownloadJobRecord): JobGroup {
  if (job.status === "running") return "Downloading";
  return job.status === "queued" ? "Waiting" : "Did not finish";
}

const FAILURES: Readonly<Record<string, string>> = {
  network: "The connection dropped",
  "http-server": "The source had a problem",
  "http-client": "The source does not have it any more",
  "http-auth": "The source refused it",
  "disk-full": "The disk is full",
  "artifact-missing": "The file is not on the disk any more",
  "artifact-invalid": "The file arrived broken",
  "artifact-timeout": "The file could not be checked in time",
  unsupported: "This source cannot be downloaded",
  protocol: "This source cannot be downloaded",
  "unsafe-url": "This source cannot be downloaded",
  "ytdlp-config": "yt-dlp could not run",
};

function whyItFailed(job: DownloadJobRecord): string {
  if (/\b429\b|too many requests/i.test(job.errorMessage ?? "")) return "The source is busy";
  const known = FAILURES[job.failureKind ?? ""];
  if (known) return known;
  const [first = ""] = (job.errorMessage ?? "").split("\n");
  const said = first.replace(/^ERROR:\s*(\[[^\]]*\]\s*)?/i, "").trim();
  return said ? sentence(said) : "It did not finish";
}

export function jobRow(
  job: DownloadJobRecord,
  live: DownloadLive | undefined,
  online: boolean,
): ListRow {
  const base = {
    title: job.titleName,
    part: jobPart(job),
    kind: kindLabel(job.mediaKind),
    art: jobArt(job),
  };
  if (job.status === "running") {
    const percent = Math.max(0, Math.min(100, Math.round(job.progressPercent ?? 0)));
    const facts = [`${percent}%`, live?.speedLabel, live?.etaLabel ? `${live.etaLabel} left` : ""]
      .filter(Boolean)
      .join(", ");
    return { ...base, facts, progress: percent / 100, about: [facts] };
  }
  if (job.status === "queued") {
    const lowSpace = /space|safety reserve|volume filled/i.test(job.errorMessage ?? "");
    const facts = lowSpace
      ? "Waiting for more space on this disk"
      : online
        ? "Waiting its turn"
        : "Waiting for a connection";
    const said = job.errorMessage?.trim();
    return { ...base, facts, about: said && said !== facts ? [facts, said] : [facts] };
  }
  const stopped = job.status === "aborted";
  const why = stopped ? "You stopped it" : whyItFailed(job);
  // The tool's own words help someone who knows them; the row does without.
  const said = stopped ? undefined : job.errorMessage?.trim();
  return {
    ...base,
    facts: why,
    tone: stopped ? undefined : "danger",
    about: said && said !== why ? [why, said] : [why],
  };
}
