import { launchPaletteTitle } from "@/app-shell/palette-title-launch";
import {
  alignSessionToShareTarget,
  noteShareTarget,
} from "@/app/bootstrap/apply-resolved-share-target";
import { resolveShareTarget } from "@/app/bootstrap/resolve-share-target";
import { primeShareBootstrapStartSeconds } from "@/app/bootstrap/share-bootstrap-start";
import type { Container } from "@/container";
import type { PlaybackTargetRef } from "@/domain/share/playback-target-ref";

/** Play what a link names, from wherever the person is: browsing, watching or in between. */
export async function openShareRef(container: Container, ref: PlaybackTargetRef): Promise<void> {
  const resolved = await resolveShareTarget(ref, container);
  noteShareTarget(container, resolved);
  alignSessionToShareTarget(container, resolved, ref);
  if (resolved.searchQuery) {
    container.stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: resolved.searchQuery });
    return;
  }
  primeShareBootstrapStartSeconds(resolved.startSeconds);
  launchPaletteTitle(container, { title: resolved.title, episode: resolved.episode });
}
