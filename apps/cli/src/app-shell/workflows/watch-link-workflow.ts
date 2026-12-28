import type { ShellWorkflowResult } from "@/app-shell/workflows/shell-workflows";
import {
  alignSessionToShareTarget,
  noteShareTarget,
} from "@/app/bootstrap/apply-resolved-share-target";
import { resolveShareTarget } from "@/app/bootstrap/resolve-share-target";
import type { Container } from "@/container";
import { parsePlaybackTargetRef } from "@/domain/share/playback-target-ref";
import { readClipboard } from "@/infra/clipboard";

/** `/watch`: open a Kunai app link, HTTPS share link, or compact code from the clipboard. */
export async function openCopiedLink(container: Container): Promise<ShellWorkflowResult> {
  const clip = await readClipboard();
  const ref = clip ? parsePlaybackTargetRef(clip) : null;
  if (!ref) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "No Kunai share link on the clipboard. Copy an https://, kunai://, or k1 code, then run /watch.",
    });
    return "handled";
  }
  const resolved = await resolveShareTarget(ref, container);
  noteShareTarget(container, resolved);
  // The same lane step as `--open` and protocol links, for both branches.
  alignSessionToShareTarget(container, resolved, ref);
  if (resolved.searchQuery) {
    container.stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: resolved.searchQuery });
    return "handled";
  }
  return {
    type: "history-entry",
    title: resolved.title,
    episode: resolved.episode,
    ...(resolved.startSeconds !== undefined ? { startSeconds: resolved.startSeconds } : {}),
  };
}
