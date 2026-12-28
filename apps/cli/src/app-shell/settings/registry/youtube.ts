import type { SettingRowDef, SettingsRegistryContext } from "../types";

function readYoutubeMetadata(
  config: SettingsRegistryContext["config"],
): NonNullable<SettingsRegistryContext["config"]["youtubeMetadata"]> {
  return config.youtubeMetadata ?? {};
}

function mergeYoutubeField(
  config: SettingsRegistryContext["config"],
  field: keyof NonNullable<SettingsRegistryContext["config"]["youtubeMetadata"]>,
  value: string,
): SettingsRegistryContext["config"] {
  const prev = readYoutubeMetadata(config);
  const trimmed = value.trim();
  const next = { ...prev };
  if (trimmed) {
    Object.assign(next, { [field]: trimmed });
  } else {
    delete next[field];
  }
  return { ...config, youtubeMetadata: next };
}

export function youtubeSettingsRows(_ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "subheading",
      id: "subheading:youtube",
      label: "YouTube",
      detail: "Search, sign-in and skipping sponsors",
      configKeys: ["youtubeMetadata"],
    },
    {
      kind: "text",
      id: "youtubeMetadataInstanceUrl",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Invidious instance",
      detail: "Your own Invidious address. Leave empty to let Kunai choose",
      placeholder: "https://yewtu.be",
      read: (config) => readYoutubeMetadata(config).instanceUrl?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "instanceUrl", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataPipedApiUrl",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Piped address",
      detail: "Used for search when Invidious is down",
      placeholder: "https://pipedapi.kavin.rocks",
      read: (config) => readYoutubeMetadata(config).pipedApiUrl?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "pipedApiUrl", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataCookiesFromBrowser",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Cookies from browser",
      detail: "Use this browser's cookies for age-restricted videos (chrome, firefox)",
      placeholder: "chrome",
      sensitive: true,
      read: (config) => readYoutubeMetadata(config).cookiesFromBrowser?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "cookiesFromBrowser", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataCookiesFile",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Cookies file",
      detail: "A cookies.txt file, for videos that need you signed in",
      placeholder: "/path/to/cookies.txt",
      sensitive: true,
      read: (config) => readYoutubeMetadata(config).cookiesFile?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "cookiesFile", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataExtractorArgs",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Extra yt-dlp options",
      detail: "Passed to yt-dlp as --extractor-args",
      placeholder: "youtube:player_client=android",
      read: (config) => readYoutubeMetadata(config).extractorArgs?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "extractorArgs", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataPoToken",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "PO token",
      detail: "For videos YouTube refuses to play. Looks like visionos.gvs+MnRt...",
      placeholder: "visionos.gvs+MnRt...",
      sensitive: true,
      read: (config) => readYoutubeMetadata(config).poToken?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "poToken", value),
      validate: () => null,
    },
    {
      kind: "text",
      id: "youtubeMetadataSponsorblockRemove",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Skip with SponsorBlock",
      detail: "What to skip, with commas: sponsor,intro,outro",
      placeholder: "sponsor,intro,outro",
      read: (config) => readYoutubeMetadata(config).sponsorblockRemove?.trim() ?? "",
      apply: (config, value) => mergeYoutubeField(config, "sponsorblockRemove", value),
      validate: () => null,
    },
    {
      kind: "boolean",
      id: "youtubeMetadataAudioOnly",
      effectTiming: "next-playback",
      configKeys: ["youtubeMetadata"],
      label: "Audio only",
      detail: "Play YouTube sound without video for music and podcasts",
      read: (config) => readYoutubeMetadata(config).audioOnly === true,
      write: (config, value) => ({
        ...config,
        youtubeMetadata: { ...readYoutubeMetadata(config), audioOnly: value },
      }),
    },
    {
      kind: "boolean",
      id: "youtubeMetadataDearrow",
      effectTiming: "immediate",
      configKeys: ["youtubeMetadata"],
      label: "DeArrow titles",
      detail: "Replace clickbait YouTube titles with community titles",
      read: (config) => readYoutubeMetadata(config).dearrow === true,
      write: (config, value) => ({
        ...config,
        youtubeMetadata: { ...readYoutubeMetadata(config), dearrow: value },
      }),
    },
  ];
}
