import { discoverMpvInvocation } from "@/infra/player/mpv-discovery";
import { isAllowedMpvUrl } from "@/infra/player/mpv-playback-url";
import { openExternalUrl, type ExternalOpenResult } from "@/infra/shell/open-external-url";

import { spawnTrailerMpv } from "./trailer-mpv";

export type TrailerPlaybackPort = {
  /** Play a URL in mpv (yt-dlp). Returns false if it could not start. */
  readonly playUrl: (url: string) => Promise<boolean>;
  readonly openInBrowser: (url: string) => Promise<void>;
};

/** Play a trailer in mpv, falling back to the browser when mpv/yt-dlp cannot. */
export async function playTrailer(
  port: TrailerPlaybackPort,
  url: string | undefined,
): Promise<void> {
  if (!url) return;
  let played = false;
  try {
    played = await port.playUrl(url);
  } catch {
    played = false;
  }
  if (!played) await port.openInBrowser(url);
}

export type BrowseExternalHandlers = {
  readonly onPlayTrailer: (url: string) => void;
  readonly onOpenLink: (url: string) => void;
};

export function createBrowseExternalHandlers(
  onFailure: (result: Extract<ExternalOpenResult, { ok: false }>) => void,
): BrowseExternalHandlers {
  const openInBrowser = async (target: string) => {
    const opened = await openExternalUrl(target);
    if (!opened.ok) onFailure(opened);
  };
  return {
    onPlayTrailer: (url) => {
      void playTrailer(
        {
          playUrl: async (target) => {
            const mpvInvocation = discoverMpvInvocation();
            if (!mpvInvocation || !isAllowedMpvUrl(target, "remote")) return false;
            return spawnTrailerMpv(mpvInvocation.argv, target);
          },
          openInBrowser,
        },
        url,
      );
    },
    onOpenLink: (url) => {
      void openInBrowser(url);
    },
  };
}
