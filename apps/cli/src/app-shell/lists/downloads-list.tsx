// Downloads: what is on this machine, and what is on its way

import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { deleteDownloads } from "@/services/download/download-removal";
import {
  groupOfflineLibraryEntries,
  type OfflineLibraryEntry,
} from "@/services/offline/offline-library";
import {
  routeOfflineLibraryGroupAction,
  type OfflineLibraryGroupActionType,
} from "@/services/offline/offline-library-action-router";
import type { DownloadJobRecord } from "@/services/storage/storage-read-models";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { plainTimerAllowed } from "../plain-mode";
import type { StageTab } from "../stage/stage-parts";
import {
  downloadedRow,
  downloadedTitle,
  episodeRow,
  jobGroup,
  jobPart,
  jobRow,
  type DownloadedEntry,
  type DownloadedTitle,
  type DownloadLive,
} from "./downloads-model";
import { playDownload } from "./launch-from-list";
import { useListHost, useRemembered } from "./list-host-context";
import { REMOVE_ACTION, type ListAction } from "./list-model";
import { plural, sizeLabel } from "./list-words";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";

const TAB_IDS = ["library", "queue"] as const;
const TABS: readonly StageTab[] = [
  { id: "library", label: "Downloaded" },
  { id: "queue", label: "In progress" },
];

const EVERY_DOWNLOAD = 5_000;
/** Progress lines arrive many times a second; the eye needs a few. */
const PROGRESS_EVERY_MS = 250;

type Jobs = readonly DownloadJobRecord[];

function readJobs(container: Container): Jobs {
  const active = container.downloadService.listActive(EVERY_DOWNLOAD);
  return [
    ...active.filter((job) => job.status === "running"),
    ...active.filter((job) => job.status !== "running"),
    ...container.downloadService.listFailed(EVERY_DOWNLOAD),
  ];
}

/** Every job that is not done, with its speed, redrawn a few times a second at most. */
export function useDownloadJobs(container: Container): {
  readonly jobs: Jobs;
  readonly live: ReadonlyMap<string, DownloadLive>;
  readonly finished: number;
  readonly refresh: () => void;
} {
  const [jobs, setJobs] = useState<Jobs>(() => readJobs(container));
  const [finished, setFinished] = useState(0);
  const live = useRef(new Map<string, DownloadLive>());
  const refresh = useCallback(() => setJobs(readJobs(container)), [container]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    refresh();
    const unsubscribe = container.downloadService.onEvent((event) => {
      if (event.type === "progress") {
        live.current.set(event.jobId, event);
        if (!plainTimerAllowed("functional")) return;
        timer ??= setTimeout(() => {
          timer = null;
          refresh();
        }, PROGRESS_EVERY_MS);
        return;
      }
      if (event.type !== "enqueued") live.current.delete(event.jobId);
      if (event.type === "complete" || event.type === "deleted") setFinished((count) => count + 1);
      refresh();
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [container, refresh]);
  return { jobs, live: live.current, finished, refresh };
}

type Library =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly why: string }
  | {
      readonly state: "ready";
      readonly entries: readonly OfflineLibraryEntry[];
      readonly free?: number;
    };

function useLibrary(container: Container, changed: number): readonly [Library, () => void] {
  const [library, setLibrary] = useState<Library>({ state: "loading" });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    void Promise.all([
      container.offlineLibraryService.listCompletedEntries(EVERY_DOWNLOAD),
      container.downloadService.freeBytes(),
    ]).then(
      ([entries, free]) => {
        if (current) setLibrary({ state: "ready", entries, free });
        return undefined;
      },
      (error: unknown) => {
        if (current) {
          setLibrary({
            state: "failed",
            why: error instanceof Error ? error.message : String(error),
          });
        }
        return undefined;
      },
    );
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps -- both counts mean "read the disk again"
  }, [container, changed, version]);
  return [library, useCallback(() => setVersion((count) => count + 1), [])];
}

function mediaItem(job: DownloadJobRecord): MediaItemIdentity {
  const anime = job.mediaKind === "anime";
  return {
    mediaKind: job.mediaKind,
    contentType: job.contentType,
    titleId: job.titleId,
    title: job.titleName,
    // Anime jobs keep the absolute number in `episode`.
    season: anime ? undefined : job.season,
    episode: anime ? undefined : job.episode,
    absoluteEpisode: anime ? job.episode : undefined,
    externalIds: job.externalIds,
  };
}

