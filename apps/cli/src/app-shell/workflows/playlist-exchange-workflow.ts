import { mkdir, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { buildPickerActionContext, chooseFromListShell } from "@/app-shell/pickers";
import type { Container } from "@/container";
import type { KunaiPlaylistDocument } from "@/services/playlists/KunaiPlaylistFormat";
import { getKunaiPaths } from "@/services/storage/storage-read-models";

/** Export and import of durable playlists through the app-data exchange folder. */

async function ensurePlaylistExchangeDir(): Promise<string> {
  const dir = join(getKunaiPaths().dataDir, "playlists");
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Write one playlist to a file. Returns what to tell the person who asked. */
export async function exportDurablePlaylist(
  container: Container,
  playlist: { readonly id: string; readonly name: string },
): Promise<string> {
  // The file carries progress too, so it needs the playlist's own history rows.
  const titleIds = container.durablePlaylistService
    .listItems(playlist.id)
    .map((item) => item.titleId);
  const document = container.durablePlaylistService.exportPlaylist(
    playlist.id,
    playlist.name,
    container.historyRepository.listByTitleIds(titleIds),
  );
  const dir = await ensurePlaylistExchangeDir();
  const filePath = join(dir, `${safeFileSlug(playlist.name)}.kunai-playlist.json`);
  await Bun.write(filePath, `${JSON.stringify(document, null, 2)}\n`);
  return `Saved to ${filePath}`;
}

/** Pick a file from the playlist folder and keep it as a playlist. */
export async function importDurablePlaylist(container: Container): Promise<string | null> {
  const dir = await ensurePlaylistExchangeDir();
  const files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  if (files.length === 0) return `No playlist files in ${dir}`;

  const picked = await chooseFromListShell({
    title: "Open a playlist file",
    subtitle: dir,
    actionContext: buildPickerActionContext({ container, taskLabel: "Playlists" }),
    options: files.map((file) => ({ value: join(dir, file), label: basename(file) })),
  });
  if (!picked) return null;
  const document = parseKunaiPlaylistDocument(await readFile(picked, "utf8"));
  return `Added ${container.durablePlaylistService.importPlaylist(document).name}.`;
}

function parseKunaiPlaylistDocument(json: string): KunaiPlaylistDocument {
  const parsed = JSON.parse(json) as KunaiPlaylistDocument;
  if (parsed.format !== "kunai-playlist" || parsed.version !== 1 || !Array.isArray(parsed.items)) {
    throw new Error("That file is not a Kunai playlist.");
  }
  return parsed;
}

function safeFileSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "playlist";
}
