import { resolveShareTarget, type ResolvedShareTarget } from "@/app/bootstrap/resolve-share-target";
import { setShareBootstrapStartSeconds } from "@/app/bootstrap/share-bootstrap-start";
import { alignSessionLane } from "@/app/playback/launch-lane";
import type { Container } from "@/container";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { KunaiShareAction, PlaybackTargetRef } from "@/domain/share/playback-target-ref";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";

export type ShareBootstrapLaunch = {
  readonly query?: string;
  /** A search link's episode, armed like `-e` once the search picks its title. */
  readonly requestedEpisode?: { readonly season: number; readonly episode: number };
  readonly title?: TitleInfo | null;
  readonly episode?: EpisodeInfo | null;
  readonly autoPickSearchResultIndex?: number;
  readonly download?: boolean;
};

export async function applyShareRefLaunch(
  container: Container,
  input: { readonly action: KunaiShareAction; readonly ref: PlaybackTargetRef },
): Promise<ShareBootstrapLaunch> {
  const resolved = await resolveShareTarget(input.ref, container, { action: input.action });
  applyResolvedShareSideEffects(container, resolved, input.ref);
  return resolvedShareToBootstrap(resolved);
}

export function applyResolvedShareSideEffects(
  container: Container,
  resolved: ResolvedShareTarget,
  ref: PlaybackTargetRef,
): void {
  if (resolved.note) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: resolved.note,
    });
  }
  if (resolved.startSeconds !== undefined) {
    setShareBootstrapStartSeconds(resolved.startSeconds);
  }
  alignSessionToShareTarget(container, resolved, ref);
}

/**
 * The lane a share link plays in — every lane, not only anime. A YouTube or
 * TMDB link opened in another lane used to keep the recipient's previous mode
 * and provider. A room in the link is kept to ask about. Shared by `--open`, protocol handoff and `/watch`.
 */
export function alignSessionToShareTarget(
  container: Container,
  resolved: ResolvedShareTarget,
  ref: PlaybackTargetRef,
): void {
  if (ref.room) container.watchTogether.invite(ref.room);
  const hintedProviderId = ref.hint?.providerId?.trim();
  alignSessionLane(container, {
    mode: resolved.mode,
    preferredProviderId:
      hintedProviderId && !resolved.note?.includes("isn't available")
        ? hintedProviderId
        : undefined,
    title: resolved.title ?? undefined,
  });
}

function resolvedShareToBootstrap(resolved: ResolvedShareTarget): ShareBootstrapLaunch {
  if (resolved.searchQuery) {
    return {
      query: resolved.searchQuery,
      ...(resolved.episode
        ? {
            requestedEpisode: {
              season: resolved.episode.season,
              episode: resolved.episode.episode,
            },
          }
        : null),
      autoPickSearchResultIndex: resolved.autoPickIndex,
      ...(resolved.download ? { download: true } : {}),
    };
  }
  return {
    title: resolved.title,
    episode: resolved.episode ?? null,
    ...(resolved.download ? { download: true } : {}),
  };
}

/**
 * Feedback for `/watch`. A search link opens the query mid-session and leaves
 * the pick to the viewer, so the episode and time it names are said, not
 * silently dropped; `--open` arms them instead (see `requestedEpisode`).
 */
export function noteShareTarget(
  container: Pick<Container, "stateManager">,
  resolved: ResolvedShareTarget,
): void {
  const named = resolved.searchQuery ? shareCoordinates(resolved) : undefined;
  const pick = named ? `This link names ${named}: choose the title, then that episode.` : undefined;
  const note = [resolved.note, pick].filter(Boolean).join(" ");
  if (note) container.stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note });
}

function shareCoordinates(resolved: ResolvedShareTarget): string | undefined {
  const { episode, startSeconds } = resolved;
  const code = episode ? seasonEpisodeCode(episode.season, episode.episode) : undefined;
  const at =
    startSeconds !== undefined
      ? `${Math.floor(startSeconds / 60)}:${String(Math.floor(startSeconds % 60)).padStart(2, "0")}`
      : undefined;
  if (code && at) return `${code} at ${at}`;
  return code ?? (at ? `a start time of ${at}` : undefined);
}