export function DownloadsList({
  container,
  initialTab,
}: {
  readonly container: Container;
  readonly initialTab: (typeof TAB_IDS)[number];
}) {
  const { online, recall, remember } = useListHost();
  const { downloadService } = container;
  const { jobs, live, finished, refresh } = useDownloadJobs(container);
  const [library, reload] = useLibrary(container, finished);
  const [tab, setTab] = useRemembered("tab", TAB_IDS, initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState(() => recall("title") || null);
  const open = (key: string | null) => {
    remember("title", key ?? "");
    setNotice(null);
    setOpenKey(key);
  };

  const entries = library.state === "ready" ? library.entries : undefined;
  const history = useMemo(
    () =>
      entries
        ? container.historyRepository.listByTitleIds([
            ...new Set(entries.map((entry) => entry.job.titleId)),
          ])
        : [],
    [container, entries],
  );
  const titles = useMemo(
    () => groupOfflineLibraryEntries(entries ?? []).map((group) => downloadedTitle(group, history)),
    [entries, history],
  );

  const used = (entries ?? []).reduce((sum, entry) => sum + (entry.job.fileSize ?? 0), 0);
  const free = library.state === "ready" ? library.free : undefined;
  const aside = [
    used > 0 ? `${sizeLabel(used)} used` : "",
    free === undefined ? "" : `${sizeLabel(free)} free`,
  ]
    .filter(Boolean)
    .join(", ");

  const removeFiles = async (gone: readonly DownloadedEntry[]) => {
    const summary = await deleteDownloads(
      downloadService,
      gone.map((entry) => entry.job.id),
      true,
    );
    reload();
    const kept = summary.retained[0];
    if (kept) throw new Error(kept.reason);
    setNotice(`Deleted ${plural(summary.removedJobIds.length, "file")}.`);
  };
  const deleteAction = (gone: readonly DownloadedEntry[], label: string): ListAction => {
    const bytes = gone.reduce((sum, entry) => sum + (entry.job.fileSize ?? 0), 0);
    const size = bytes > 0 ? ` and free ${sizeLabel(bytes)}` : "";
    return {
      id: REMOVE_ACTION,
      label,
      confirm: `Delete ${plural(gone.length, "file")}${size}? This cannot be undone.`,
      run: () => removeFiles(gone),
    };
  };
  const again = async (which: readonly DownloadJobRecord[]) => {
    if (!online) throw new Error("You are offline. It starts again once you are back.");
    for (const job of which) await downloadService.retry(job.id);
    downloadService.kickQueue("download-manager");
    refresh();
    reload();
  };

  const opened = titles.find((title) => title.group.key === openKey);
  if (opened) {
    return (
      <StageList
        key={opened.group.key}
        name={opened.group.titleName}
        aside={opened.group.totalSize ? sizeLabel(opened.group.totalSize) : undefined}
        onBack={() => open(null)}
        items={opened.entries}
        idOf={(entry) => entry.job.id}
        textOf={(entry) => (jobPart(entry.job) ?? entry.job.titleName).toLowerCase()}
        rowOf={(entry) => episodeRow(entry, history)}
        actionsOf={(entry) => [
          ...(entry.status === "ready"
            ? [{ id: "play", label: "Play", run: () => playDownload(container, entry.job.id) }]
            : [{ id: "again", label: "Download it again", run: () => again([entry.job]) }]),
          deleteAction([entry], "Delete this file"),
        ]}
        notice={notice}
        empty={{ title: "Nothing here any more" }}
      />
    );
  }

  if (tab === "queue") {
    const retryable = jobs.filter(
      (job) =>
        jobGroup(job) === "Did not finish" ||
        (job.status === "queued" && Boolean(job.nextRetryAt || job.errorMessage)),
    );
    return (
      <StageList
        name="Downloads"
        aside={aside || undefined}
        tabs={TABS}
        tab={tab}
        onTab={setTab}
        items={jobs}
        idOf={(job) => job.id}
        textOf={(job) => `${job.titleName} ${jobPart(job) ?? ""}`.toLowerCase()}
        rowOf={(job) => jobRow(job, live.get(job.id), online)}
        groupOf={jobGroup}
        actionsOf={(job) => jobActions(job)}
        tools={
          retryable.length > 1
            ? [
                {
                  id: "all",
                  label: `Try all ${retryable.length} again`,
                  run: () => again(retryable),
                },
              ]
            : undefined
        }
        notice={notice}
        empty={{
          title: "Nothing downloading",
          line: container.config.downloadsEnabled
            ? "Choose Download on any title and it shows here."
            : "Downloads are off. Settings turns them on.",
        }}
      />
    );
  }

  function jobActions(job: DownloadJobRecord): readonly ListAction[] {
    const drop: ListAction = {
      id: REMOVE_ACTION,
      label: job.status === "running" ? "Stop" : "Take it off the list",
      confirm:
        job.status === "running" ? `Stop ${job.titleName}? It starts over next time.` : undefined,
      run: async () => {
        if (job.status === "running") await downloadService.abort(job.id);
        else {
          const summary = await deleteDownloads(downloadService, [job.id], false);
          const kept = summary.retained[0];
          if (kept) throw new Error(kept.reason);
        }
        refresh();
      },
    };
    const rest = titleActions(mediaItem(job), {
      container,
      source: "downloads",
      onNotice: setNotice,
      online,
      omit: ["download", "favorite", "playlist", "save", "follow"],
    });
    const canRetryQueued = job.status === "queued" && Boolean(job.nextRetryAt || job.errorMessage);
    return [
      jobGroup(job) === "Did not finish" || canRetryQueued
        ? { id: "again", label: "Try again", run: () => again([job]) }
        : { id: "menu", label: "Choose what to do", opensMenu: true, run: () => undefined },
      ...rest,
      drop,
    ];
  }

  const groupAction =
    (title: DownloadedTitle, type: OfflineLibraryGroupActionType, done?: string) => async () => {
      await routeOfflineLibraryGroupAction(container, title.group.entries, {
        type,
        contentType: title.group.contentType,
      });
      if (done) setNotice(done);
      reload();
    };

  const titleRowActions = (title: DownloadedTitle): readonly ListAction[] => {
    const { group, next } = title;
    const film = group.contentType === "movie" || group.mediaKind === "video";
    const policy = container.offlineTitlePolicies.get(group.titleId);
    const runway = policy?.runwayTarget ?? container.config.offlineDefaultRunwayTarget;
    const broken = group.entries
      .filter((entry) => entry.status !== "ready")
      .map((entry) => entry.job);
    // These play, but their subtitles did not arrive with them.
    const bare = group.entries
      .filter((entry) => entry.status === "ready" && entry.job.status === "repairable")
      .map((entry) => entry.job);
    const kept = group.entries.some((entry) =>
      container.config.protectedDownloadJobIds.includes(entry.job.id),
    );
    const first = title.entries[0]?.job;
    const part = next ? jobPart(next.entry.job) : undefined;
    return [
      ...(next
        ? [
            {
              id: "play",
              label: [next.resume ? "Resume" : "Play", part].filter(Boolean).join(" "),
              run: () => playDownload(container, next.entry.job.id),
            },
          ]
        : []),
      ...(broken.length > 0
        ? [
            {
              id: "again",
              label: `Download ${broken.length === 1 ? "the missing file" : "the missing files"} again`,
              run: () => again(broken),
            },
          ]
        : []),
      ...(bare.length > 0
        ? [
            {
              id: "subtitles",
              label: "Get the missing subtitles",
              run: async () => {
                await again(bare);
                const left = bare.filter(
                  (job) => downloadService.getJob(job.id)?.status === "repairable",
                );
                setNotice(left.length > 0 ? "No subtitles found this time." : "Subtitles added.");
              },
            },
          ]
        : []),
      ...(group.entries.some((entry) => entry.status === "ready" && !entry.job.durationMs)
        ? [
            {
              id: "repair",
              label: "Fix missing details",
              run: groupAction(title, "repair-missing", "Checked the files."),
            },
          ]
        : []),
      ...(title.entries.length > 1
        ? [
            {
              id: "open",
              label: `See all ${title.entries.length} episodes`,
              run: () => open(group.key),
            },
          ]
        : []),
      ...(first
        ? titleActions(mediaItem(first), {
            container,
            source: "downloads",
            onNotice: setNotice,
            online,
            omit: ["download", "favorite", "playlist", "save", "next", "queue"],
          })
        : []),
      ...(film
        ? []
        : [
            ...(online && container.config.downloadsEnabled
              ? [
                  {
                    id: "more",
                    label: "Download more episodes",
                    run: groupAction(title, "download-more"),
                  },
                ]
              : []),
            {
              id: "runway",
              label: policy?.enrolled
                ? `Stop keeping the next ${runway} ready`
                : `Always keep the next ${runway} ready`,
              run: groupAction(title, "toggle-continuation"),
            },
          ]),
      ...(container.config.autoCleanupWatched
        ? [
            {
              id: "cleanup",
              label: "What happens after watching",
              run: groupAction(title, "edit-cleanup"),
            },
            {
              id: "keep",
              label: kept ? "Let clean up offer to delete it" : "Never clean it up",
              run: groupAction(title, kept ? "unprotect-group" : "protect-group"),
            },
          ]
        : []),
      deleteAction(
        group.entries,
        group.entries.length === 1 ? "Delete the file" : `Delete all ${group.entries.length} files`,
      ),
    ];
  };

  return (
    <StageList
      name="Downloads"
      aside={aside || undefined}
      tabs={TABS}
      tab={tab}
      onTab={setTab}
      items={titles}
      idOf={(title) => title.group.key}
      textOf={(title) => title.group.titleName.toLowerCase()}
      rowOf={(title) => downloadedRow(title, Date.now())}
      actionsOf={titleRowActions}
      loading={library.state === "loading" ? "Reading your downloads" : undefined}
      notice={notice}
      empty={
        library.state === "failed"
          ? { title: "Downloads did not open", line: library.why, failed: true }
          : {
              title: "Nothing downloaded yet",
              line: container.config.downloadsEnabled
                ? "What you download plays from here, even offline."
                : "Downloads are off. Settings turns them on.",
            }
      }
    />
  );
}
