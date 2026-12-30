import { toYoutubeSubtitlePreferenceTokens } from "@kunai/providers/youtube";

/** Match both underscore and hyphen locale tags on launch and on file replacement. */
export function toYoutubeMpvSlang(preference?: string): string | null {
  return toYoutubeSubtitlePreferenceTokens(preference?.replace("_", "-")).mpvSlang;
}
