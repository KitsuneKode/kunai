// Data rewrites that run once in code, recorded beside the SQL migrations.

import type { KunaiDatabase } from "./sqlite";

const CONSOLIDATOR_MIGRATION_ID = "history_identity_consolidator_v1";
const WATCH_LEDGER_BACKFILL_ID = "history_watch_ledger_backfill_v1";

export function isDataMigrationApplied(db: KunaiDatabase, migrationId: string): boolean {
  const row = db
    .query<{ id: string }, [string]>("SELECT id FROM __kunai_migrations WHERE id = ?")
    .get(migrationId);
  return row !== null;
}

export function markDataMigrationApplied(db: KunaiDatabase, migrationId: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS __kunai_migrations (
      id TEXT PRIMARY KEY,
      database_name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  if (isDataMigrationApplied(db, migrationId)) return;
  db.query("INSERT INTO __kunai_migrations (id, database_name, applied_at) VALUES (?, ?, ?)").run(
    migrationId,
    "data",
    new Date().toISOString(),
  );
}

export function isHistoryIdentityConsolidatorApplied(db: KunaiDatabase): boolean {
  return isDataMigrationApplied(db, CONSOLIDATOR_MIGRATION_ID);
}

export function markHistoryIdentityConsolidatorApplied(db: KunaiDatabase): void {
  markDataMigrationApplied(db, CONSOLIDATOR_MIGRATION_ID);
}

export function isWatchLedgerBackfillApplied(db: KunaiDatabase): boolean {
  return isDataMigrationApplied(db, WATCH_LEDGER_BACKFILL_ID);
}

export function markWatchLedgerBackfillApplied(db: KunaiDatabase): void {
  markDataMigrationApplied(db, WATCH_LEDGER_BACKFILL_ID);
}
