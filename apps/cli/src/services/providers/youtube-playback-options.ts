import { buildYoutubeYtdlProfile, getYoutubeProviderConfig } from "@kunai/providers/youtube";
import type { StreamCandidate } from "@kunai/types";

/**
 * Extractor args for this specific stream.
 *
 * Each YouTube source is one player client, and the stream carries the args that
 * select it. Falling back to the global config would collapse every lane onto the
 * same client and silently defeat failover.
 */
function extractorArgsFor(
  selected: StreamCandidate,
  config: ReturnType<typeof getYoutubeProviderConfig>,
): string | undefined {
  const metadata = selected.metadata as { readonly extractorArgs?: string } | undefined;
  if (typeof metadata?.extractorArgs === "string" && metadata.extractorArgs.trim()) {
    return metadata.extractorArgs;
  }
  return config.extractorArgs;
}

export function resolveYoutubeYtdlRawOptions(
  selected: StreamCandidate,
  subtitleLanguage?: string,
  config: ReturnType<typeof getYoutubeProviderConfig> = getYoutubeProviderConfig(),
): string | undefined {
  if (selected.protocol !== "youtube" && !selected.requiresYtdl) return undefined;
  const metadata = selected.metadata as
    | { readonly isLive?: boolean; readonly liveStatus?: string }
    | undefined;
  const isLive = metadata?.isLive === true || metadata?.liveStatus === "live";
  return buildYoutubeYtdlProfile({
    cookiesFromBrowser: config.cookiesFromBrowser,
    cookiesFile: config.cookiesFile,
    extractorArgs: extractorArgsFor(selected, config),
    poToken: config.poToken,
    // Native SponsorBlock timing owns streaming skips; yt-dlp's postprocessor flag is download-only.
    isLive,
    qualityLabel: selected.qualityLabel,
    subtitleLanguage,
  }).mpvRawOptions;
}

export function resolveYtdlFormatFromCandidate(selected: StreamCandidate): string {
  const metadata = selected.metadata as { readonly ytdlFormat?: string } | undefined;
  if (typeof metadata?.ytdlFormat === "string" && metadata.ytdlFormat.trim()) {
    return metadata.ytdlFormat;
  }
  const config = getYoutubeProviderConfig();
  const liveMetadata = selected.metadata as
    | { readonly isLive?: boolean; readonly liveStatus?: string }
    | undefined;
  const isLive = liveMetadata?.isLive === true || liveMetadata?.liveStatus === "live";
  return buildYoutubeYtdlProfile({
    cookiesFromBrowser: config.cookiesFromBrowser,
    cookiesFile: config.cookiesFile,
    extractorArgs: extractorArgsFor(selected, config),
    poToken: config.poToken,
    sponsorblockRemove: config.sponsorblockRemove,
    isLive,
    qualityLabel: selected.qualityLabel,
  }).mpvFormat;
}
