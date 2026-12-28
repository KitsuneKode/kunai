import type { Container } from "@/container";
import { isJsonString, type JsonObject } from "@kunai/types";

import type { PhoneSettings } from "./phone-types";

type Config = Pick<Container["config"], "getRaw" | "update" | "save">;

export function readSettings(config: Config): PhoneSettings {
  const { movieLanguageProfile, seriesLanguageProfile, animeLanguageProfile, ...raw } =
    config.getRaw();
  return {
    movieSubtitles: movieLanguageProfile.subtitle,
    seriesSubtitles: seriesLanguageProfile.subtitle,
    animeSubtitles: animeLanguageProfile.subtitle,
    animeAudio: ["dub", "en"].includes(animeLanguageProfile.audio) ? "dub" : "original",
    autoNext: raw.autoNext,
    skipIntro: raw.skipIntro,
    skipFillerEpisodes: raw.skipFillerEpisodes,
    skipRecapEpisodes: raw.skipRecapEpisodes,
  };
}

const SUBTITLE_PROFILES = [
  ["movieSubtitles", "movieLanguageProfile"],
  ["seriesSubtitles", "seriesLanguageProfile"],
  ["animeSubtitles", "animeLanguageProfile"],
] as const;

const SWITCHES = [
  "autoNext",
  "skipIntro",
  "skipFillerEpisodes",
  "skipRecapEpisodes",
] as const satisfies readonly (keyof PhoneSettings)[];

/** Takes the settings the page sent and leaves the rest. Null when one makes no sense. */
export async function changeSettings(
  config: Config,
  { animeAudio, ...rest }: JsonObject,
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
  if (animeAudio !== undefined) {
    if (animeAudio !== "original" && animeAudio !== "dub") return null;
    change.animeLanguageProfile = {
      ...(change.animeLanguageProfile ?? raw.animeLanguageProfile),
      audio: animeAudio,
    };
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
