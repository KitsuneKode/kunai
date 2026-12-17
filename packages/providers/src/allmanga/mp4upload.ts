import type { ProviderRuntimeContext } from "@kunai/types";

import { providerFetch } from "../runtime/fetch";
import { createTimeoutSignal } from "../shared/timeout-signal";
import type { StreamLink } from "./api-client";

export function parseHttpUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}
const MP4UPLOAD_REFERER = "https://www.mp4upload.com";

/**
 * ani-cli `get_links` mp4upload branch: scrape the embed HTML for `src: "…"`,
 * then play with referrer https://www.mp4upload.com (+ tls-verify=no at mpv).
 */
export async function fetchMp4UploadLinks(
  embedUrl: string,
  siteReferer: string,
  ua: string,
  context: ProviderRuntimeContext,
  signal?: AbortSignal,
): Promise<StreamLink[]> {
  const response = await providerFetch(context, embedUrl, {
    signal: createTimeoutSignal(signal, 10_000),
    headers: { Referer: siteReferer, "User-Agent": ua },
  });
  if (!response.ok) return [];

  const html = await response.text();
  // Match ani-cli: sed -nE 's|.*src: "([^"]*)"[[:space:]]*|Mp4Upload >\1|p'
  const match = /src:\s*"([^"]+)"/.exec(html);
  const videoUrl = match?.[1]?.trim();
  if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) return [];

  return [
    {
      url: videoUrl,
      quality: "Mp4",
      sourceName: "Mp4",
      referer: MP4UPLOAD_REFERER,
      protocol: "mp4",
      container: "mp4",
    },
  ];
}

function isMp4UploadHost(url: string): boolean {
  const parsed = parseHttpUrl(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "mp4upload.com" || host.endsWith(".mp4upload.com");
}

export function isMp4UploadSource(sourceName: string, decodedUrl: string): boolean {
  return sourceName === "Mp4" || isMp4UploadHost(decodedUrl);
}

export function resolveDirectStreamReferer(
  decodedUrl: string,
  siteReferer: string,
): string | undefined {
  if (decodedUrl.includes("tools.fast4speed.rsvp")) return siteReferer;
  if (isMp4UploadHost(decodedUrl)) return MP4UPLOAD_REFERER;
  return undefined;
}
