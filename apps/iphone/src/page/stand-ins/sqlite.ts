/** `bun:sqlite` on top of sql.js, which is SQLite itself built for browsers. */
import initSqlJs, { type Database as Engine, type SqlJsStatic, type Statement } from "sql.js";

import { files, put } from "../disk";

type Value = string | number | null | Uint8Array;
type Given = Value | bigint | boolean | undefined;
type Row = Record<string, Value>;

/** Long enough to put one film's burst of writes into a single save. */
const SAVE_AFTER_MS = 1_500;
/** Looked-up titles can be looked up again, and their file is far bigger. */
const SAVE_CACHE_AFTER_MS = 15_000;

let sqlite: SqlJsStatic | null = null;

export async function openSqlite(wasmBinary: Uint8Array<ArrayBuffer>): Promise<void> {
  sqlite = await initSqlJs({ wasmBinary: wasmBinary.buffer });
}

const CODES = [
  ["UNIQUE constraint failed", "SQLITE_CONSTRAINT_UNIQUE"],
  ["FOREIGN KEY constraint failed", "SQLITE_CONSTRAINT_FOREIGNKEY"],
  ["constraint failed", "SQLITE_CONSTRAINT"],
  ["file is not a database", "SQLITE_NOTADB"],
  ["malformed", "SQLITE_CORRUPT"],
] as const;

export class SQLiteError extends Error {
  readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = "SQLiteError";
    this.code = CODES.find(([words]) => message.includes(words))?.[1] ?? "SQLITE_ERROR";
  }
}

/** Runs a call into sql.js and gives its errors the shape Kunai's storage looks for. */
function guarded<T>(act: () => T): T {
  try {
    return act();
  } catch (error) {
    throw new SQLiteError(error instanceof Error ? error.message : String(error));
  }
}

const plain = (value: Given): Value => {
  if (value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "bigint") return Number(value);
  return value;
};

class Query {
  private statement: Statement | null = null;
  private opened = -1;

  constructor(
    private readonly database: Database,
    private readonly sql: string,
  ) {}

  private begin(given: readonly (Given | readonly Given[])[]): Statement {
    // Saving closes every statement, so each one opens again after a save.
    if (!this.statement || this.opened !== this.database.saves) {
      this.statement = this.database.engine.prepare(this.sql);
      this.opened = this.database.saves;
    }
    this.statement.reset();
    this.statement.bind(given.flat().map(plain));
    return this.statement;
  }

  get(...given: readonly (Given | readonly Given[])[]): Row | null {
    return this.all(...given)[0] ?? null;
  }

  all(...given: readonly (Given | readonly Given[])[]): Row[] {
    return guarded(() => {
      const statement = this.begin(given);
      const rows: Row[] = [];
      while (statement.step()) rows.push(rowOf(statement));
      statement.reset();
      // `RETURNING` makes a write look like a read.
      if (!/^\s*(select|pragma|with\b(?!.*\b(insert|update|delete)\b))/is.test(this.sql))
        this.database.changed();
      return rows;
    });
  }

  run(...given: readonly (Given | readonly Given[])[]) {
    return guarded(() => {
      const statement = this.begin(given);
      while (statement.step());
      statement.reset();
      this.database.changed();
      return this.database.lastWrite();
    });
  }
}

function rowOf(statement: Statement): Row {
  const row: Row = {};
  for (const [name, value] of Object.entries(statement.getAsObject())) row[name] = plain(value);
  return row;
}

const opened = new Set<Database>();
export function settleLibrary(): void {
  for (const database of opened)
    if (database.filename.endsWith("/kunai-data.sqlite")) database.settle();
}

export function settleAll(): void {
  for (const database of opened) database.settle();
}

export class Database {
  engine: Engine;
  saves = 0;
  private depth = 0;
  private saving: ReturnType<typeof setTimeout> | undefined;
  private readonly queries = new Map<string, Query>();

  constructor(readonly filename: string) {
    opened.add(this);
    if (!sqlite) throw new Error("the database was opened before SQLite was ready");
    this.engine = new sqlite.Database(files.get(filename));
  }

  query(sql: string): Query {
    const known = this.queries.get(sql) ?? new Query(this, sql);
    this.queries.set(sql, known);
    return known;
  }

  prepare(sql: string): Query {
    return new Query(this, sql);
  }

  exec(sql: string, ...given: readonly (Given | readonly Given[])[]) {
    if (given.length > 0) return this.query(sql).run(...given);
    guarded(() => this.engine.exec(sql));
    if (!/^\s*pragma/i.test(sql)) this.changed();
    return this.lastWrite();
  }

  run(sql: string, ...given: readonly (Given | readonly Given[])[]) {
    return this.exec(sql, ...given);
  }

  lastWrite() {
    const row = this.engine.exec("SELECT changes(), last_insert_rowid()")[0]?.values[0] ?? [];
    return { changes: Number(row[0] ?? 0), lastInsertRowid: Number(row[1] ?? 0) };
  }

  /** Like Bun's: a transaction inside another is a savepoint. */
  transaction<A extends readonly unknown[], R>(act: (...given: A) => R) {
    const within =
      (begin: string) =>
      (...given: A): R => {
        const inner = this.depth > 0;
        const [open, keep, undo] = inner
          ? [
              `SAVEPOINT k${this.depth}`,
              `RELEASE k${this.depth}`,
              `ROLLBACK TO k${this.depth}; RELEASE k${this.depth}`,
            ]
          : [begin, "COMMIT", "ROLLBACK"];
        this.engine.exec(open);
        this.depth += 1;
        try {
          const result = act(...given);
          this.engine.exec(keep);
          return result;
        } catch (error) {
          this.engine.exec(undo);
          throw error;
        } finally {
          this.depth -= 1;
          this.changed();
        }
      };
    return Object.assign(within("BEGIN"), {
      deferred: within("BEGIN DEFERRED"),
      immediate: within("BEGIN IMMEDIATE"),
      exclusive: within("BEGIN EXCLUSIVE"),
    });
  }

  get inTransaction(): boolean {
    return this.depth > 0;
  }

  changed(): void {
    const wait = this.filename.includes("cache") ? SAVE_CACHE_AFTER_MS : SAVE_AFTER_MS;
    this.saving ??= setTimeout(() => this.save(), wait);
  }

  /** Copies the database to the phone's own storage. */
  save(): void {
    clearTimeout(this.saving);
    this.saving = undefined;
    // sql.js closes and opens the file again to copy it, which drops both.
    const bytes = new Uint8Array(this.engine.export());
    this.saves += 1;
    this.engine.exec("PRAGMA foreign_keys = ON");
    put(this.filename, bytes);
  }

  /** Saves now what would be saved in a moment. */
  settle(): void {
    if (this.saving !== undefined) this.save();
  }

  close(): void {
    opened.delete(this);
    this.save();
    this.engine.close();
  }
}
