import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isJsonNumber, isJsonObject, type JsonValue } from "@kunai/types";

/**
 * VLC's web interface runs Lua, so the page Kunai polls can do what VLC has no
 * command for: write on the picture, and say which key was pressed in the
 * window. Measured on VLC 3.0.24 (`.docs/player-dossiers/vlc.md`).
 *
 * The first and last lines are VLC's own `status.json`. The rest is guarded, so
 * a VLC without one of these functions still reports its state.
 *
 * `key-pressed` keeps its value until the next key, so it is set back to 0,
 * which VLC has no action for. The channel is Kunai's own: a message replaces
 * the last one of ours and leaves VLC's volume and position text alone.
 */
const STATUS_PAGE = `<?vlc
local httprequests = require "httprequests"
httprequests.processcommands()
local status = httprequests.getstatus(true)
pcall(function()
  local vlc_itself = vlc.object.libvlc()
  local key = vlc.var.get(vlc_itself, "key-pressed")
  if key and key ~= 0 then
    vlc.var.set(vlc_itself, "key-pressed", 0)
    status.kunaikey = key
  end
end)
pcall(function()
  if _GET["say"] then
    vlc.osd.message(_GET["say"], 7001, _GET["at"], tonumber(_GET["ms"]) * 1000)
  end
end)
httprequests.printTableAsJson(status)
?>
`;

/** Write the pages VLC serves for one session, and return the folder for `--http-src`. */
export async function writeVlcPages(sessionDir: string): Promise<string> {
  const root = join(sessionDir, "http");
  await mkdir(join(root, "requests"), { recursive: true });
  await writeFile(join(root, "requests", "status.json"), STATUS_PAGE);
  return root;
}

/** Where a message goes: prompts sit low like mpv's, notices at the top. */
export type VlcMessagePlace = "bottom-right" | "top";

/** The query that writes `text` on the picture. */
export function buildVlcSayQuery(text: string, ms: number, at: VlcMessagePlace): string {
  return `say=${encodeURIComponent(text)}&ms=${Math.round(ms)}&at=${at}`;
}

/** VLC's key codes for the keys Kunai answers inside its window. */
export type VlcKey = "enter" | "backspace" | "n" | "p";
const KEYS = new Map<number, VlcKey>([
  [13, "enter"],
  [8, "backspace"],
  [110, "n"],
  [112, "p"],
]);

/** The key pressed in VLC's window since the last answer, when it is one of ours. */
export function vlcKeyIn(answer: JsonValue | null): VlcKey | null {
  if (!isJsonObject(answer) || !isJsonNumber(answer.kunaikey)) return null;
  return KEYS.get(answer.kunaikey) ?? null;
}
