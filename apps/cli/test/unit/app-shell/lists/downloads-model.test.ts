import { expect, test } from "bun:test";

import {
  downloadedRow,
  downloadedTitle,
  jobGroup,
  jobRow,
  type DownloadedEntry,
} from "@/app-shell/lists/downloads-model";
import type { OfflineLibraryGroup } from "@/services/offline/offline-library";
import type { DownloadJobRecord, HistoryProgress } from "@/services/storage/storage-read-models";

function job(patch: Partial<DownloadJobRecord>): DownloadJobRecord {
  // SAFETY: only the fields a row reads.
  return {
    id: "job",
    titleId: "tmdb:1",
    titleName: "Dark",
    mediaKind: "series",
    contentType: "series",
    status: "completed",
    ...patch,
  } as DownloadJobRecord;
}

function title(
  entries: readonly { episode: number; missing?: boolean }[],
  seen: readonly { episode: number; at: number }[],
) {
  const list = entries.map(({ episode, missing }) => ({
    status: missing ? "missing" : "ready",
    job: job({ id: `e${episode}`, season: 1, episode, fileSize: 1_000_000 }),
  }));
  // SAFETY: only the fields the model reads.
  const group = {
    key: "dark",
    titleId: "tmdb:1",
    titleName: "Dark",
    mediaKind: "series",
    contentType: "series",
    entries: list,
    issueCount: list.filter((entry) => entry.status !== "ready").length,
    totalSize: 3_000_000,
    latestCompletedAt: "2026-05-17T00:00:00.000Z",
  } as unknown as OfflineLibraryGroup;
  const history = seen.map(
    ({ episode, at }, index) =>
      // SAFETY: only the fields the model reads.
      ({
        titleId: "tmdb:1",
        season: 1,
        episode,
        positionSeconds: at * 1200,
        durationSeconds: 1200,
        completed: at === 1,
        updatedAt: `2026-05-17T0${index}:00:00.000Z`,
      }) as HistoryProgress,
  );
  return downloadedTitle(group, history);
}

const playing = (entry: DownloadedEntry | undefined) => entry?.job.episode;

test("Enter plays the episode you are in, else the one after the last you finished", () => {
  const files = [{ episode: 3 }, { episode: 1 }, { episode: 2 }];
  expect(playing(title(files, []).next?.entry)).toBe(1);
  expect(playing(title(files, [{ episode: 1, at: 1 }]).next?.entry)).toBe(2);
  const midway = title(files, [
    { episode: 1, at: 1 },
    { episode: 3, at: 0.5 },
  ]);
  expect(playing(midway.next?.entry)).toBe(3);
  expect(midway.next?.resume?.episode).toBe(3);
});

test("a file that went missing is never the one offered", () => {
  const dark = title([{ episode: 1, missing: true }, { episode: 2 }], []);
  expect(playing(dark.next?.entry)).toBe(2);
  expect(downloadedRow(dark, Date.parse("2026-05-18T00:00:00.000Z"))).toMatchObject({
    facts: "2 episodes, 1 file missing",
    tone: "warn",
  });
  expect(title([{ episode: 1, missing: true }], []).next).toBeUndefined();
});

test("a running download shows how far, how fast and how long", () => {
  const row = jobRow(
    job({ status: "running", progressPercent: 42.4, season: 1, episode: 5 }),
    { speedLabel: "3 MB/s", etaLabel: "2 min" },
    true,
  );
  expect(row).toMatchObject({ facts: "42%, 3 MB/s, 2 min left", progress: 0.42 });
  expect(jobGroup(job({ status: "running" }))).toBe("Downloading");
});

test("a waiting download says what it is waiting for", () => {
  const facts = (patch: Partial<DownloadJobRecord>, online: boolean) =>
    jobRow(job({ status: "queued", ...patch }), undefined, online).facts;
  expect(facts({}, true)).toBe("Waiting its turn");
  expect(facts({}, false)).toBe("Waiting for a connection");
  expect(facts({ errorMessage: "Not enough space" }, true)).toBe(
    "Waiting for more space on this disk",
  );
  expect(
    facts(
      {
        errorMessage:
          "Download paused because the offline safety reserve needs 2.0GB available on the download volume.",
      },
      true,
    ),
  ).toBe("Waiting for more space on this disk");
});

test("a failed download says why in plain words and keeps the tool's own beside the list", () => {
  const failed = (failureKind: string | undefined, errorMessage?: string) =>
    jobRow(job({ status: "failed", failureKind, errorMessage }), undefined, true);
  const said = "ERROR: [generic] Unable to download webpage: connection reset";
  expect(failed("network", said)).toMatchObject({
    facts: "The connection dropped",
    about: ["The connection dropped", said],
    tone: "danger",
  });
  expect(failed("http-client", "HTTP Error 429: Too Many Requests").facts).toBe(
    "The source is busy",
  );
  expect(failed("unknown", "ERROR: [hls] no fragments left\nTraceback").facts).toBe(
    "No fragments left",
  );
  expect(failed(undefined).facts).toBe("It did not finish");
  expect(jobRow(job({ status: "aborted" }), undefined, true)).toMatchObject({
    facts: "You stopped it",
    tone: undefined,
  });
});
