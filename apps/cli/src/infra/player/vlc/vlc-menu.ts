import type { PlayerOptions } from "../PlayerService";

/** How long the menu waits for a number before it closes itself. */
export const VLC_MENU_MS = 10_000;

export type VlcMenuAction =
  | "copy-link"
  | "source"
  | "quality"
  | "sub-or-dub"
  | "reload"
  | "episode"
  | "auto-skip";

type VlcMenuItem = { readonly action: VlcMenuAction; readonly label: string };

/**
 * What Kunai's menu offers for the file in VLC. A downloaded file has no other
 * source or quality, a film has no episodes, and only anime has sub and dub.
 */
export function vlcMenuItems(
  file: Pick<PlayerOptions, "shareLinkContext" | "localPlaybackSource">,
  autoSkips: boolean,
): readonly VlcMenuItem[] {
  const shared = file.shareLinkContext;
  const online = file.localPlaybackSource === undefined;
  const video = shared?.mode === "youtube";
  const items: VlcMenuItem[] = [];
  if (shared) items.push({ action: "copy-link", label: "Copy a link to this moment" });
  if (online && !video) items.push({ action: "source", label: "Another source" });
  if (online) items.push({ action: "quality", label: "Quality" });
  if (online && shared?.mode === "anime") items.push({ action: "sub-or-dub", label: "Sub or dub" });
  if (online) items.push({ action: "reload", label: "Reload the stream" });
  if (shared?.episode) items.push({ action: "episode", label: "Episodes" });
  if (!video) {
    items.push({
      action: "auto-skip",
      label: autoSkips ? "Stop skipping by itself" : "Skip intros by itself",
    });
  }
  return items;
}

/** The menu as VLC writes it: one line per number, and how to close it. */
export function vlcMenuText(items: readonly VlcMenuItem[]): string {
  const lines = items.map((item, index) => `${index + 1}   ${item.label}`);
  return ["Kunai", ...lines, "?   Close"].join("\n");
}
