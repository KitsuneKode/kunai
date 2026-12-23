import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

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

/**
 * Done before it returns: she writes as she leaves, and closing the window ends
 * the process before a write in the background could finish.
 */
export function writeKannaMemory(memory: KannaMemory, path: string = kannaMemoryPath()): void {
  const draft = `${path}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(draft, JSON.stringify(memory));
    renameSync(draft, path);
  } catch {
    // A full disk or a read-only profile. She will not remember this one.
  }
}
