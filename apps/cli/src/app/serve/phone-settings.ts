import type { Container } from "@/container";
import { isJsonString, type JsonObject } from "@kunai/types";

import type { PhoneAnimeTitle, PhoneQuality, PhoneSettings } from "./phone-types";

type Config = Pick<Container["config"], "getRaw" | "update" | "save">;

const QUALITIES = new Set<PhoneQuality>(["best", "2160p", "1440p", "1080p", "720p", "480p"]);
const ANIME_TITLES = new Set<PhoneAnimeTitle>(["english", "romaji", "native", "provider"]);

function readQuality(value: string | undefined): PhoneQuality {
  return value && QUALITIES.has(value as PhoneQuality) ? (value as PhoneQuality) : "best";
}

function readAnimeTitle(value: string | undefined): PhoneAnimeTitle {
  return value && ANIME_TITLES.has(value as PhoneAnimeTitle)
    ? (value as PhoneAnimeTitle)
    : "english";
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
  for (const [field, profile] of SUBTITLE_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value) || !/^(?:none|[a-z]{2})$/.test(value)) return null;
    change[profile] = { ...(change[profile] ?? raw[profile]), subtitle: value };
  }
  for (const [field, profile] of AUDIO_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value) || !/^(?:original|dub|[a-z]{2})$/.test(value)) return null;
    change[profile] = { ...(change[profile] ?? raw[profile]), audio: value };
  }
  if (animeAudio !== undefined) {
    if (animeAudio !== "original" && animeAudio !== "dub") return null;
    change.animeLanguageProfile = {
      ...(change.animeLanguageProfile ?? raw.animeLanguageProfile),
      audio: animeAudio,
    };
  }
  for (const [field, profile] of QUALITY_PROFILES) {
    const value = rest[field];
    if (value === undefined) continue;
    if (!isJsonString(value) || !QUALITIES.has(value as PhoneQuality)) return null;
    change[profile] = {
      ...(change[profile] ?? raw[profile]),
      quality: value as PhoneQuality,
    };
  }
  if (animeTitlePreference !== undefined) {
    if (
      !isJsonString(animeTitlePreference) ||
      !ANIME_TITLES.has(animeTitlePreference as PhoneAnimeTitle)
    )
      return null;
    change.animeTitlePreference = animeTitlePreference as PhoneAnimeTitle;
  }
  for (const name of SWITCHES) {
    const value = rest[name];
    if (value === undefined) continue;
    if (value !== true && value !== false) return null;
    Object.assign(change, { [name]: value });
  }
  await config.update(change);
  await config.save();
  return readSettings(config);
}
