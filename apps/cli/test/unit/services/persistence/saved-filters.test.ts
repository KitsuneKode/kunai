import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { saveBrowseFilter } from "@/app/search/save-browse-filter";
import { createSavedFiltersStore } from "@/services/persistence/saved-filters";
import type { JsonValue } from "@kunai/types";

const tempDirs: string[] = [];

function tempFile(name = "saved-filters.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "kunai-saved-filters-"));
  tempDirs.push(dir);
  return join(dir, name);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("saved filters store", () => {
  test("persists, removes, restores, and notifies subscribers", async () => {
    const file = tempFile();
    const store = createSavedFiltersStore(() => file);
    let changes = 0;
    const unsubscribe = store.subscribe(() => {
      changes += 1;
    });

    const first = store.add({
      id: "a",
      name: "Night thriller",
      query: "type:movie genre:thriller rating:7",
      lane: "screen",
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const second = store.add({
      id: "b",
      name: "Airing sports",
      query: "status:airing genre:sports",
      lane: "anime",
      createdAt: "2026-12-02T00:00:00.000Z",
    });
    await store.flush();

    expect(store.list().map((entry) => entry.id)).toEqual(["b", "a"]);
    expect(changes).toBe(2);

    const disk: JsonValue = JSON.parse(readFileSync(file, "utf8"));
    expect(Array.isArray(disk) ? disk : []).toHaveLength(2);

    const removed = store.remove(first.id);
    expect(removed).toEqual({ removed: first, index: 1 });
    expect(store.list().map((entry) => entry.id)).toEqual([second.id]);

    store.restore(first, removed?.index ?? 0);
    await store.flush();
    expect(store.list().map((entry) => entry.id)).toEqual(["b", "a"]);

    const renamed = store.rename(first.id, "  Late night thriller  ");
    await store.flush();
    expect(renamed?.name).toBe("Late night thriller");
    expect(store.list().map((entry) => [entry.id, entry.name])).toEqual([
      ["b", "Airing sports"],
      ["a", "Late night thriller"],
    ]);
    const persisted = createSavedFiltersStore(() => file).list();
    expect(persisted.find((entry) => entry.id === "a")?.name).toBe("Late night thriller");
    expect(store.rename(first.id, "   ")).toBeNull();
    expect(store.rename("missing", "Other")).toBeNull();
    unsubscribe();
  });

  test("skips broken entries and corrupt JSON on read", () => {
    const brokenJsonFile = tempFile("broken.json");
    writeFileSync(brokenJsonFile, "{not json", "utf8");
    expect(createSavedFiltersStore(() => brokenJsonFile).list()).toEqual([]);

    const mixedFile = tempFile("mixed.json");
    writeFileSync(
      mixedFile,
      JSON.stringify([
        { id: "bad", name: "Broken", query: "bogus:1", lane: "screen" },
        { id: "ok", name: "Drama", query: "genre:drama", lane: "screen" },
      ]),
      "utf8",
    );
    expect(
      createSavedFiltersStore(() => mixedFile)
        .list()
        .map((entry) => entry.id),
    ).toEqual(["ok"]);
  });

  test("saving the same filter twice on the same lane keeps one entry", async () => {
    const file = tempFile("dedup.json");
    const store = createSavedFiltersStore(() => file);
    store.add({
      name: "Loved films",
      query: "type:movie rating:8 sort:rating",
      lane: "screen",
    });
    store.add({
      name: "Top films",
      query: "sort:rating rating:8 type:movie",
      lane: "screen",
    });
    // Same filter on a different lane stays separate.
    store.add({
      name: "Loved anime films",
      query: "type:movie rating:8 sort:rating",
      lane: "anime",
    });
    await store.flush();

    expect(store.list().map((entry) => [entry.lane, entry.name])).toEqual([
      ["anime", "Loved anime films"],
      ["screen", "Top films"],
    ]);
  });
});

test("a rejected write rolls back and the next save still works", async () => {
  const file = tempFile();
  writeFileSync(file, "blocked");
  const path = join(file, "saved.json");
  const store = createSavedFiltersStore(() => path);
  const input = { name: "Films", lane: "screen" as const, query: "type:movie" };
  const result = await saveBrowseFilter(store, input.name, input.query, "series");
  expect(result.saved).toBe(false);
  expect(result.note).toContain("Could not save");
  await expect(store.flush()).rejects.toThrow();
  expect(store.list()).toEqual([]);
  rmSync(file);
  store.add(input);
  await store.flush();
  expect(createSavedFiltersStore(() => path).list()).toHaveLength(1);
});
test("a preset with one malformed token keeps its valid filters after reload", async () => {
  const file = tempFile();
  const store = createSavedFiltersStore(() => file);
  store.add({ name: "Films", lane: "screen", query: "smoke type:movie year:bad" });
  await store.flush();
  expect(createSavedFiltersStore(() => file).list()[0]?.query).toBe("smoke type:movie");
});
