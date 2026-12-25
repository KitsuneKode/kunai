import { beforeAll, expect, test } from "bun:test";

import { dataMigrations, HistoryRepository, runMigrations } from "@kunai/storage";

import { files, HOME, openDisk, written } from "../src/page/disk";
import { Database, openSqlite, settleAll, SQLiteError } from "../src/page/stand-ins/sqlite";
import { phoneScript } from "./phone-script";

const PLACE = `${HOME}/.local/share/kunai/kunai-data.sqlite`;

beforeAll(async () => {
  await openSqlite(
    await Bun.file(Bun.resolveSync("sql.js/dist/sql-wasm.wasm", import.meta.dir)).bytes(),
  );
});

/** Kunai's own history, on the phone's SQLite. */
function openHistory() {
  const database = new Database(PLACE);
  // SAFETY: on the phone the build puts this class where `bun:sqlite` is asked for.
  runMigrations(database as never, "data", dataMigrations);
  return { database, history: new HistoryRepository(database as never) };
}

test("what you watched is there after closing and opening again", async () => {
  const { kept } = phoneScript();
  const title = { id: "tmdb:7", kind: "movie", title: "Half Seen" } as const;
  openHistory().history.upsertProgress({
    title,
    positionSeconds: 1_500,
    durationSeconds: 5_700,
    completed: false,
  });
  settleAll();
  await written();
  expect(kept.has("library.sqlite")).toBe(true);

  files.clear();
  await openDisk();
  expect(openHistory().history.getProgress(title)?.positionSeconds).toBe(1_500);
});

test("a transaction that fails leaves nothing behind, also inside another", () => {
  const database = new Database("/kunai/one.sqlite");
  database.exec("CREATE TABLE seen (id INTEGER PRIMARY KEY)");
  const add = database.transaction((id: number, fail: boolean) => {
    database.query("INSERT INTO seen VALUES (?)").run(id);
    if (fail) throw new Error("stop");
  });
  database.transaction(() => {
    add(1, false);
    expect(() => add(2, true)).toThrow("stop");
  })();
  expect(database.query("SELECT id FROM seen").all()).toEqual([{ id: 1 }]);
  expect(() => add(1, false)).toThrow(SQLiteError);
  expect(database.inTransaction).toBe(false);
});

test("a query goes on working after a save", () => {
  const database = new Database("/kunai/two.sqlite");
  database.exec("CREATE TABLE seen (id INTEGER)");
  const insert = database.query("INSERT INTO seen VALUES (?) RETURNING id");
  expect(insert.get(1)).toEqual({ id: 1 });
  database.save();
  expect(insert.get(2)).toEqual({ id: 2 });
  expect(database.query("SELECT count(*) AS n FROM seen").get()).toEqual({ n: 2 });
});
