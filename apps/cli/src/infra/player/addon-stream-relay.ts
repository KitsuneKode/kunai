import type { StreamInfo } from "@/domain/types";
import {
  checkStremioPlaybackPreflight,
  type StreamPreflightResult,
} from "@/services/playback/stream-health-check";

import { createStreamGateway, type StreamGateway } from "./stream-gateway";

/**
 * One guarded loopback relay target for a Stremio addon stream.
 *
 * Every player (one-shot mpv, persistent mpv, VLC) opens `url` and never
 * receives the addon's own address or headers. `upstream` retains the real
 * address strictly for guarded rechecks (`streamStillAnswers`, reconnect
 * preflight). `stop()` closes only this relay's loopback server so a next
 * episode, prefetched episode, or reconnect cannot kill another active stream.
 */
export interface AddonStreamRelayTarget {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly subtitle?: string;
  readonly upstream: {
    readonly url: string;
    readonly headers: Record<string, string>;
  };
  readonly stop: () => void;
}

export type PrepareAddonStreamResult =
  | { readonly ok: true; readonly target: AddonStreamRelayTarget }
  | {
      readonly ok: false;
      readonly preflight: StreamPreflightResult;
      readonly aborted: boolean;
    };

/**
 * Verify an addon stream with the strict guarded probe, then open a dedicated
 * loopback gateway for it. Every redirect, playlist URI, and segment hop flows
 * through the gateway's guard; the player only ever sees `127.0.0.1`.
 */
export async function prepareAddonStreamTarget(input: {
  readonly stream: Pick<StreamInfo, "url" | "headers"> & { readonly subtitle?: string | null };
  readonly abortSignal?: AbortSignal;
  /** External subtitle URLs to serve through the gateway (VLC); mpv localizes its own files. */
  readonly relaySubtitles?: readonly string[];
  readonly checkPreflight?: typeof checkStremioPlaybackPreflight;
  readonly openGateway?: () => StreamGateway;
}): Promise<PrepareAddonStreamResult> {
  if (input.abortSignal?.aborted) {
    return { ok: false, preflight: { status: "timeout" }, aborted: true };
  }
  const preflight = await (input.checkPreflight ?? checkStremioPlaybackPreflight)(
    { url: input.stream.url, headers: input.stream.headers },
    input.abortSignal,
  );
  if (input.abortSignal?.aborted) {
    return { ok: false, preflight, aborted: true };
  }
  if (preflight.status !== "reachable") {
    return { ok: false, preflight, aborted: false };
  }
  const gateway = (input.openGateway ?? createStreamGateway)();
  try {
    const session = gateway.registerSession({
      url: input.stream.url,
      headers: input.stream.headers,
      subtitles: input.relaySubtitles ?? [],
      untrusted: true,
    });
    if (input.abortSignal?.aborted) {
      gateway.stop();
      return { ok: false, preflight, aborted: true };
    }
    return {
      ok: true,
      target: {
        url: session.mediaUrl,
        headers: {},
        ...(session.subtitleUrls[0] ? { subtitle: session.subtitleUrls[0] } : null),
        upstream: { url: input.stream.url, headers: input.stream.headers },
        stop: () => gateway.stop(),
      },
    };
  } catch (error) {
    gateway.stop();
    throw error;
  }
}

/** Human-readable refusal detail for an addon preflight failure (never includes URLs or tokens). */
export function describeAddonPreflightRefusal(
  result: Extract<PrepareAddonStreamResult, { readonly ok: false }>,
): string {
  if (result.aborted) return "playback superseded";
  return result.preflight.status === "unreachable"
    ? result.preflight.reason
    : result.preflight.status;
}

/**
 * Mutable single-slot relay owner for a persistent player process: keeps the
 * currently playing episode's relay alive until its replacement is accepted,
 * and stops every retired relay cleanly on swap or teardown.
 */
export class AddonRelaySlot {
  private active: AddonStreamRelayTarget | null = null;

  constructor(
    private readonly getDeps?: () => {
      readonly checkAddonPreflight?: typeof checkStremioPlaybackPreflight;
      readonly openAddonGateway?: () => StreamGateway;
    },
  ) {}

  replace(next: AddonStreamRelayTarget | null): void {
    const previous = this.active;
    this.active = next;
    if (previous && previous !== next) previous.stop();
  }

  prepare(
    stream: Pick<StreamInfo, "url" | "headers"> & { readonly subtitle?: string | null },
    abortSignal?: AbortSignal,
  ): Promise<PrepareAddonStreamResult> {
    const deps = this.getDeps?.();
    return prepareAddonStreamTarget({
      stream,
      abortSignal,
      checkPreflight: deps?.checkAddonPreflight,
      openGateway: deps?.openAddonGateway,
    });
  }
}
