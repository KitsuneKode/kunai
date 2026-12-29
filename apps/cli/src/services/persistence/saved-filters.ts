import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parseSavedFilters, type SavedFilter } from "@/domain/search/categories";
import type { FilterLane } from "@/domain/search/filter-catalog";
import { serializeFilterStateQuery } from "@/domain/search/filter-query";
import type { FilterState } from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import { writeAtomicJson } from "@/infra/fs/atomic-write";
import { errorCode } from "@/infra/fs/errno";
import {
  CONFIG_LOCK_ACQUIRE_TIMEOUT_MS,
  withConfigLockTransition,
} from "@/infra/storage/config-lock";
import { kunaiConfigDir } from "@/infra/storage/kunai-paths";
import { dbgErr } from "@/logger";

const MAX_SAVED_FILTERS = 100;

type MutableFilterState = { -readonly [K in keyof FilterState]: FilterState[K] };

function readSavedFiltersText(raw: string): readonly SavedFilter[] {
  try {
    return parseSavedFilters(JSON.parse(raw));
  } catch {
    return [];
  }
}

function canonicalSavedQuery(query: string): string {
  const parsed = parseSearchIntentText(query);
  if (parsed.errors.length > 0) return query.trim();
  const state = parsed.filterState;
  const canonical: MutableFilterState = {
    ...state,
    genres: [...state.genres].sort(),
  };
  if (state.withoutGenres) {
    canonical.withoutGenres = [...state.withoutGenres].sort();
  }
  return JSON.stringify(canonical);
}

function sameSavedFilter(left: SavedFilter, right: SavedFilter): boolean {
  return (
    left.id === right.id ||
    (left.lane === right.lane &&
      canonicalSavedQuery(left.query) === canonicalSavedQuery(right.query))
  );
}

/** User-saved filter presets shown in `/categories` under Yours. */
export function createSavedFiltersStore(
  resolveFile: () => string = () => join(kunaiConfigDir(), "saved-filters.json"),
) {
  let loaded: { file: string; entries: readonly SavedFilter[] } | undefined;
  let queue: Promise<void> = Promise.resolve();
  let lastAttempt = queue;
  const listeners = new Set<() => void>();

  const current = () => {
    const file = resolveFile();
    if (loaded?.file === file) return loaded;
    let entries: readonly SavedFilter[] = [];
    try {
      entries = readSavedFiltersText(readFileSync(file, "utf8"));
    } catch {
      // Nothing saved yet, or unreadable file: categories still open cleanly.
    }
    loaded = { file, entries };
    return loaded;
  };

  const commit = (
    apply: (entries: readonly SavedFilter[]) => readonly SavedFilter[],
  ): readonly SavedFilter[] => {
    const { file, entries } = current();
    const next = apply(entries);
    loaded = { file, entries: next };
    for (const listener of listeners) listener();
    const persist = async (): Promise<void> => {
      await mkdir(dirname(file), { recursive: true });
      await withConfigLockTransition(
        `${file}.lock`,
        Date.now() + CONFIG_LOCK_ACQUIRE_TIMEOUT_MS,
        {},
        async () => {
          const raw = await readFile(file, "utf8").catch((error) => {
            if (errorCode(error) === "ENOENT") return "[]";
            throw error;
          });
          await writeAtomicJson(file, apply(readSavedFiltersText(raw)));
        },
      );
    };
    lastAttempt = queue.then(persist);
    queue = lastAttempt.catch((error) => {
      if (loaded?.file === file) {
        loaded = undefined;
        for (const listener of listeners) listener();
      }
      dbgErr("SavedFilters", "persist failed", error);
    });
    return next;
  };

  return {
    list(): readonly SavedFilter[] {
      return current().entries;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    add(input: {
      readonly name: string;
      readonly query: string;
      readonly lane: FilterLane;
      readonly id?: string;
      readonly createdAt?: string;
    }): SavedFilter {
      const parsed = parseSearchIntentText(input.query);
      const entry: SavedFilter = {
        id: input.id ?? randomUUID(),
        name: input.name.trim(),
        query: serializeFilterStateQuery(parsed.filterState),
        lane: input.lane,
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      commit((entries) =>
        [entry, ...entries.filter((existing) => !sameSavedFilter(existing, entry))].slice(
          0,
          MAX_SAVED_FILTERS,
        ),
      );
      return entry;
    },
    rename(id: string, name: string): SavedFilter | null {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const existing = current().entries.find((entry) => entry.id === id);
      if (!existing) return null;
      const updated: SavedFilter = { ...existing, name: trimmed };
      commit((entries) =>
        entries.map((entry) => (entry.id === id ? { ...entry, name: trimmed } : entry)),
      );
      return updated;
    },
    remove(id: string): { readonly removed: SavedFilter; readonly index: number } | null {
      const entries = current().entries;
      const index = entries.findIndex((entry) => entry.id === id);
      if (index < 0) return null;
      const removed = entries[index];
      if (!removed) return null;
      commit((list) => list.filter((entry) => entry.id !== id));
      return { removed, index };
    },
    restore(entry: SavedFilter, index: number): void {
      commit((entries) => {
        if (entries.some((existing) => existing.id === entry.id)) return entries;
        const copy = [...entries];
        copy.splice(Math.max(0, Math.min(index, copy.length)), 0, entry);
        return copy.slice(0, MAX_SAVED_FILTERS);
      });
    },
    flush: (): Promise<void> => lastAttempt,
  };
}

export const savedFilters = createSavedFiltersStore();
