import type { Container } from "@/container";
import { getEpisodeIdentityKey } from "@/domain/media/media-item-identity";
import { collectionVideos } from "@/domain/media/youtube-collection";
import React, { useEffect, useState } from "react";

import { playExactly } from "./launch-from-list";
import { useListHost } from "./list-host-context";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";
import { useListReload } from "./use-list-reload";

export function YoutubeList({
  container,
  collection,
}: {
  container: Container;
  collection: { id: string; title: string };
}) {
  const { online, onClose } = useListHost();
  const [videos, setVideos] = useState<ReturnType<typeof collectionVideos>>();
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [, reload] = useListReload(container);
  const queued = container.queueService.getQueuedEpisodeKeys();
  const playlist = collection.id.startsWith("youtube-playlist:");
  useEffect(() => {
    if (!online || videos || failed) return;
    const work = new AbortController();
    const load = async () => {
      const provider = container.providerRegistry.get("youtube");
      const rows = await provider?.listEpisodes?.(
        { title: { id: collection.id, type: "series", name: collection.title } },
        work.signal,
      );
      if (work.signal.aborted) return;
      if (!rows) {
        setFailed(true);
        return;
      }
      setVideos(collectionVideos(collection.id, rows));
    };
    void load().catch(() => {
      if (!work.signal.aborted) setFailed(true);
    });
    return () => work.abort();
  }, [collection.id, collection.title, container, videos, failed, online]);
  const count = videos?.length ?? 0;
  return (
    <StageList
      name={collection.title}
      aside={videos ? count + " video" + (count === 1 ? "" : "s") : undefined}
      loading={
        online && !videos && !failed
          ? playlist
            ? "Loading playlist…"
            : "Loading uploads…"
          : undefined
      }
      empty={
        !online
          ? { title: "You’re offline", line: "Reconnect to load videos" }
          : failed
            ? { title: "Couldn’t load videos", failed: true }
            : { title: "No playable videos" }
      }
      tools={
        online && failed
          ? [{ id: "retry", label: "Retry", run: () => setFailed(false) }]
          : undefined
      }
      items={videos ?? []}
      idOf={({ item }) => item.titleId}
      textOf={({ item }) => item.title.toLowerCase()}
      rowOf={({ item, label }) => ({
        title: item.title,
        facts: label,
        kind: { label: playlist ? "Playlist" : "Upload", tint: "video" },
        end: queued.has(getEpisodeIdentityKey(item)) ? "Queued" : undefined,
      })}
      actionsOf={({ item }) => [
        ...(online ? [{ id: "play", label: "Play", run: () => playExactly(container, item) }] : []),
        ...titleActions(item, {
          container,
          source: "youtube",
          online,
          onChanged: reload,
          onNotice: setNotice,
          omit: ["follow", "details"],
        }).map((action) =>
          action.id === "queue"
            ? {
                ...action,
                run: async () => {
                  await action.run();
                  setNotice(
                    container.queueService.getQueuedEpisodeKeys().has(getEpisodeIdentityKey(item))
                      ? "Added to Queue"
                      : "Removed from Queue",
                  );
                },
              }
            : action,
        ),
      ]}
      notice={notice}
      queueShortcut
      onBack={onClose}
    />
  );
}
