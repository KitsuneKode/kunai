import { join } from "node:path";

import { writeAtomicJson } from "@/infra/fs/atomic-write";
import type { KannaMemory } from "@kunai/design/kanna";
import { getKunaiPaths } from "@kunai/storage";

/**
 * What Kanna remembers between runs: how often she was petted, when she was
 * last about and the place she likes. It stays in this file. Losing it costs a
 * greeting, so it is never worth an error.
 */
export function kannaMemoryPath(): string {
  return join(getKunaiPaths().dataDir, "kanna.json");
}

function isMemory(value: unknown): value is KannaMemory {
  if (value === null || typeof value !== "object") return false;
  const { pets, lastSeen, spot } = value as Partial<KannaMemory>;
  if (!Number.isFinite(pets) || !Number.isFinite(lastSeen)) return false;
  return spot === null || (typeof spot?.ledge === "string" && Number.isFinite(spot.at));
}

export async function readKannaMemory(
  path: string = kannaMemoryPath(),
): Promise<KannaMemory | undefined> {
  try {
    const value: unknown = await Bun.file(path).json();
    return isMemory(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export async function writeKannaMemory(
  memory: KannaMemory,
  path: string = kannaMemoryPath(),
): Promise<void> {
  try {
    await writeAtomicJson(path, memory);
  } catch {
    // A full disk or a read-only profile. She will not remember this one.
  }
}
