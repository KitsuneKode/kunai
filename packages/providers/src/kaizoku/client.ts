import type { ProviderRuntimeContext } from "@kunai/types";

import { describeHlsPlaylist, qualityLabelForClass } from "../shared/hls-ladder";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";

/** What the anime and the film source share: one API, and one proxy in front of the video. */
export const KAIZOKU_API_ORIGIN = "https://api.kaizoku.site";
const SITE_ORIGIN = "https://kaizoku.site";

export function createKaizokuClient(providerId: string, label: string, timeoutMs: number) {
  const json = createProviderJsonFetch({
    providerId,
    label,
    origin: SITE_ORIGIN,
    userAgent: CHROME_137_USER_AGENT,
    timeoutMs,
  });

  /** The API usually says "Auto", so the playlist is read for the real quality. */
  const describePlaylist = async (context: ProviderRuntimeContext, url: string) => {
    // Asked the way the player asks: without headers of its own.
    const { qualityClass, audioLanguages } = await describeHlsPlaylist(context, url, {
      timeoutMs: 5_000,
    });
    return { qualityHint: qualityLabelForClass(qualityClass), audioLanguages };
  };

  return { json, describePlaylist };
}
