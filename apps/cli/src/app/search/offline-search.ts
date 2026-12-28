import { toBrowseResultOption } from "@/app/search/browse-option-mappers";
import type { PhaseContext } from "@/app/session/Phase";
import type { SearchResult } from "@/domain/types";
import type { OfflineAssetRecord } from "@kunai/storage";

function matchesQuery(title: string, query: string): boolean {
  const haystack = title.toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

function resultType(asset: OfflineAssetRecord): SearchResult["type"] {
  return asset.mediaKind === "series" || asset.mediaKind === "anime" ? "series" : "movie";
}

/** Offline search is local-first by construction: ready downloads are the
 * playable corpus, history is additional local memory. No catalog promise is
 * made here; the caller's subtitle says that lane needs connectivity. */
export function searchOfflineLibrary(container: PhaseContext["container"], query: string) {
  const byTitle = new Map<string, SearchResult & { readonly updatedAt: string }>();
  const assets = container.offlineAssetService
    .listAllAssets()
    .filter((asset) => asset.state === "ready" && matchesQuery(asset.titleName, query));

  for (const asset of assets) {
    const existing = byTitle.get(asset.titleId);
    if (existing) {
      byTitle.set(asset.titleId, {
        ...existing,
        episodeCount: (existing.episodeCount ?? 0) + 1,
        updatedAt: asset.updatedAt > existing.updatedAt ? asset.updatedAt : existing.updatedAt,
      });
      continue;
    }
    byTitle.set(asset.titleId, {
      id: asset.titleId,
      type: resultType(asset),
      title: asset.titleName,
      year: "",
      overview: "On this device",
      posterPath: null,
      episodeCount: 1,
      isAnime: asset.mediaKind === "anime",
      durationSeconds: asset.durationMs ? Math.round(asset.durationMs / 1000) : undefined,
      updatedAt: asset.updatedAt,
    });
  }

  const downloaded = new Set(byTitle.keys());
  const history = new Map(
    container.historyRepository.listLatestByTitle(500).map((entry) => [entry.titleId, entry]),
  );
  for (const entry of history.values()) {
    if (byTitle.has(entry.titleId) || !matchesQuery(entry.title, query)) continue;
    byTitle.set(entry.titleId, {
      id: entry.titleId,
      type: entry.mediaKind === "series" || entry.mediaKind === "anime" ? "series" : "movie",
      title: entry.title,
      year: "",
      overview: "In your history. Streaming needs a connection",
      posterPath: null,
      externalIds: entry.externalIds,
      isAnime: entry.mediaKind === "anime",
      updatedAt: entry.updatedAt,
    });
  }

  return [...byTitle.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ updatedAt: _updatedAt, ...result }) => {
      const ready = downloaded.has(result.id);
      const option = toBrowseResultOption(
        result,
        history.get(result.id),
        container.config.animeTitlePreference,
        undefined,
        container.listService,
      );
      return {
        ...option,
        ...(ready ? { detail: ["On this device", option.detail].filter(Boolean).join(", ") } : {}),
        localFilterFacts: { ...option.localFilterFacts, downloaded: ready },
      };
    });
}
