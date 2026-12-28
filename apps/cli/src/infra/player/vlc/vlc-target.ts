import type { StreamInfo } from "@/domain/types";
import { materializeDeferredMediaDocument } from "@/services/playback/deferred-media-materializer";
import {
  isStremioPlayback,
  type checkStremioPlaybackPreflight,
} from "@/services/playback/stream-health-check";

import { prepareAddonStreamTarget } from "../addon-stream-relay";
import type { PlayerOptions } from "../PlayerService";
import { getSharedStreamGateway, type GatewaySession, type StreamGateway } from "../stream-gateway";
import { VlcLaunchError, type StreamAddress } from "./vlc-runtime";

type GatewaySessionFactory = ReturnType<typeof getSharedStreamGateway>["registerSession"];

/** The URL and subtitle VLC opens: direct, or through the loopback gateway. */
export async function prepareVlcTarget(
  stream: StreamInfo,
  options: Pick<PlayerOptions, "localPlaybackSource" | "abortSignal">,
  cleanups: Array<() => Promise<void> | void>,
  deps?: {
    readonly checkAddonPreflight?: typeof checkStremioPlaybackPreflight;
    readonly openAddonGateway?: () => StreamGateway;
  },
): Promise<{
  readonly url: string;
  readonly subtitle?: string;
  /** Where the stream really is, to ask it again when VLC stops partway. None for a file. */
  readonly address?: StreamAddress;
}> {
  const subtitle = stream.subtitle?.trim() || undefined;
  if (options.localPlaybackSource) {
    return subtitle ? { url: stream.url, subtitle } : { url: stream.url };
  }
  // Every addon stream (with or without headers) goes through a dedicated
  // guarded loopback relay so VLC never receives an addon's own URL.
  // `address` stays on the real upstream URL so `streamStillAnswers` rechecks
  // through the guard.
  if (isStremioPlayback(stream)) {
    const prepared = await prepareAddonStreamTarget({
      stream,
      abortSignal: options.abortSignal,
      relaySubtitles: subtitle ? [subtitle] : [],
      checkPreflight: deps?.checkAddonPreflight,
      openGateway: deps?.openAddonGateway,
    });
    if (!prepared.ok) {
      if (prepared.aborted) throw new DOMException("playback aborted", "AbortError");
      throw new VlcLaunchError("unsupported-stream", "Addon stream failed playback preflight.");
    }
    cleanups.push(() => prepared.target.stop());
    return {
      url: prepared.target.url,
      subtitle: prepared.target.subtitle,
      address: prepared.target.upstream,
    };
  }
  let document: Parameters<GatewaySessionFactory>[0]["document"];
  if (stream.deferredLocator?.trim()) {
    const materialized = await materializeDeferredMediaDocument(stream);
    cleanups.push(async () => await materialized.cleanup());
    document = {
      text: materialized.text,
      contentType: materialized.contentType,
      remoteUrls: materialized.remoteUrls,
    };
  }
  const needsHeaders = Object.values(stream.headers).some((value) => value.trim().length > 0);
  // A generated document is ours; the media it names is what can go away.
  const addressUrl = document ? document.remoteUrls[0] : stream.url;
  const address = addressUrl ? { url: addressUrl, headers: stream.headers } : undefined;
  if (!document && !needsHeaders) return { url: stream.url, subtitle, address };
  // Exactly the candidate's headers, injected by the gateway: VLC itself can
  // send only Referer and User-Agent, and the probed request had them all.
  const gateway: GatewaySession = getSharedStreamGateway().registerSession({
    ...(document ? { document } : { url: stream.url }),
    headers: stream.headers,
    subtitles: subtitle ? [subtitle] : [],
  });
  cleanups.push(() => gateway.stop());
  return { url: gateway.mediaUrl, subtitle: gateway.subtitleUrls[0], address };
}
