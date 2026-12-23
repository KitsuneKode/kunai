// The wide picture and poster each title had last time
//
// The pictures themselves are already on disk. What is not is which picture
// belongs to a title, so every launch asked the catalog before it could paint
// the first screen. This keeps the addresses. Losing it costs one lookup.

import { join } from "node:path";

import { writeAtomicJson } from "@/infra/fs/atomic-write";
import { getKunaiPaths } from "@/services/storage/storage-read-models";

export type RememberedArtwork = { readonly backdrop?: string; readonly poster?: string };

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
      .then((stored: unknown) => {
        this.titles = new Map(readTitles(stored));
        return undefined;
      })
      .catch(() => undefined);
    return this.loading;
  }
}

function readTitles(stored: unknown): [string, RememberedArtwork][] {
  if (typeof stored !== "object" || stored === null) return [];
  return Object.entries(stored).flatMap(([titleId, value]): [string, RememberedArtwork][] => {
    if (typeof value !== "object" || value === null) return [];
    const backdrop = address("backdrop" in value ? value.backdrop : undefined);
    const poster = address("poster" in value ? value.poster : undefined);
    return backdrop || poster ? [[titleId, { backdrop, poster }]] : [];
  });
}

function address(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export const artworkMemory = new ArtworkMemory(() =>
  join(getKunaiPaths().cacheDir, "stage-artwork.json"),
);
