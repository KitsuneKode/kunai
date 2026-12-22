import { join } from "node:path";

import { writeAtomicJson } from "@/infra/fs/atomic-write";
import { parseKannaMemory, type KannaMemory } from "@kunai/design/kanna";
import { getKunaiPaths } from "@kunai/storage";

/**
 * What Kanna remembers between runs: how often she was petted, when she was
 * last about and the place she likes. It stays in this file. Losing it costs a
 * greeting, so it is never worth an error.
 */
export function kannaMemoryPath(): string {
  return join(getKunaiPaths().dataDir, "kanna.json");
}

export async function readKannaMemory(
  path: string = kannaMemoryPath(),
): Promise<KannaMemory | undefined> {
  try {
    return parseKannaMemory(await Bun.file(path).text());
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
