import type { Container } from "@/container";
import { isJsonString, type JsonObject, type LooseJsonValue } from "@kunai/types";

import type { PhoneAnimeTitle, PhoneQuality, PhoneSettings } from "./phone-types";

type Config = Pick<Container["config"], "getRaw" | "update" | "save">;

const QUALITIES = [
  "best",
  "2160p",
  "1440p",
  "1080p",
  "720p",
  "480p",
] as const satisfies readonly PhoneQuality[];
const ANIME_TITLES = [
  "english",
  "romaji",
  "native",
  "provider",
] as const satisfies readonly PhoneAnimeTitle[];

function parseQuality(value: string | undefined): PhoneQuality | undefined {
  return QUALITIES.find((quality) => quality === value);
}

function parseAnimeTitle(value: string | undefined): PhoneAnimeTitle | undefined {
  return ANIME_TITLES.find((title) => title === value);
}

/** Whether `value` is a valid setting for `key` — shared between `/api/settings` and backup import. */
export function isValidPhoneSettingValue(
  key: keyof PhoneSettings,
  value: LooseJsonValue | undefined,
): boolean {
  switch (key) {
    case "movieSubtitles":
    case "seriesSubtitles":
    case "animeSubtitles":
      return isJsonString(value) && /^(?:none|[a-z]{2})$/.test(value);
    case "movieAudio":
    case "seriesAudio":
      return isJsonString(value) && /^(?:original|dub|[a-z]{2})$/.test(value);
    case "animeAudio":
      return value === "original" || value === "dub";
    case "movieQuality":
    case "seriesQuality":
    case "animeQuality":
      return isJsonString(value) && parseQuality(value) !== undefined;
    case "animeTitlePreference":
      return isJsonString(value) && parseAnimeTitle(value) !== undefined;
    case "subtitleAddon":
    case "autoNext":
    case "skipIntro":
    case "skipRecap":
    case "skipCredits":
    case "skipFillerEpisodes":
    case "skipRecapEpisodes":
      return value === true || value === false;
  }
}

function readQuality(value: string | undefined): PhoneQuality {
  return parseQuality(value) ?? "best";
}

function readAnimeTitle(value: string | undefined): PhoneAnimeTitle {
  return parseAnimeTitle(value) ?? "english";
}

export function readSettings(config: Config): PhoneSettings {
  const { movieLanguageProfile, seriesLanguageProfile, animeLanguageProfile, ...raw } =
    config.getRaw();
  return {
    movieSubtitles: movieLanguageProfile.subtitle,
    seriesSubtitles: seriesLanguageProfile.subtitle,
    animeSubtitles: animeLanguageProfile.subtitle,
    movieAudio: movieLanguageProfile.audio,
    seriesAudio: seriesLanguageProfile.audio,
    animeAudio: ["dub", "en"].includes(animeLanguageProfile.audio) ? "dub" : "original",
    movieQuality: readQuality(movieLanguageProfile.quality),
    seriesQuality: readQuality(seriesLanguageProfile.quality),
    animeQuality: readQuality(animeLanguageProfile.quality),
    animeTitlePreference: readAnimeTitle(raw.animeTitlePreference),
    subtitleAddon: raw.subtitleAddon === true,
    autoNext: raw.autoNext,
    skipIntro: raw.skipIntro,
    skipRecap: raw.skipRecap,
    skipCredits: raw.skipCredits,
    skipFillerEpisodes: raw.skipFillerEpisodes,
    skipRecapEpisodes: raw.skipRecapEpisodes,
  };
}

const SUBTITLE_PROFILES = [
  ["movieSubtitles", "movieLanguageProfile"],
  ["seriesSubtitles", "seriesLanguageProfile"],
  ["animeSubtitles", "animeLanguageProfile"],
] as const;

const AUDIO_PROFILES = [
  ["movieAudio", "movieLanguageProfile"],
  ["seriesAudio", "seriesLanguageProfile"],
] as const;

const QUALITY_PROFILES = [
  ["movieQuality", "movieLanguageProfile"],
  ["seriesQuality", "seriesLanguageProfile"],
  ["animeQuality", "animeLanguageProfile"],
] as const;

const SWITCHES = [
  "subtitleAddon",
  "autoNext",
  "skipIntro",
  "skipRecap",
  "skipCredits",
  "skipFillerEpisodes",
  "skipRecapEpisodes",
] as const satisfies readonly (keyof PhoneSettings)[];

/** Takes the settings the page sent and leaves the rest. Null when one makes no sense. */
export async function changeSettings(
  config: Config,
  { animeAudio, animeTitlePreference, ...rest }: JsonObject,
): Promise<PhoneSettings | null> {
  if ("subtitles" in rest) return null;
  const raw = config.getRaw();
  const change: Parameters<Config["update"]>[0] = {};
  const previous: Parameters<Config["update"]>[0] = {};
  for (const [field, profile] of SUBTITLE_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value) || !/^(?:none|[a-z]{2})$/.test(value)) return null;
    if (previous[profile] === undefined) previous[profile] = raw[profile];
    change[profile] = { ...(change[profile] ?? raw[profile]), subtitle: value };
  }
  for (const [field, profile] of AUDIO_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value) || !/^(?:original|dub|[a-z]{2})$/.test(value)) return null;
    if (previous[profile] === undefined) previous[profile] = raw[profile];
    change[profile] = { ...(change[profile] ?? raw[profile]), audio: value };
  }
  if (animeAudio !== undefined) {
    if (animeAudio !== "original" && animeAudio !== "dub") return null;
    if (previous.animeLanguageProfile === undefined) {
      previous.animeLanguageProfile = raw.animeLanguageProfile;
    }
    change.animeLanguageProfile = {
      ...(change.animeLanguageProfile ?? raw.animeLanguageProfile),
      audio: animeAudio,
    };
  }
  for (const [field, profile] of QUALITY_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value)) return null;
    const quality = parseQuality(value);
    if (!quality) return null;
    if (previous[profile] === undefined) previous[profile] = raw[profile];
    change[profile] = {
      ...(change[profile] ?? raw[profile]),
      quality,
    };
  }
  if (animeTitlePreference !== undefined) {
    if (!isJsonString(animeTitlePreference)) return null;
    const preference = parseAnimeTitle(animeTitlePreference);
    if (!preference) return null;
    previous.animeTitlePreference = raw.animeTitlePreference;
    change.animeTitlePreference = preference;
  }
  for (const name of SWITCHES) {
    const value = rest[name];
    if (value === undefined) continue;
    if (value !== true && value !== false) return null;
    Object.assign(previous, { [name]: raw[name] });
    Object.assign(change, { [name]: value });
  }
  await config.update(change);
  try {
    await config.save();
  } catch (error) {
    await config.update(previous).catch(() => {});
    throw error;
  }
  return readSettings(config);
}
