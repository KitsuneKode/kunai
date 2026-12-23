import type { ProviderRuntimeContext } from "@kunai/types";

import {
  parseHlsMasterMaxHeight,
  parseHlsMasterRenditions,
  qualityLabelForClass,
} from "../shared/hls-ladder";
import {
  createDirectProviderResponseFetch,
  createProviderJsonFetch,
} from "../shared/provider-json-fetch";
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
  const text = createDirectProviderResponseFetch(providerId, label, 5_000);

  /**
   * What a playlist offers. The API usually says "Auto", so the playlist is read
   * for the real quality. An unreadable one says nothing here; the shared stream
   * check decides whether it plays.
   */
  const describePlaylist = async (context: ProviderRuntimeContext, url: string) => {
    const master = await text(context, url, "playlist")
      .then((response) => response.text())
      .catch(() => "");
    return {
      qualityHint: qualityLabelForClass(parseHlsMasterMaxHeight(master)),
      audioLanguages: parseHlsMasterRenditions(master, url).audioLanguages,
    };
  };

  return { json, describePlaylist };
}
