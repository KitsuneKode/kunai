import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, rmdir } from "node:fs/promises";

import { writeAtomicJson } from "@/infra/fs/atomic-write";

import {
  isInsideStagingRoot,
  removeStagingAndPruneParents,
  transactionFilePath,
  type InstallLayoutPaths,
} from "./install-layout";

export interface InstallTransactionRecord {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly kind: "install" | "upgrade" | "rollback" | "uninstall";
  readonly pid: number;
  readonly version?: string;
  readonly stagingDir?: string;
  readonly startedAt: string;
}

export type BeginInstallTransactionInput = {
  readonly kind: InstallTransactionRecord["kind"];
  readonly version?: string;
  readonly stagingDir?: string;
  readonly startedAt?: string;
  readonly pid?: number;
  readonly id?: string;
};

export type InstallTransactionInspection =
  | { readonly status: "missing" }
  | { readonly status: "present"; readonly record: InstallTransactionRecord }
  | { readonly status: "invalid"; readonly detail: string };

const KINDS = new Set(["install", "upgrade", "rollback", "uninstall"]);

type TransactionRecordInput = {
  readonly schemaVersion?: unknown;
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly pid?: unknown;
  readonly startedAt?: unknown;
  readonly version?: unknown;
  readonly stagingDir?: unknown;
};

type MutableTransactionRecord = {
  -readonly [K in keyof InstallTransactionRecord]: InstallTransactionRecord[K];
};

function isObjectLike<T>(value: T): value is T & object {
  return value !== null && !Array.isArray(value) && value instanceof Object;
}

function isStringValue<T>(value: T): value is T & string {
  return Object.prototype.toString.call(value) === "[object String]";
}

function isNonEmptyString<T>(value: T): value is T & string {
  return isStringValue(value) && value.length > 0;
}

function isIntegerValue<T>(value: T): value is T & number {
  return Number.isInteger(value);
}

function parseRecord<T>(raw: T): InstallTransactionRecord | null {
  if (!isObjectLike(raw)) return null;
  // SAFETY: raw is a parsed JSON object; every field is validated before use.
  const value = raw as TransactionRecordInput;
  if (value.schemaVersion !== 1) return null;
  if (!isNonEmptyString(value.id)) return null;
  if (!isStringValue(value.kind) || !KINDS.has(value.kind)) return null;
  if (!isIntegerValue(value.pid)) return null;
  if (!isNonEmptyString(value.startedAt) || Number.isNaN(Date.parse(value.startedAt))) {
    return null;
  }
  if (value.version !== undefined && !isNonEmptyString(value.version)) return null;
  if (value.stagingDir !== undefined && !isNonEmptyString(value.stagingDir)) return null;

  const record: MutableTransactionRecord = {
    schemaVersion: 1,
    id: value.id,
    // SAFETY: KINDS holds exactly the transaction kind union members.
    kind: value.kind as InstallTransactionRecord["kind"],
    pid: value.pid,
    startedAt: value.startedAt,
  };
  if (value.version !== undefined) record.version = value.version;
  if (value.stagingDir !== undefined) record.stagingDir = value.stagingDir;
  return record;
}

function newTransactionId(): string {
  return `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}`;
}

export async function beginInstallTransaction(
  layout: Pick<InstallLayoutPaths, "transactionsDir">,
  input: BeginInstallTransactionInput,
  writeRecord: typeof writeAtomicJson = writeAtomicJson,
): Promise<InstallTransactionRecord> {
  const record: MutableTransactionRecord = {
    schemaVersion: 1,
    id: input.id ?? newTransactionId(),
    kind: input.kind,
    pid: input.pid ?? process.pid,
    startedAt: input.startedAt ?? new Date().toISOString(),
  };
  if (input.version !== undefined) record.version = input.version;
  if (input.stagingDir !== undefined) record.stagingDir = input.stagingDir;
  // `cleanupAbandonedTransactions` removes the directory once it is empty. A
  // concurrent activation that has made it but not yet created its temp file
  // loses the directory under it (ENOENT), so recreate it and write again.
  for (let attempt = 1; ; attempt += 1) {
    await mkdir(layout.transactionsDir, { recursive: true });
    try {
      await writeRecord(transactionFilePath(layout, record.id), record);
      return record;
    } catch (error) {
      if (attempt >= 3 || !isMissingPathError(error)) throw error;
    }
  }
}

function isMissingPathError<T>(error: T): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function finishInstallTransaction(
  layout: Pick<InstallLayoutPaths, "transactionsDir">,
  id: string,
): Promise<void> {
  await rm(transactionFilePath(layout, id), { force: true }).catch(() => {});
}

export async function inspectInstallTransaction(
  layout: Pick<InstallLayoutPaths, "transactionsDir">,
  id: string,
): Promise<InstallTransactionInspection> {
  const path = transactionFilePath(layout, id);
  if (!existsSync(path)) return { status: "missing" };
  try {
    const record = parseRecord(JSON.parse(await readFile(path, "utf8")));
    if (!record) {
      return { status: "invalid", detail: "Transaction failed schema validation" };
    }
    return { status: "present", record };
  } catch {
    return { status: "invalid", detail: "Transaction is not valid JSON" };
  }
}

export async function listInstallTransactions(
  layout: Pick<InstallLayoutPaths, "transactionsDir">,
): Promise<readonly InstallTransactionRecord[]> {
  if (!existsSync(layout.transactionsDir)) return [];
  // SAFETY: readdir failure recovers as an empty listing of .json names.
  const entries = await readdir(layout.transactionsDir).catch(() => [] as string[]);
  const jsonIds = entries
    .filter((entry) => entry.endsWith(".json"))
    .map((entry) => entry.slice(0, -".json".length));
  const inspections = await Promise.all(
    jsonIds.map((id) => inspectInstallTransaction(layout, id)),
  );
  const records = inspections
    .filter((inspection) => inspection.status === "present")
    .map((inspection) => inspection.record);
  return records.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Remove transaction records whose owning PID is no longer alive. */
export async function cleanupAbandonedTransactions(
  layout: Pick<InstallLayoutPaths, "transactionsDir" | "stagingRoot">,
): Promise<number> {
  if (!existsSync(layout.transactionsDir)) return 0;
  let cleaned = 0;
  for (const record of await listInstallTransactions(layout)) {
    if (isProcessAlive(record.pid)) continue;
    // Only reclaim staging paths that genuinely live under our staging root — a
    // record carrying a path from elsewhere must never trigger a recursive rm.
    if (record.stagingDir && isInsideStagingRoot(record.stagingDir, layout.stagingRoot)) {
      await removeStagingAndPruneParents(record.stagingDir, layout.stagingRoot);
    }
    await finishInstallTransaction(layout, record.id);
    cleaned += 1;
  }
  await rmdir(layout.transactionsDir).catch(() => {});
  return cleaned;
}

function isProcessAlive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
