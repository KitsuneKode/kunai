// Turns new notices into desktop notices: off until asked for, one per batch

import type { DesktopNotice } from "@/infra/os/desktop-notice";
import type { NotificationRecord } from "@kunai/storage";

export type DesktopNoticesDeps = {
  /** Read each time, so the setting works at once in both directions. */
  readonly enabled: () => boolean;
  /** More downloads still to come: hold theirs and say it once at the end. */
  readonly downloadsRunning: () => boolean;
  readonly show: (notice: DesktopNotice) => void;
};

const DOWNLOAD_KINDS: ReadonlySet<string> = new Set(["download-complete", "download-failed"]);

const NAMES_SHOWN = 3;

export class DesktopNotices {
  private held: NotificationRecord[] = [];

  constructor(private readonly deps: DesktopNoticesDeps) {}

  add(records: readonly NotificationRecord[]): void {
    if (!this.deps.enabled()) {
      this.held = [];
      return;
    }
    const downloads = records.filter((record) => DOWNLOAD_KINDS.has(record.kind));
    const rest = records.filter((record) => !DOWNLOAD_KINDS.has(record.kind));
    if (downloads.length > 0) {
      this.held.push(...downloads);
      if (!this.deps.downloadsRunning()) this.flushDownloads();
    }
    for (const kind of new Set(rest.map((record) => record.kind))) {
      this.deps.show(describeNotices(rest.filter((record) => record.kind === kind)));
    }
  }

  private flushDownloads(): void {
    const { held } = this;
    this.held = [];
    for (const kind of DOWNLOAD_KINDS) {
      const records = held.filter((record) => record.kind === kind);
      if (records.length > 0) this.deps.show(describeNotices(records));
    }
  }
}

const COUNTED: Readonly<Record<string, string>> = {
  "new-episode": "new episodes",
  "download-complete": "downloads finished",
  "download-failed": "downloads did not finish",
};

/** One notice as it is; several of a kind as a count and the names. */
export function describeNotices(
  records: readonly Pick<NotificationRecord, "kind" | "title" | "body">[],
): DesktopNotice {
  const [first] = records;
  if (!first) return { title: "", body: "" };
  if (records.length === 1) return { title: first.title, body: first.body };
  const names = [...new Set(records.map((record) => record.title))];
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  const more = names.length - NAMES_SHOWN;
  return {
    title: `${records.length} ${COUNTED[first.kind] ?? "new notices"}`,
    body: more > 0 ? `${shown} and ${more} more` : shown,
  };
}
