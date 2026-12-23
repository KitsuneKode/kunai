import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { titleKeys } from "@/domain/catalog/title-keys";
import { createHiddenTitlesStore } from "@/services/persistence/hidden-titles";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kunai-hidden-titles-"));
  file = join(dir, "hidden-titles.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const severance = titleKeys({ id: "95396", type: "series", title: "Severance" }, "series");

test("a hidden title stays hidden for the next run, and can be brought back", async () => {
  const store = createHiddenTitlesStore(() => file);
  let notified = 0;
  store.subscribe(() => {
    notified += 1;
  });
  expect(store.has(severance)).toBe(false);
  store.set("Severance", severance, true);
  expect(store.has(severance)).toBe(true);
  expect(notified).toBe(1);
  await store.flush();

  const next = createHiddenTitlesStore(() => file);
  // The same show under the id history files it by.
  expect(
    next.has(titleKeys({ id: "tmdb:95396", type: "series", title: "Severance" }, "series")),
  ).toBe(true);
  next.set("Severance", severance, false);
  await next.flush();
  expect(createHiddenTitlesStore(() => file).has(severance)).toBe(false);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
});

test("two running copies keep each other's answers", async () => {
  const one = createHiddenTitlesStore(() => file);
  const two = createHiddenTitlesStore(() => file);
  const andor = titleKeys({ id: "83867", type: "series", title: "Andor" }, "series");
  expect(one.has(severance) || two.has(andor)).toBe(false);
  one.set("Severance", severance, true);
  await one.flush();
  two.set("Andor", andor, true);
  await two.flush();

  const later = createHiddenTitlesStore(() => file);
  expect(later.has(severance)).toBe(true);
  expect(later.has(andor)).toBe(true);
});

test("an unreadable file hides nothing and is never overwritten", async () => {
  writeFileSync(file, "not json");
  const store = createHiddenTitlesStore(() => file);
  expect(store.has(severance)).toBe(false);
  store.set("Severance", severance, true);
  await store.flush();
  expect(readFileSync(file, "utf8")).toBe("not json");
});

test("the same number is a different title in another lane or as a film", () => {
  const show = titleKeys({ id: "1396", type: "series", title: "Breaking Bad" }, "series");
  const film = titleKeys({ id: "1396", type: "movie", title: "Mirror" }, "series");
  const anime = titleKeys({ id: "1396", type: "series", title: "Something Else" }, "anime");
  expect(show.filter((key) => film.includes(key) || anime.includes(key))).toEqual([]);
});
