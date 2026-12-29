// The wide picture and poster each title had last time
//
// The pictures themselves are already on disk. What is not is which picture
// belongs to a title, so every launch asked the catalog before it could paint
// the first screen. This keeps the addresses. Losing it costs one lookup.

import { join } from "node:path";

import { writeAtomicJson } from "@/infra/fs/atomic-write";
import { getKunaiPaths } from "@/services/storage/storage-read-models";
import type { ProviderExternalIds } from "@kunai/types";
import { z } from "zod";

export type StageArtworkSubject = {
  readonly titleId?: string;
  readonly titleType?: "movie" | "series";
  readonly backdropUrl?: string;
  readonly posterUrl?: string;
  readonly externalIds?: ProviderExternalIds;
  readonly isAnime?: boolean;
};

const STORED = z.record(
  z.string(),
  z.object({ backdrop: z.string().optional(), poster: z.string().optional() }),
);

export type RememberedArtwork = Readonly<z.infer<typeof STORED>[string]>;

const MAX_TITLES = 200;

export class ArtworkMemory {
  private titles = new Map<string, RememberedArtwork>();
  private loading: Promise<void> | undefined;
  private saving: Promise<void> | undefined;
  private changed = false;

  constructor(private readonly path: () => string) {}

  async recall(titleId: string): Promise<RememberedArtwork | undefined> {
    await this.load();
    return this.titles.get(titleId);
  }

  async remember(titleId: string, artwork: RememberedArtwork): Promise<void> {
    if (!artwork.backdrop && !artwork.poster) return;
    await this.load();
    const before = this.titles.get(titleId);
    if (before?.backdrop === artwork.backdrop && before?.poster === artwork.poster) return;
    this.titles.delete(titleId);
    this.titles.set(titleId, { backdrop: artwork.backdrop, poster: artwork.poster });
    for (const oldest of this.titles.keys()) {
      if (this.titles.size <= MAX_TITLES) break;
      this.titles.delete(oldest);
    }
    this.changed = true;
    this.saving ??= this.save();
    await this.saving;
  }

  /** One writer at a time. What changes during a write goes out with the next. */
  private async save(): Promise<void> {
    while (this.changed) {
      this.changed = false;
      try {
        await writeAtomicJson(this.path(), Object.fromEntries(this.titles));
      } catch {
        // A full disk or a read-only profile. The next launch asks the catalog.
      }
    }
    this.saving = undefined;
  }

  private load(): Promise<void> {
    this.loading ??= Bun.file(this.path())
      .json()
      .then((stored) => {
        this.titles = new Map(Object.entries(STORED.parse(stored)));
        return undefined;
      })
      .catch(() => undefined);
    return this.loading;
  }
}

export const artworkMemory = new ArtworkMemory(() =>
  join(getKunaiPaths().cacheDir, "stage-artwork.json"),
);
