import type { KitsuneConfig } from "./ConfigService";
import { DEFAULT_CONFIG } from "./ConfigStore";

/**
 * The config schema validates `providerRelay` only and preserves the rest verbatim,
 * so a hand-edited `config.json` can put a number or an object where a string
 * belongs. `.trim()` on that throws inside `load()`, which takes down startup for a
 * field nothing critical depends on.
 */
function trimmedConfigString<T>(value: T): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const savedSwitch = (value: boolean | undefined): boolean | undefined =>
  value === true || value === false ? value : undefined;

export function normalizeYoutubeMetadata(
  value: KitsuneConfig["youtubeMetadata"] | undefined,
): KitsuneConfig["youtubeMetadata"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_CONFIG.youtubeMetadata };
  }
  const entries = {
    instanceUrl: trimmedConfigString(value.instanceUrl),
    pipedApiUrl: trimmedConfigString(value.pipedApiUrl),
    cookiesFromBrowser: trimmedConfigString(value.cookiesFromBrowser),
    cookiesFile: trimmedConfigString(value.cookiesFile),
    extractorArgs: trimmedConfigString(value.extractorArgs),
    poToken: trimmedConfigString(value.poToken),
    sponsorblockRemove: trimmedConfigString(value.sponsorblockRemove),
    audioOnly: savedSwitch(value.audioOnly),
    dearrow: savedSwitch(value.dearrow),
  };
  return Object.fromEntries(
    Object.entries(entries).filter(([, entry]) => entry !== undefined),
  ) as KitsuneConfig["youtubeMetadata"];
}
